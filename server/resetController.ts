import { Router, Request, Response, NextFunction } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { runReset, isResetRunning, ResetOptions } from './resetService';
import { readState, readHistory, clearHistory } from './stateStore';
import { listDatasets } from './datasetManager';
import { listBackups } from './backupRestore';
import { progressTracker } from './progressTracker';
import { healthCheck, scanSample, updateRecord } from './aerospikeClient';
import { config } from './config';
import { logger } from './logger';

export const resetRouter = Router();

// ─── Utility ─────────────────────────────────────────────────────────────────

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

// ─── GET /health ──────────────────────────────────────────────────────────────

resetRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const aerospikeOk = await healthCheck();
    const status = aerospikeOk ? 'ok' : 'degraded';
    res.status(aerospikeOk ? 200 : 503).json({
      status,
      aerospike: aerospikeOk ? 'connected' : 'unreachable',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
    });
  })
);

// ─── GET /status ──────────────────────────────────────────────────────────────

resetRouter.get('/status', (_req, res) => {
  const state = readState();
  res.json({
    ...state,
    locked: isResetRunning(),
    aerospikeHost: config.AEROSPIKE_HOST,
    aerospikePort: config.AEROSPIKE_PORT,
    namespace: config.AEROSPIKE_NAMESPACE,
    mockMode: config.MOCK_AEROSPIKE,
  });
});

// ─── GET /datasets ────────────────────────────────────────────────────────────

resetRouter.get('/datasets', (_req, res) => {
  const datasets = listDatasets();
  const backups = listBackups();
  res.json({ datasets, backups });
});

// ─── GET /history ─────────────────────────────────────────────────────────────

resetRouter.get('/history', (_req, res) => {
  const history = readHistory();
  res.json({ history, total: history.length });
});

// ─── DELETE /history ──────────────────────────────────────────────────────────

resetRouter.delete('/history', (_req, res) => {
  clearHistory();
  logger.info('History cleared');
  res.json({ ok: true });
});

// ─── GET /progress ────────────────────────────────────────────────────────────

resetRouter.get('/progress', (_req, res) => {
  const snap = progressTracker.snapshot();
  const state = readState();
  res.json({
    percent: snap.percent,
    recordsProcessed: snap.recordsProcessed,
    totalRecords: snap.totalRecords,
    status: state.status,
    dataset: state.dataset,
    mode: state.mode,
  });
});

// ─── GET /config ──────────────────────────────────────────────────────────────

resetRouter.get('/config', (_req, res) => {
  res.json({
    aerospikeHost: config.AEROSPIKE_HOST,
    aerospikePort: config.AEROSPIKE_PORT,
    namespace: config.AEROSPIKE_NAMESPACE,
    supportedNamespaces: config.SUPPORTED_NAMESPACES,
    resetMode: config.RESET_MODE,
    batchSize: config.JSON_BATCH_SIZE,
    concurrency: config.JSON_CONCURRENCY,
    mockMode: config.MOCK_AEROSPIKE,
  });
});

// ─── GET /sample ──────────────────────────────────────────────────────────────
// Query: ?set=users&limit=5&namespace=test

resetRouter.get(
  '/sample',
  asyncHandler(async (req, res) => {
    const setName = req.query.set as string | undefined;
    const namespace = (req.query.namespace as string | undefined) ?? config.AEROSPIKE_NAMESPACE;
    const limit = Math.min(parseInt((req.query.limit as string) ?? '5', 10) || 5, 100);

    if (!setName) {
      res.status(400).json({ error: '"set" query param is required' });
      return;
    }

    const samples = await scanSample(namespace, setName, limit);
    // Flatten: merge _key into bins so the browser table gets all columns including the key
    const records = samples.map(({ _key, bins }) => ({ _key, ...bins }));
    res.json({ namespace, set: setName, count: records.length, records });
  })
);

// ─── PUT /record ──────────────────────────────────────────────────────────────

resetRouter.put(
  '/record',
  asyncHandler(async (req, res) => {
    const { namespace, set, key, bins } = req.body as {
      namespace?: string;
      set?: string;
      key?: string;
      bins?: Record<string, unknown>;
    };

    if (!set)  { res.status(400).json({ error: '"set" is required' });  return; }
    if (!key)  { res.status(400).json({ error: '"key" is required' });  return; }
    if (!bins) { res.status(400).json({ error: '"bins" is required' }); return; }

    const ns = namespace ?? config.AEROSPIKE_NAMESPACE;
    await updateRecord(ns, set, key, bins);
    logger.info('Record updated via API', { namespace: ns, set, key });
    res.json({ ok: true, namespace: ns, set, key });
  })
);

// ─── POST /reset ──────────────────────────────────────────────────────────────

