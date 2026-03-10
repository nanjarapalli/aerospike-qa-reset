#!/usr/bin/env ts-node
/**
 * generate-dataset.ts
 *
 * Generates large synthetic datasets for Aerospike QA reset testing.
 *
 * Usage:
 *   npm run generate-dataset -- --records 1000000 --dataset dataset-v3
 *   npm run generate-dataset -- --records 10000000 --dataset dataset-large --output datasets
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

// ─── CLI ──────────────────────────────────────────────────────────────────────

const argv = yargs
  .default(hideBin(process.argv))
  .usage('Usage: $0 [options]')
  .option('records', {
    alias: 'r',
    type: 'number',
    description: 'Total number of records to generate across all sets',
    default: 100_000,
  })
  .option('dataset', {
    alias: 'd',
    type: 'string',
    description: 'Dataset name / directory name',
    default: 'dataset-v3',
  })
  .option('output', {
    alias: 'o',
    type: 'string',
    description: 'Base output directory',
    default: 'datasets',
  })
  .option('split', {
    type: 'string',
    description: 'Comma-separated percentages for users,machines,transactions,telemetry',
    default: '15,5,50,30',
  })
  .help()
  .parseSync();

// ─── Random helpers ───────────────────────────────────────────────────────────

const FIRST_NAMES = [
  'Alice', 'Bob', 'Carol', 'David', 'Eve', 'Frank', 'Grace', 'Hank',
  'Iris', 'Jack', 'Karen', 'Liam', 'Mia', 'Noah', 'Olivia', 'Peter',
  'Quinn', 'Rachel', 'Sam', 'Tina',
];

const LAST_NAMES = [
  'Johnson', 'Smith', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller',
  'Davis', 'Wilson', 'Moore', 'Taylor', 'Anderson', 'Thomas', 'Jackson',
  'White', 'Harris', 'Martin', 'Thompson', 'Young', 'Robinson',
];

const LOCATIONS = [
  'Berlin', 'London', 'Paris', 'New York', 'Tokyo', 'Singapore',
  'Sydney', 'Toronto', 'Amsterdam', 'Seoul', 'Dubai', 'São Paulo',
];

const MACHINE_MODELS = ['VMX-900', 'VMX-1100', 'PRO-500', 'LITE-200', 'ULTRA-3000', 'NANO-100'];
const CURRENCIES   = ['EUR', 'USD', 'GBP', 'JPY', 'SGD', 'AUD', 'CAD', 'CHF'];
const ROLES        = ['admin', 'operator', 'viewer', 'engineer', 'manager', 'analyst'];
const STATUSES     = ['online', 'offline', 'maintenance', 'error'];
const DEPARTMENTS  = ['Engineering', 'QA', 'DevOps', 'Product', 'Sales', 'Finance'];
const PAY_METHODS  = ['card', 'cash', 'mobile', 'nfc', 'voucher'];
const TXN_STATUSES = ['completed', 'pending', 'failed', 'refunded'];

function pick<T>(arr: T[], i: number): T {
  return arr[i % arr.length];
}

function randFloat(min: number, max: number, dec = 2): number {
  return parseFloat((Math.random() * (max - min) + min).toFixed(dec));
}

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function isoDate(start: Date, end: Date): string {
  return new Date(
    start.getTime() + Math.random() * (end.getTime() - start.getTime())
  ).toISOString();
}

function randHex(len: number): string {
  return Math.random().toString(16).slice(2, 2 + len).padEnd(len, '0');
}

// ─── Record generators ────────────────────────────────────────────────────────

function makeUser(i: number): Record<string, unknown> {
  const fn = pick(FIRST_NAMES, i);
  const ln = pick(LAST_NAMES, Math.floor(i / FIRST_NAMES.length));
  return {
    id: `user-${1000 + i}`,
    name: `${fn} ${ln}`,
    email: `${fn.toLowerCase()}.${ln.toLowerCase()}${i}@example.com`,
    role: pick(ROLES, i),
    active: Math.random() > 0.1,
    createdAt: isoDate(new Date('2023-01-01'), new Date('2025-12-31')),
    lastLogin: isoDate(new Date('2025-06-01'), new Date('2026-03-10')),
    metadata: {
      department: pick(DEPARTMENTS, i),
      region: pick(LOCATIONS, i),
      employeeId: `EMP-${String(i).padStart(6, '0')}`,
    },
  };
}

function makeMachine(i: number): Record<string, unknown> {
  return {
    id: `machine-${2000 + i}`,
    location: pick(LOCATIONS, i),
    status: pick(STATUSES, i),
    model: pick(MACHINE_MODELS, i),
    installedAt: isoDate(new Date('2022-01-01'), new Date('2025-01-01')),
    lastMaintenance: isoDate(new Date('2025-01-01'), new Date('2026-03-10')),
    serialNumber: `SN-${randHex(8).toUpperCase()}`,
    firmwareVersion: `${randInt(1, 5)}.${randInt(0, 9)}.${randInt(0, 20)}`,
    tags: [pick(LOCATIONS, i + 1), pick(MACHINE_MODELS, i + 2)],
  };
}

function makeTransaction(
  i: number,
  machineCount: number,
  userCount: number
): Record<string, unknown> {
  return {
    id: `txn-${3000 + i}`,
    machineId: `machine-${2000 + (i % machineCount)}`,
    userId: `user-${1000 + (i % userCount)}`,
    amount: randFloat(0.5, 500),
    currency: pick(CURRENCIES, i),
    timestamp: isoDate(new Date('2025-01-01'), new Date('2026-03-10')),
    status: pick(TXN_STATUSES, i),
    paymentMethod: pick(PAY_METHODS, i),
    reference: `REF-${randHex(12).toUpperCase()}`,
  };
}

function makeTelemetry(i: number, machineCount: number): Record<string, unknown> {
  return {
    id: `telemetry-${i}`,
    machineId: `machine-${2000 + (i % machineCount)}`,
    temperature: randFloat(15, 55),
    cpuLoad: randFloat(0, 1),
    memoryUsage: randInt(64, 8192),
    diskUsage: randFloat(0, 1),
    networkIn: randInt(0, 100_000),
    networkOut: randInt(0, 100_000),
    errorCount: randInt(0, 10),
    timestamp: isoDate(new Date('2026-03-01'), new Date('2026-03-10')),
  };
}

// ─── File writer (streaming) ──────────────────────────────────────────────────

async function writeJsonArray(
  filePath: string,
  count: number,
  generator: (i: number) => Record<string, unknown>,
  label: string
): Promise<void> {
  if (count === 0) {
    fs.writeFileSync(filePath, '[]\n');
    console.log(`  Skipped ${label} (count = 0)`);
    return;
  }

  console.log(`  Generating ${label}: ${count.toLocaleString()} records → ${filePath}`);

  const writeStream = fs.createWriteStream(filePath, { encoding: 'utf-8' });

  await new Promise<void>((resolve, reject) => {
    let i = 0;
    writeStream.write('[\n');

    function writeChunk(): void {
      let ok = true;

      while (i < count && ok) {
        const record = generator(i);
        const isLast = i === count - 1;
        const line = JSON.stringify(record) + (isLast ? '\n' : ',\n');
        ok = writeStream.write(line);
        i++;

        if (i % 500_000 === 0) {
          const pct = ((i / count) * 100).toFixed(1);
          process.stdout.write(`    ${label}: ${i.toLocaleString()} / ${count.toLocaleString()} (${pct}%)\r`);
        }
      }

      if (i < count) {
        writeStream.once('drain', writeChunk);
      } else {
        if (count >= 500_000) process.stdout.write('\n');
        writeStream.end(']\n', resolve);
      }
    }

    writeStream.on('error', reject);
    writeChunk();
  });

  const stats = fs.statSync(filePath);
  const mb = (stats.size / 1024 / 1024).toFixed(2);
  console.log(`  ✓ ${label}: ${count.toLocaleString()} records, ${mb} MB`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const totalRecords = argv.records;
  const datasetName  = argv.dataset;
  const outputBase   = argv.output;

  // Parse split percentages
  const splitRaw = String(argv.split)
    .split(',')
    .map(Number);

  if (splitRaw.length !== 4 || splitRaw.some(isNaN)) {
    console.error('--split must be four comma-separated numbers, e.g. "15,5,50,30"');
    process.exit(1);
  }

  const total = splitRaw.reduce((a, b) => a + b, 0);
  const [usersRatio, machinesRatio, txnRatio] = splitRaw.map((v) => v / total);
  const telemetryRatio = 1 - usersRatio - machinesRatio - txnRatio;

  const userCount      = Math.max(1, Math.floor(totalRecords * usersRatio));
  const machineCount   = Math.max(1, Math.floor(totalRecords * machinesRatio));
  const txnCount       = Math.floor(totalRecords * txnRatio);
  const telemetryCount = totalRecords - userCount - machineCount - txnCount;

  const outputDir = path.resolve(outputBase, datasetName);
  fs.mkdirSync(outputDir, { recursive: true });

  console.log('\n=== Aerospike QA Dataset Generator ===');
  console.log(`Dataset   : ${datasetName}`);
  console.log(`Output    : ${outputDir}`);
  console.log(`Total     : ${totalRecords.toLocaleString()} records`);
  console.log(`  users        : ${userCount.toLocaleString()}`);
  console.log(`  machines     : ${machineCount.toLocaleString()}`);
  console.log(`  transactions : ${txnCount.toLocaleString()}`);
  console.log(`  telemetry    : ${telemetryCount.toLocaleString()}`);
  console.log('');

  const startMs = Date.now();

  await writeJsonArray(
    path.join(outputDir, 'users.json'),
    userCount,
    (i) => makeUser(i),
    'users'
  );

  await writeJsonArray(
    path.join(outputDir, 'machines.json'),
    machineCount,
    (i) => makeMachine(i),
    'machines'
  );

  await writeJsonArray(
    path.join(outputDir, 'transactions.json'),
    txnCount,
    (i) => makeTransaction(i, machineCount, userCount),
    'transactions'
  );

  await writeJsonArray(
    path.join(outputDir, 'telemetry.json'),
    telemetryCount,
    (i) => makeTelemetry(i, machineCount),
    'telemetry'
  );

  const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
  console.log(`\nDone in ${elapsed}s → ${outputDir}\n`);
}

main().catch((err) => {
  console.error('Generation failed:', err);
  process.exit(1);
});
