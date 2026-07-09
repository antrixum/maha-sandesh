/**
 * Lightweight structured logger.
 * Production defaults to `error` only (see config.logLevel).
 */

import { loadConfig, type LogLevel } from "../config/index.js";

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

type LogFields = Record<string, unknown>;

function shouldLog(level: LogLevel): boolean {
  const minimumLevel = loadConfig().logLevel;
  return LOG_LEVEL_RANK[level] >= LOG_LEVEL_RANK[minimumLevel];
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}

function writeLog(
  level: Exclude<LogLevel, "silent">,
  scope: string,
  message: string,
  fields?: LogFields
): void {
  if (!shouldLog(level)) return;

  const { environment } = loadConfig();
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    environment,
    scope,
    message,
    ...fields,
  };

  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export type Logger = {
  debug: (message: string, fields?: LogFields) => void;
  info: (message: string, fields?: LogFields) => void;
  warn: (message: string, fields?: LogFields) => void;
  /** Pass an Error as the second arg, or a fields object. */
  error: (message: string, errorOrFields?: unknown, fields?: LogFields) => void;
};

/** Creates a scoped logger, e.g. `createLogger("scraper")`. */
export function createLogger(scope: string): Logger {
  return {
    debug(message, fields) {
      writeLog("debug", scope, message, fields);
    },
    info(message, fields) {
      writeLog("info", scope, message, fields);
    },
    warn(message, fields) {
      writeLog("warn", scope, message, fields);
    },
    error(message, errorOrFields, fields) {
      const extraFields: LogFields = { ...(fields ?? {}) };

      if (errorOrFields instanceof Error) {
        extraFields.error = formatError(errorOrFields);
      } else if (typeof errorOrFields === "string") {
        extraFields.error = errorOrFields;
      } else if (errorOrFields && typeof errorOrFields === "object") {
        Object.assign(extraFields, errorOrFields as LogFields);
      } else if (errorOrFields != null) {
        extraFields.error = formatError(errorOrFields);
      }

      writeLog("error", scope, message, extraFields);
    },
  };
}
