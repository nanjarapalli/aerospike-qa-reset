import { config } from './config';
import { logger } from './logger';

// Dynamic import to allow mock mode without native module dependency
let aerospikeModule: typeof import('aerospike') | null = null;

async function getAerospikeModule(): Promise<typeof import('aerospike')> {
  if (!aerospikeModule) {
    aerospikeModule = await import('aerospike');
  }
  return aerospikeModule;
}

// ─── Mock client for development without a real Aerospike instance ────────────

class MockAerospikeClient {
  private writeCount = 0;

  async put(_key: unknown, _bins: Record<string, unknown>): Promise<void> {
    this.writeCount++;
  }

  async truncate(namespace: string, set: string | null, _before: number): Promise<void> {
    logger.info('[MOCK] Truncated', { namespace, set: set ?? '(entire namespace)' });
  }

  async close(): Promise<void> {
    logger.info('[MOCK] Connection closed');
  }
}

// ─── Real client wrapper ──────────────────────────────────────────────────────

type AerospikeClient = import('aerospike').Client;

let client: AerospikeClient | MockAerospikeClient | null = null;
let connected = false;

export async function getClient(): Promise<AerospikeClient | MockAerospikeClient> {
  if (client && connected) return client;

  if (config.MOCK_AEROSPIKE) {
    logger.warn('Running in MOCK mode — no real Aerospike writes will occur');
    client = new MockAerospikeClient();
    connected = true;
    return client;
  }

  const Aerospike = await getAerospikeModule();

  const aerospikeConfig: import('aerospike').ConfigOptions = {
    hosts: [{ addr: config.AEROSPIKE_HOST, port: config.AEROSPIKE_PORT }],
    policies: {
      write: new Aerospike.WritePolicy({
        socketTimeout: 5000,
        totalTimeout: 10000,
        maxRetries: 3,
      }),
      read: new Aerospike.ReadPolicy({
        socketTimeout: 5000,
        totalTimeout: 10000,
      }),
    },
    log: {
      level: Aerospike.log.INFO,
    },
  };

  logger.info('Connecting to Aerospike', {
    host: config.AEROSPIKE_HOST,
    port: config.AEROSPIKE_PORT,
  });

  client = await Aerospike.connect(aerospikeConfig);
  connected = true;

  logger.info('Aerospike connection established', {
    host: config.AEROSPIKE_HOST,
    port: config.AEROSPIKE_PORT,
  });

  return client;
}

export async function closeClient(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    connected = false;
    logger.info('Aerospike connection closed');
  }
}

export async function truncateSet(
  namespace: string,
  setName: string
): Promise<void> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) {
    await c.truncate(namespace, setName, 0);
    return;
  }
  // Use before_nanos = 0 (current server time) to truncate all existing records.
  // After the call returns, wait briefly for Aerospike's background deletion to
  // settle — truncate is async server-side and writes arriving mid-deletion can
  // otherwise be incorrectly wiped.
  await (c as AerospikeClient).truncate(namespace, setName, 0);
  await new Promise((r) => setTimeout(r, 200));
  logger.info('Truncated set', { namespace, set: setName });
}

export async function truncateNamespace(namespace: string): Promise<void> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) {
    await c.truncate(namespace, null, 0);
    return;
  }
  await (c as AerospikeClient).truncate(namespace, null, 0);
  logger.info('Truncated namespace', { namespace });
}

export interface RecordBin {
  key: string;
  bins: Record<string, unknown>;
}

export async function writeBatch(
  namespace: string,
  setName: string,
  records: RecordBin[]
): Promise<void> {
  if (records.length === 0) return;

  const c = await getClient();

  if (c instanceof MockAerospikeClient) {
    for (const { bins } of records) {
      await c.put(null, bins);
    }
    return;
  }

  const Aerospike = await getAerospikeModule();
  const realClient = c as AerospikeClient;

  const writes = records.map(({ key, bins }) => {
    const aerospikeKey = new Aerospike.Key(namespace, setName, key);
    return realClient.put(aerospikeKey, bins as Record<string, import('aerospike').AerospikeBinValue>);
  });

  await Promise.all(writes);
}

