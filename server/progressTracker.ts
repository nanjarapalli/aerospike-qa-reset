import { EventEmitter } from 'events';
import { patchState } from './stateStore';
import { logger } from './logger';

const PROGRESS_LOG_INTERVAL = 10_000;

export interface ProgressSnapshot {
  percent: number;
  recordsProcessed: number;
  totalRecords: number;
  dataset: string;
  mode: string;
}

export class ProgressTracker extends EventEmitter {
  private totalRecords = 0;
  private processedRecords = 0;
  private lastLoggedCount = 0;
  private dataset = '';
  private mode = '';
  private startedAt = 0;

  initialize(totalRecords: number, dataset: string, mode: string): void {
    this.totalRecords = totalRecords;
    this.processedRecords = 0;
    this.lastLoggedCount = 0;
    this.dataset = dataset;
    this.mode = mode;
    this.startedAt = Date.now();

    patchState({
      running: true,
      progress: 0,
      dataset,
      mode,
      recordsProcessed: 0,
      status: 'running',
    });

    logger.info('Progress tracker initialized', { totalRecords, dataset, mode });
  }

  increment(count: number = 1): void {
    this.processedRecords += count;

    const percent =
      this.totalRecords > 0
        ? Math.min(100, Math.floor((this.processedRecords / this.totalRecords) * 100))
        : 0;

    patchState({ progress: percent, recordsProcessed: this.processedRecords });

    if (this.processedRecords - this.lastLoggedCount >= PROGRESS_LOG_INTERVAL) {
      this.lastLoggedCount =
        Math.floor(this.processedRecords / PROGRESS_LOG_INTERVAL) *
        PROGRESS_LOG_INTERVAL;

      const elapsedSec = (Date.now() - this.startedAt) / 1000;
      const rps =
        elapsedSec > 0 ? Math.floor(this.processedRecords / elapsedSec) : 0;

      logger.info('Reset progress', {
        processed: this.processedRecords,
        total: this.totalRecords,
        percent: `${percent}%`,
        rps,
      });

      this.emit('progress', this.snapshot());
    }
  }

  snapshot(): ProgressSnapshot {
    return {
      percent:
        this.totalRecords > 0
          ? Math.min(
              100,
              Math.floor((this.processedRecords / this.totalRecords) * 100)
            )
          : 0,
      recordsProcessed: this.processedRecords,
      totalRecords: this.totalRecords,
      dataset: this.dataset,
      mode: this.mode,
    };
  }

  complete(): void {
    patchState({
      running: false,
      progress: 100,
      recordsProcessed: this.processedRecords,
      status: 'completed',
      lastResetTime: new Date().toISOString(),
    });

    const elapsed = ((Date.now() - this.startedAt) / 1000).toFixed(1);
    logger.info('Reset completed', {
      totalProcessed: this.processedRecords,
      elapsedSeconds: elapsed,
    });

    this.emit('complete', this.snapshot());
  }

  fail(error: string): void {
    patchState({ running: false, status: 'failed' });
    logger.error('Reset failed', {
      error,
      processedSoFar: this.processedRecords,
    });
    this.emit('fail', { error, ...this.snapshot() });
  }
}

export const progressTracker = new ProgressTracker();
