import winston from 'winston';
import * as fs from 'fs';

const logsDir = 'logs';
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const { combine, timestamp, printf, colorize, json, errors } = winston.format;

const consoleFormat = printf(
  ({ level, message, timestamp: ts, stack, ...meta }) => {
    const metaStr =
      Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    const stackStr = stack ? `\n${stack}` : '';
    return `${ts} [${level.toUpperCase().padEnd(5)}] ${message}${metaStr}${stackStr}`;
  }
);

const fileFormat = combine(
  errors({ stack: true }),
  timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  json()
);

const consoleTransport = new winston.transports.Console({
  format: combine(
    errors({ stack: true }),
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
    process.env.NODE_ENV === 'production' ? json() : combine(colorize(), consoleFormat)
  ),
});

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  defaultMeta: { service: 'aerospike-qa-reset' },
  transports: [
    consoleTransport,
    new winston.transports.File({
      filename: `${logsDir}/error.log`,
      level: 'error',
      format: fileFormat,
      maxsize: 10 * 1024 * 1024, // 10 MB
      maxFiles: 5,
    }),
    new winston.transports.File({
      filename: `${logsDir}/combined.log`,
      format: fileFormat,
      maxsize: 50 * 1024 * 1024, // 50 MB
      maxFiles: 10,
    }),
  ],
  // Do NOT use exceptionHandlers/rejectionHandlers here - they silently write
  // to a log file AND exit the process, hiding errors from the terminal.
  // Process-level handlers are registered in server.ts instead.
  exitOnError: false,
});
