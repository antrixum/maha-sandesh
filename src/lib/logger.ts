/**
 * Simple scoped logger.
 * Production defaults to `error` only (see config.logLevel).
 * Format: `[scope] message`
 */

import { loadConfig, type LogLevel } from "../config/index.js";

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function shouldLog(level: LogLevel): boolean {
  const minimumLevel = loadConfig().logLevel;
  return LOG_LEVEL_RANK[level] >= LOG_LEVEL_RANK[minimumLevel];
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function writeLog(
  level: Exclude<LogLevel, "silent">,
  scope: string,
  message: string,
  options?: { force?: boolean }
): void {
  if (!options?.force && !shouldLog(level)) return;

  const line = `[${scope}] ${message}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export type Logger = {
  debug: (message: string) => void;
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string, error?: unknown) => void;
  /** Always printed — use when a WhatsApp message was not delivered. */
  unsent: (message: string) => void;
  /** Always printed — use when a WhatsApp message was accepted by the client. */
  delivered: (message: string) => void;
  /** Always printed — scrape/sync lifecycle (visible when LOG_LEVEL=error). */
  job: (message: string) => void;
};

/** Creates a scoped logger, e.g. `createLogger("scraper")`. */
export function createLogger(scope: string): Logger {
  return {
    debug(message) {
      writeLog("debug", scope, message);
    },
    info(message) {
      writeLog("info", scope, message);
    },
    warn(message) {
      writeLog("warn", scope, message);
    },
    error(message, error) {
      const detail = error != null ? `: ${formatError(error)}` : "";
      writeLog("error", scope, `${message}${detail}`);
    },
    unsent(message) {
      writeLog("error", scope, `MESSAGE NOT SENT: ${message}`, { force: true });
    },
    delivered(message) {
      writeLog("info", scope, `DELIVERED: ${message}`, { force: true });
    },
    job(message) {
      writeLog("info", scope, `JOB: ${message}`, { force: true });
    },
  };
}