export async function writeBatchWithRetry(
  namespace: string,
  setName: string,
  records: RecordBin[],
  maxRetries = 3
): Promise<void> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await writeBatch(namespace, setName, records);
      return;
    } catch (err) {
      lastError = err;
      logger.warn('Batch write failed, retrying', {
        attempt,
        maxRetries,
        batchSize: records.length,
        error: err instanceof Error ? err.message : String(err),
      });
      await new Promise((r) => setTimeout(r, attempt * 500));
    }
  }

  throw new Error(
    `Batch write failed after ${maxRetries} retries: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
}

// ─── Secondary index management ───────────────────────────────────────────────

const AEROSPIKE_ERR_INDEX_FOUND = 200; // index already exists — safe to ignore

export async function ensureStringIndex(
  namespace: string,
  setName: string,
  binName: string
): Promise<void> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) return;

  const Aerospike = await getAerospikeModule();
  const realClient = c as AerospikeClient;
  const indexName = `idx_${setName}_${binName}`;

  try {
    const job = await realClient.createIndex({
      ns: namespace,
      set: setName,
      bin: binName,
      index: indexName,
      type: Aerospike.indexType.DEFAULT,
      datatype: Aerospike.indexDataType.STRING,
    });
    await job.waitUntilDone();
    logger.info('Secondary index created', { namespace, set: setName, bin: binName, index: indexName });
  } catch (err: unknown) {
    const code = (err as { code?: number }).code;
    if (code === AEROSPIKE_ERR_INDEX_FOUND) {
      logger.debug('Secondary index already exists', { index: indexName });
      return;
    }
    throw err;
  }
}

export interface SampleRecord {
  _key: string | null;
  bins: Record<string, unknown>;
}

export async function scanSample(
  namespace: string,
  setName: string,
  limit: number
): Promise<SampleRecord[]> {
  const c = await getClient();

  if (c instanceof MockAerospikeClient) {
    return [{ _key: 'mock-key-1', bins: { _mock: true, namespace, set: setName } }];
  }

  const realClient = c as AerospikeClient;

  return new Promise((resolve, reject) => {
    const scan = realClient.scan(namespace, setName);
    const results: SampleRecord[] = [];

    const stream = scan.foreach();

    stream.on('data', (record: { key?: { key?: unknown }; bins: Record<string, unknown> }) => {
      const userKey = record.key?.key != null ? String(record.key.key) : null;
      results.push({ _key: userKey, bins: record.bins });
      if (results.length >= limit) {
        stream.abort();
      }
    });

    stream.on('end', () => resolve(results));
    stream.on('error', (err: Error) => reject(err));
  });
}

// ─── Backup / restore primitives ──────────────────────────────────────────────

/** Returns the names of all non-empty sets in a namespace via the info protocol. */
export async function listNamespaceSets(namespace: string): Promise<string[]> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) return ['users', 'machines', 'transactions', 'telemetry'];

  const realClient = c as AerospikeClient;
  const response = await realClient.infoAny(`sets/${namespace}`);

  // Response: "ns=test:set=users:objects=100:...;\n" repeated per set
  const sets: string[] = [];
  for (const part of response.split(';')) {
    const setMatch = part.match(/set=([^:]+)/);
    const objMatch = part.match(/objects=(\d+)/);
    if (setMatch && objMatch && parseInt(objMatch[1], 10) > 0) {
      sets.push(setMatch[1]);
    }
  }
  return sets;
}

/**
 * Streams all records from a set to a JSON file.
 * Each record is written as { "_key": "<user-key>", ...bins }.
 * Returns the record count.
 */
export async function scanSetToJsonFile(
  namespace: string,
  setName: string,
  filePath: string
): Promise<number> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) {
    const fs = await import('fs');
    fs.writeFileSync(filePath, JSON.stringify([{ _key: 'mock-key-1', id: 'mock-key-1' }]));
    return 1;
  }

  const fs = await import('fs');
  const realClient = c as AerospikeClient;

  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(filePath, { encoding: 'utf-8' });
    out.write('[');
    let first = true;
    let count = 0;

    const scan = realClient.scan(namespace, setName);
    const stream = scan.foreach();

    stream.on('data', (record: { key?: { key?: unknown }; bins: Record<string, unknown> }) => {
      const userKey = record.key?.key != null ? String(record.key.key) : null;
      const obj = { _key: userKey, ...record.bins };
      if (!first) out.write(',');
      out.write(JSON.stringify(obj));
      first = false;
      count++;
    });

    stream.on('end', () => {
      out.write(']');
      out.end();
      out.on('finish', () => resolve(count));
      out.on('error', reject);
    });

    stream.on('error', (err: Error) => {
      out.destroy();
      reject(err);
    });
  });
}

export async function updateRecord(
  namespace: string,
  setName: string,
  key: string,
  bins: Record<string, unknown>
): Promise<void> {
  const c = await getClient();
  if (c instanceof MockAerospikeClient) return;

  const Aerospike = await getAerospikeModule();
  const realClient = c as AerospikeClient;
  const aerospikeKey = new Aerospike.Key(namespace, setName, key);
  await realClient.put(aerospikeKey, bins as Record<string, import('aerospike').AerospikeBinValue>);
  logger.info('Record updated', { namespace, set: setName, key });
}

export async function healthCheck(): Promise<boolean> {
  try {
    await getClient();
    return true;
  } catch {
    return false;
  }
}
