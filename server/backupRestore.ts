import * as fs from 'fs';
import * as path from 'path';
import { config } from './config';
import { logger } from './logger';
import {
  listNamespaceSets,
  scanSetToJsonFile,
  truncateSet,
  writeBatchWithRetry,
  RecordBin,
} from './aerospikeClient';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function resolveSnapshotPath(snapshotName: string): string {
  return path.resolve(config.BACKUP_DIR, snapshotName);
}

function assertSnapshotExists(snapshotPath: string): void {
  if (!fs.existsSync(snapshotPath)) {
    throw new Error(`Backup snapshot not found: ${snapshotPath}`);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function createBackup(
  namespace: string,
  snapshotName: string
): Promise<string> {
  const snapshotPath = resolveSnapshotPath(snapshotName);
  fs.mkdirSync(snapshotPath, { recursive: true });

  logger.info('Starting native backup', { namespace, snapshot: snapshotName, path: snapshotPath });

  const sets = await listNamespaceSets(namespace);
  logger.info('Sets to backup', { sets });

  let totalRecords = 0;
  for (const setName of sets) {
    const filePath = path.join(snapshotPath, `${setName}.json`);
    const count = await scanSetToJsonFile(namespace, setName, filePath);
    totalRecords += count;
    logger.info('Set backed up', { set: setName, records: count, file: filePath });
  }

  logger.info('Backup completed', { namespace, snapshot: snapshotName, sets: sets.length, totalRecords });
  return snapshotPath;
}

export async function restoreBackup(
  namespace: string,
  snapshotName: string
): Promise<void> {
  const snapshotPath = resolveSnapshotPath(snapshotName);
  assertSnapshotExists(snapshotPath);

  logger.info('Starting native restore', { namespace, snapshot: snapshotName, path: snapshotPath });

  const jsonFiles = fs
    .readdirSync(snapshotPath)
    .filter((f) => f.endsWith('.json'));

  if (jsonFiles.length === 0) {
    throw new Error(`No JSON files found in snapshot: ${snapshotPath}`);
  }

  let totalRecords = 0;
  for (const fileName of jsonFiles) {
    const setName = path.basename(fileName, '.json');
    const filePath = path.join(snapshotPath, fileName);

    const raw = fs.readFileSync(filePath, 'utf-8');
    const records: Array<{ _key?: string | null; [key: string]: unknown }> = JSON.parse(raw);

    // Truncate before restoring so we start clean
    await truncateSet(namespace, setName);

    // Build RecordBin array: _key is the Aerospike key, rest are bins
    const batch: RecordBin[] = records
      .filter((r) => r._key != null)
      .map((r) => {
        const { _key, ...bins } = r;
        return { key: String(_key), bins };
      });

    if (batch.length > 0) {
      await writeBatchWithRetry(namespace, setName, batch);
    }

    totalRecords += batch.length;
    logger.info('Set restored', { set: setName, records: batch.length });
  }

  logger.info('Restore completed', { namespace, snapshot: snapshotName, sets: jsonFiles.length, totalRecords });
}

export function listBackups(): string[] {
  if (!fs.existsSync(config.BACKUP_DIR)) return [];

  return fs
    .readdirSync(config.BACKUP_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

export function backupExists(snapshotName: string): boolean {
  return fs.existsSync(resolveSnapshotPath(snapshotName));
}
