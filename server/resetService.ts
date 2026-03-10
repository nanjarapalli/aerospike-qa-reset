import { config } from './config';
import { logger } from './logger';
import { truncateSet, ensureStringIndex } from './aerospikeClient';
import { getDatasetFiles, estimateTotalRecords, datasetExists } from './datasetManager';
import { loadDataset } from './jsonLoader';
import { restoreBackup, backupExists } from './backupRestore';
import { progressTracker } from './progressTracker';
import { appendHistory, patchState } from './stateStore';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ResetOptions {
  dataset: string;
  mode: 'json' | 'backup';
  namespace?: string;
  snapshot?: string;
}

export interface ResetResult {
  success: boolean;
  durationSeconds: number;
  recordsProcessed: number;
  error?: string;
}

// ─── Lock ─────────────────────────────────────────────────────────────────────

let resetLock = false;

export function isResetRunning(): boolean {
  return resetLock;
}

function acquireLock(): void {
  if (resetLock) throw new Error('A reset is already in progress');
  resetLock = true;
  logger.info('Reset lock acquired');
}

function releaseLock(): void {
  resetLock = false;
  logger.info('Reset lock released');
}

// ─── Validation ───────────────────────────────────────────────────────────────

function validateOptions(options: ResetOptions): void {
  const namespace = options.namespace ?? config.AEROSPIKE_NAMESPACE;

  if (!config.SUPPORTED_NAMESPACES.includes(namespace)) {
    throw new Error(
      `Namespace '${namespace}' is not in SUPPORTED_NAMESPACES: ${config.SUPPORTED_NAMESPACES.join(', ')}`
    );
  }

  if (options.mode === 'json') {
    if (!datasetExists(options.dataset)) {
      throw new Error(`Dataset '${options.dataset}' not found`);
    }
  } else if (options.mode === 'backup') {
    const snapshotName = options.snapshot ?? options.dataset;
    if (!backupExists(snapshotName)) {
      throw new Error(`Backup snapshot '${snapshotName}' not found`);
    }
  }
}

// ─── JSON reset ───────────────────────────────────────────────────────────────

async function runJsonReset(
  namespace: string,
  datasetName: string
): Promise<number> {
  const files = getDatasetFiles(datasetName);
  const totalRecords = estimateTotalRecords(datasetName);

  logger.info('JSON reset details', {
    namespace,
    dataset: datasetName,
    files: files.length,
    totalRecords,
  });

  progressTracker.initialize(totalRecords, datasetName, 'json');

  const count = await loadDataset(namespace, files);

  // Create secondary index on 'id' bin for each set so DBeaver / SQL clients can query
  for (const { setName } of files) {
    await ensureStringIndex(namespace, setName, 'id');
  }

  return count;
}

// ─── Backup reset ─────────────────────────────────────────────────────────────

async function runBackupReset(
  namespace: string,
  snapshotName: string
): Promise<number> {
  progressTracker.initialize(0, snapshotName, 'backup');
  await restoreBackup(namespace, snapshotName);
  return progressTracker.snapshot().recordsProcessed;
}

// ─── Orchestrator ─────────────────────────────────────────────────────────────

export async function runReset(options: ResetOptions): Promise<ResetResult> {
  validateOptions(options);

  const namespace = options.namespace ?? config.AEROSPIKE_NAMESPACE;
  const snapshotName = options.snapshot ?? options.dataset;
  const startTime = Date.now();

  acquireLock();

  try {
    // Step 2: Truncate existing sets before loading
    // Truncate set-by-set (passing null for the whole namespace is not supported
    // by all Aerospike server configurations).
    if (options.mode === 'json') {
      const files = getDatasetFiles(options.dataset);
      for (const { setName } of files) {
        logger.info('Truncating set', { namespace, set: setName });
        await truncateSet(namespace, setName);
      }
    }
    // For backup mode, asrestore handles clearing existing data.
    // Step 3–4: Load data
    let recordsProcessed: number;

    if (options.mode === 'json') {
      recordsProcessed = await runJsonReset(namespace, options.dataset);
    } else {
      recordsProcessed = await runBackupReset(namespace, snapshotName);
    }

    // Step 5: Mark complete
    progressTracker.complete();

    const durationSeconds = Math.floor((Date.now() - startTime) / 1000);

    // Step 6: Write history
    appendHistory({
      time: new Date().toISOString(),
      dataset: options.dataset,
      mode: options.mode,
      durationSeconds,
      status: 'success',
      recordsProcessed,
      namespace,
    });

    logger.info('Reset finished successfully', {
      namespace,
      dataset: options.dataset,
      mode: options.mode,
      durationSeconds,
      recordsProcessed,
    });

    return { success: true, durationSeconds, recordsProcessed };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : String(err);

    progressTracker.fail(errorMessage);

    const durationSeconds = Math.floor((Date.now() - startTime) / 1000);

    appendHistory({
      time: new Date().toISOString(),
      dataset: options.dataset,
      mode: options.mode,
      durationSeconds,
      status: 'failed',
      recordsProcessed: progressTracker.snapshot().recordsProcessed,
      namespace,
    });

    logger.error('Reset failed', {
      error: errorMessage,
      namespace,
      ...options,
    });

    return {
      success: false,
      durationSeconds,
      recordsProcessed: progressTracker.snapshot().recordsProcessed,
      error: errorMessage,
    };
  } finally {
    releaseLock();
  }
}
