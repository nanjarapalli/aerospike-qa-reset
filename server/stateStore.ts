import * as fs from 'fs';
import * as path from 'path';
import { config } from './config';
import { logger } from './logger';

export interface ResetState {
  running: boolean;
  progress: number;
  dataset: string;
  mode: string;
  recordsProcessed: number;
  lastResetTime: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
}

export interface HistoryEntry {
  time: string;
  dataset: string;
  mode: string;
  durationSeconds: number;
  status: 'success' | 'failed';
  recordsProcessed: number;
  namespace: string;
}

const STATE_FILE = path.join(config.STATE_DIR, 'reset-state.json');
const HISTORY_FILE = path.join(config.STATE_DIR, 'reset-history.json');
const MAX_HISTORY_ENTRIES = 100;

const DEFAULT_STATE: Readonly<ResetState> = {
  running: false,
  progress: 0,
  dataset: '',
  mode: 'json',
  recordsProcessed: 0,
  lastResetTime: '',
  status: 'idle',
};

function ensureStateDir(): void {
  if (!fs.existsSync(config.STATE_DIR)) {
    fs.mkdirSync(config.STATE_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch (err) {
    logger.error('Failed to parse state file', { filePath, error: err });
    return fallback;
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, filePath); // atomic replace
}

export function readState(): ResetState {
  ensureStateDir();
  return readJsonFile<ResetState>(STATE_FILE, { ...DEFAULT_STATE });
}

export function writeState(state: ResetState): void {
  ensureStateDir();
  writeJsonFile(STATE_FILE, state);
}

export function patchState(patch: Partial<ResetState>): ResetState {
  const current = readState();
  const next = { ...current, ...patch };
  writeState(next);
  return next;
}

export function readHistory(): HistoryEntry[] {
  ensureStateDir();
  return readJsonFile<HistoryEntry[]>(HISTORY_FILE, []);
}

export function appendHistory(entry: HistoryEntry): void {
  ensureStateDir();
  const history = readHistory();
  history.unshift(entry); // newest first
  writeJsonFile(HISTORY_FILE, history.slice(0, MAX_HISTORY_ENTRIES));
}

export function clearHistory(): void {
  ensureStateDir();
  writeJsonFile(HISTORY_FILE, []);
}
