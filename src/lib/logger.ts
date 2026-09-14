

import { loadConfig, type LogLevel } from "../config/index.js";

async function sendDiscordError(scope: string, message: string): Promise<void> {
  const webhookUrl = process.env.DISCORD_ERROR_WEBHOOK_URL;
  if (!webhookUrl) return;

  const payload = {
    embeds: [{
      title: `❌ Error in [${scope}]`,
      description: `\`\`\`\n${message.substring(0, 4000)}\n\`\`\``,
      color: 0xFF0000,
      timestamp: new Date().toISOString()
    }]
  };

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    console.error("Failed to send error to Discord", e);
  }
}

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
  message: string
): void {
  if (!shouldLog(level)) return;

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
};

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
      const fullMessage = `${message}${detail}`;
      writeLog("error", scope, fullMessage);
      void sendDiscordError(scope, fullMessage);
    },
  };
}
