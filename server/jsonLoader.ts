import * as fs from 'fs';
import pLimit from 'p-limit';
import { parser } from 'stream-json';
import { streamArray } from 'stream-json/streamers/StreamArray';
import { config } from './config';
import { logger } from './logger';
import { writeBatchWithRetry, RecordBin } from './aerospikeClient';
import { progressTracker } from './progressTracker';
import type { DatasetFile } from './datasetManager';

// ─── Key extraction ───────────────────────────────────────────────────────────

const KEY_FIELDS = ['id', '_id', 'key', 'uuid'];
let keyCounter = 0;

function extractKey(record: Record<string, unknown>): string {
  for (const field of KEY_FIELDS) {
    const val = record[field];
    if (val !== undefined && val !== null) return String(val);
  }
  return `auto-${Date.now()}-${++keyCounter}`;
}

// ─── Single file loader ───────────────────────────────────────────────────────

export async function loadJsonFile(
  namespace: string,
  setName: string,
  filePath: string
): Promise<number> {
  logger.info('Loading JSON file', {
    namespace,
    set: setName,
    file: filePath,
  });

  const { JSON_BATCH_SIZE: batchSize, JSON_CONCURRENCY: concurrency } = config;
  const limit = pLimit(concurrency);

  let batch: RecordBin[] = [];
  let totalLoaded = 0;
  const pendingWrites: Promise<void>[] = [];
  let streamError: unknown = null;

  function flushBatch(): void {
    if (batch.length === 0) return;
    const currentBatch = batch;
    batch = [];

    const writeTask = limit(async () => {
      await writeBatchWithRetry(namespace, setName, currentBatch);
      progressTracker.increment(currentBatch.length);
      totalLoaded += currentBatch.length;
    });

    pendingWrites.push(writeTask);
  }

  await new Promise<void>((resolve, reject) => {
    const fileStream = fs.createReadStream(filePath, { encoding: 'utf-8' });
    const jsonParser = parser({ streamValues: false });
    const arrStream = streamArray();

    arrStream.on(
      'data',
      ({ value }: { key: number; value: Record<string, unknown> }) => {
        batch.push({ key: extractKey(value), bins: value });

        if (batch.length >= batchSize) {
          flushBatch();

          // Basic back-pressure: pause if too many pending writes
          if (pendingWrites.length > concurrency * 2) {
            arrStream.pause();
            Promise.race(pendingWrites).then(() => arrStream.resume());
          }
        }
      }
    );

    arrStream.on('end', async () => {
      try {
        flushBatch(); // flush remainder
        await Promise.all(pendingWrites);
        resolve();
      } catch (err) {
        reject(err);
      }
    });

    arrStream.on('error', (err) => {
      streamError = err;
      reject(err);
    });

    jsonParser.on('error', (err) => {
      streamError = err;
      reject(err);
    });

    fileStream.on('error', (err) => {
      streamError = err;
      reject(err);
    });

    fileStream.pipe(jsonParser).pipe(arrStream);
  });

  if (streamError) throw streamError;

  logger.info('JSON file loaded', {
    namespace,
    set: setName,
    file: filePath,
    totalLoaded,
  });

  return totalLoaded;
}

// ─── Full dataset loader ──────────────────────────────────────────────────────

export async function loadDataset(
  namespace: string,
  files: DatasetFile[]
): Promise<number> {
  let grandTotal = 0;

  for (const { setName, filePath } of files) {
    const count = await loadJsonFile(namespace, setName, filePath);
    grandTotal += count;
  }

  logger.info('Dataset fully loaded', {
    namespace,
    files: files.length,
    grandTotal,
  });

  return grandTotal;
}