resetRouter.post(
  '/reset',
  asyncHandler(async (req, res) => {
    const { dataset, mode, namespace, snapshot } = req.body as {
      dataset?: string;
      mode?: string;
      namespace?: string;
      snapshot?: string;
    };

    if (!dataset) {
      res.status(400).json({ error: 'dataset is required' });
      return;
    }

    if (!mode || !['json', 'backup'].includes(mode)) {
      res.status(400).json({ error: 'mode must be "json" or "backup"' });
      return;
    }

    if (isResetRunning()) {
      res.status(409).json({ error: 'A reset is already in progress' });
      return;
    }

    const options: ResetOptions = {
      dataset,
      mode: mode as 'json' | 'backup',
      namespace,
      snapshot,
    };

    logger.info('Reset requested via API', options);

    // Respond immediately; reset runs in background
    res.json({
      message: 'Reset started',
      dataset,
      mode,
      namespace: namespace ?? config.AEROSPIKE_NAMESPACE,
    });

    runReset(options).catch((err) => {
      logger.error('Unhandled reset error', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  })
);

// ─── POST /backup ─────────────────────────────────────────────────────────────

resetRouter.post(
  '/backup',
  asyncHandler(async (req, res) => {
    const { namespace, snapshotName } = req.body as {
      namespace?: string;
      snapshotName?: string;
    };

    if (!snapshotName) {
      res.status(400).json({ error: 'snapshotName is required' });
      return;
    }

    const { createBackup } = await import('./backupRestore');
    const ns = namespace ?? config.AEROSPIKE_NAMESPACE;

    logger.info('Backup requested', { namespace: ns, snapshotName });

    res.json({ message: 'Backup started', namespace: ns, snapshotName });

    createBackup(ns, snapshotName).catch((err) => {
      logger.error('Backup failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  })
);

// ─── GET /backup/:name/download ───────────────────────────────────────────────

resetRouter.get(
  '/backup/:name/download',
  asyncHandler(async (req, res) => {
    const { name } = req.params;
    const snapshotPath = path.resolve(config.BACKUP_DIR, name);

    if (!fs.existsSync(snapshotPath)) {
      res.status(404).json({ error: `Snapshot "${name}" not found` });
      return;
    }

    const jsonFiles = fs.readdirSync(snapshotPath).filter((f: string) => f.endsWith('.json'));
    const sets: Record<string, unknown[]> = {};
    for (const file of jsonFiles) {
      const setName = path.basename(file, '.json');
      sets[setName] = JSON.parse(fs.readFileSync(path.join(snapshotPath, file), 'utf-8')) as unknown[];
    }

    const envelope = {
      type: 'aerospike-qa-backup',
      snapshot: name,
      exportedAt: new Date().toISOString(),
      sets,
    };

    res.setHeader('Content-Disposition', `attachment; filename="${name}.json"`);
    res.setHeader('Content-Type', 'application/json');
    res.json(envelope);
    logger.info('Backup downloaded', { snapshot: name, sets: jsonFiles.length });
  })
);

// ─── POST /backup/upload ──────────────────────────────────────────────────────

resetRouter.post(
  '/backup/upload',
  asyncHandler(async (req, res) => {
    const { snapshot, sets } = req.body as {
      snapshot?: string;
      sets?: Record<string, unknown[]>;
    };

    if (!snapshot || !sets || typeof sets !== 'object') {
      res.status(400).json({ error: 'Invalid backup file — expected { snapshot, sets }' });
      return;
    }

    const snapshotPath = path.resolve(config.BACKUP_DIR, snapshot);
    fs.mkdirSync(snapshotPath, { recursive: true });

    for (const [setName, records] of Object.entries(sets)) {
      fs.writeFileSync(
        path.join(snapshotPath, `${setName}.json`),
        JSON.stringify(records, null, 2)
      );
    }

    logger.info('Backup uploaded', { snapshot, sets: Object.keys(sets).length });
    res.json({ ok: true, snapshot });
  })
);

// ─── POST /datasets/upload ────────────────────────────────────────────────────

resetRouter.post(
  '/datasets/upload',
  asyncHandler(async (req, res) => {
    const { name, sets } = req.body as {
      name?: string;
      sets?: Record<string, unknown[]>;
    };

    if (!name || !sets || typeof sets !== 'object') {
      res.status(400).json({ error: 'Invalid dataset file — expected { name, sets }' });
      return;
    }

    const datasetPath = path.resolve(config.DATASETS_DIR, name);
    fs.mkdirSync(datasetPath, { recursive: true });

    for (const [setName, records] of Object.entries(sets)) {
      fs.writeFileSync(
        path.join(datasetPath, `${setName}.json`),
        JSON.stringify(records, null, 2)
      );
    }

    logger.info('Dataset uploaded', { name, sets: Object.keys(sets).length });
    res.json({ ok: true, name });
  })
);
