import * as fs from 'fs';
import * as path from 'path';

export interface Config {
  AEROSPIKE_HOST: string;
  AEROSPIKE_PORT: number;
  AEROSPIKE_NAMESPACE: string;
  RESET_MODE: 'json' | 'backup';
  JSON_BATCH_SIZE: number;
  JSON_CONCURRENCY: number;
  SUPPORTED_NAMESPACES: string[];
  DATASETS_DIR: string;
  BACKUP_DIR: string;
  STATE_DIR: string;
  PORT: number;
  LOG_LEVEL: string;
  MOCK_AEROSPIKE: boolean;
}

function loadDefaultConfig(): Record<string, unknown> {
  const configPath = path.resolve(__dirname, '../config/default.json');
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch {
    return {};
  }
}

function loadEnvConfig(): Record<string, string> {
  const envConfigFile = process.env.CONFIG_FILE;
  if (!envConfigFile) return {};
  try {
    return JSON.parse(fs.readFileSync(envConfigFile, 'utf-8'));
  } catch {
    return {};
  }
}

function loadConfig(): Config {
  const defaults = loadDefaultConfig();
  const envFile = loadEnvConfig();

  function get(key: string, fallback: unknown): unknown {
    return process.env[key] ?? envFile[key] ?? defaults[key] ?? fallback;
  }

  const supportedNamespacesRaw = process.env.SUPPORTED_NAMESPACES;
  const supportedNamespaces: string[] = supportedNamespacesRaw
    ? supportedNamespacesRaw.split(',').map((s) => s.trim())
    : ((envFile.SUPPORTED_NAMESPACES as unknown) as string[] | undefined) ??
      ((defaults.SUPPORTED_NAMESPACES as unknown) as string[] | undefined) ??
      ['test'];

  return {
    AEROSPIKE_HOST: String(get('AEROSPIKE_HOST', 'localhost')),
    AEROSPIKE_PORT: Number(get('AEROSPIKE_PORT', 3000)),
    AEROSPIKE_NAMESPACE: String(get('AEROSPIKE_NAMESPACE', 'test')),
    RESET_MODE: String(get('RESET_MODE', 'json')) as 'json' | 'backup',
    JSON_BATCH_SIZE: Number(get('JSON_BATCH_SIZE', 1000)),
    JSON_CONCURRENCY: Number(get('JSON_CONCURRENCY', 50)),
    SUPPORTED_NAMESPACES: supportedNamespaces,
    DATASETS_DIR:
      process.env.DATASETS_DIR ?? path.resolve(__dirname, '../datasets'),
    BACKUP_DIR:
      process.env.BACKUP_DIR ?? path.resolve(__dirname, '../backup'),
    STATE_DIR:
      process.env.STATE_DIR ?? path.resolve(__dirname, '../state'),
    PORT: Number(get('PORT', 3000)),
    LOG_LEVEL: String(get('LOG_LEVEL', 'info')),
    MOCK_AEROSPIKE: process.env.MOCK_AEROSPIKE === 'true',
  };
}

export const config = loadConfig();

export function validateConfig(cfg: Config): void {
  if (!cfg.AEROSPIKE_HOST) throw new Error('AEROSPIKE_HOST is required');
  if (cfg.AEROSPIKE_PORT < 1 || cfg.AEROSPIKE_PORT > 65535)
    throw new Error('AEROSPIKE_PORT must be between 1 and 65535');
  if (!['json', 'backup'].includes(cfg.RESET_MODE))
    throw new Error('RESET_MODE must be "json" or "backup"');
  if (cfg.JSON_BATCH_SIZE < 1)
    throw new Error('JSON_BATCH_SIZE must be >= 1');
  if (cfg.JSON_CONCURRENCY < 1)
    throw new Error('JSON_CONCURRENCY must be >= 1');
  if (cfg.SUPPORTED_NAMESPACES.length === 0)
    throw new Error('SUPPORTED_NAMESPACES must not be empty');
}
