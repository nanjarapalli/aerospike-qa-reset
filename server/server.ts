import express, { Request, Response, NextFunction } from 'express';
import * as path from 'path';
import { config, validateConfig } from './config';
import { logger } from './logger';
import { resetRouter } from './resetController';

// ─── Validate config on startup ───────────────────────────────────────────────

try {
  validateConfig(config);
} catch (err) {
  console.error('Configuration error:', err instanceof Error ? err.message : err);
  process.exit(1);
}

// ─── App setup ────────────────────────────────────────────────────────────────

const app = express();

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── CORS ─────────────────────────────────────────────────────────────────────

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  next();
});

app.options('*', (_req, res) => res.sendStatus(200));

// ─── Request logging ──────────────────────────────────────────────────────────

app.use((req: Request, _res: Response, next: NextFunction) => {
  logger.debug('HTTP request', { method: req.method, url: req.url, ip: req.ip });
  next();
});

// ─── Static web dashboard ─────────────────────────────────────────────────────

const webDir = path.resolve(__dirname, '../web');
app.use(express.static(webDir));

// ─── API routes ───────────────────────────────────────────────────────────────

app.use('/', resetRouter);

// ─── SPA fallback ─────────────────────────────────────────────────────────────

app.get('*', (_req: Request, res: Response) => {
  res.sendFile(path.join(webDir, 'index.html'));
});

// ─── Error handler ────────────────────────────────────────────────────────────

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error('Unhandled request error', {
    message: err.message,
    stack: err.stack,
  });
  res.status(500).json({
    error: 'Internal server error',
    message: err.message,
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────

const server = app.listen(config.PORT, () => {
  logger.info('Aerospike QA Reset server started', {
    port: config.PORT,
    aerospikeHost: config.AEROSPIKE_HOST,
    aerospikePort: config.AEROSPIKE_PORT,
    namespace: config.AEROSPIKE_NAMESPACE,
    resetMode: config.RESET_MODE,
    mockMode: config.MOCK_AEROSPIKE,
    dashboard: `http://localhost:${config.PORT}`,
  });
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    logger.error(
      `Port ${config.PORT} is already in use. ` +
      `Kill the existing process first:\n  fuser -k ${config.PORT}/tcp`
    );
  } else {
    logger.error('Server listen error', { code: err.code, message: err.message });
  }
  process.exit(1);
});

// ─── Graceful shutdown ────────────────────────────────────────────────────────

async function shutdown(signal: string): Promise<void> {
  logger.info(`Received ${signal}, shutting down gracefully`);
  server.close(async () => {
    try {
      const { closeClient } = await import('./aerospikeClient');
      await closeClient();
    } catch {
      // ignore
    }
    logger.info('Server stopped');
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { message: err.message, stack: err.stack });
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    reason: reason instanceof Error ? reason.message : String(reason),
  });
  // Log but do not exit - keeps the server alive for transient async errors
});
export default app;
