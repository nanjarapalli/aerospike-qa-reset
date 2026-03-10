import * as fs from 'fs';
import * as path from 'path';
import { config } from './config';
import { logger } from './logger';

export interface DatasetInfo {
  name: string;
  path: string;
  sets: string[];
  version: string;
  totalFiles: number;
}

export interface DatasetFile {
  setName: string;
  filePath: string;
}

export function listDatasets(): DatasetInfo[] {
  const datasetsDir = config.DATASETS_DIR;

  if (!fs.existsSync(datasetsDir)) {
    logger.warn('Datasets directory not found', { path: datasetsDir });
    return [];
  }

  const entries = fs.readdirSync(datasetsDir, { withFileTypes: true });
  const datasets: DatasetInfo[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const datasetPath = path.join(datasetsDir, entry.name);
    let files: string[];

    try {
      files = fs.readdirSync(datasetPath).filter((f) => f.endsWith('.json'));
    } catch (err) {
      logger.warn('Cannot read dataset directory', {
        path: datasetPath,
        error: err,
      });
      continue;
    }

    const sets = files.map((f) => path.basename(f, '.json'));

    datasets.push({
      name: entry.name,
      path: datasetPath,
      sets,
      version: entry.name,
      totalFiles: files.length,
    });
  }

  logger.debug('Listed datasets', { count: datasets.length });
  return datasets;
}

export function getDataset(name: string): DatasetInfo | null {
  return listDatasets().find((d) => d.name === name) ?? null;
}

export function getDatasetFiles(datasetName: string): DatasetFile[] {
  const dataset = getDataset(datasetName);
  if (!dataset) {
    throw new Error(`Dataset '${datasetName}' not found in ${config.DATASETS_DIR}`);
  }

  const jsonFiles = fs
    .readdirSync(dataset.path)
    .filter((f) => f.endsWith('.json'));

  return jsonFiles.map((file) => ({
    setName: path.basename(file, '.json'),
    filePath: path.join(dataset.path, file),
  }));
}

export function countRecordsInFile(filePath: string): number {
  try {
    const content = fs.readFileSync(filePath, 'utf-8').trim();
    // Quick count by parsing
    const arr = JSON.parse(content);
    return Array.isArray(arr) ? arr.length : 0;
  } catch (err) {
    logger.warn('Cannot count records in file', { filePath, error: err });
    return 0;
  }
}

export function estimateTotalRecords(datasetName: string): number {
  const files = getDatasetFiles(datasetName);
  let total = 0;
  for (const { filePath } of files) {
    total += countRecordsInFile(filePath);
  }
  return total;
}

export function datasetExists(name: string): boolean {
  return getDataset(name) !== null;
}
