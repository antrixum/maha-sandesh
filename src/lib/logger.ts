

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

export function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack || `${error.name}: ${error.message}`;
  }
  if (typeof error === "object" && error !== null) {
    const obj = error as Record<string, unknown>;
    const code = obj.code ? `[${obj.code}] ` : "";
    const msg = obj.message || obj.error_description || obj.error || obj.msg;
    const details = obj.details ? `\nDetails: ${String(obj.details)}` : "";
    const hint = obj.hint ? `\nHint: ${String(obj.hint)}` : "";

    if (msg || obj.code || obj.details) {
      return `${code}${msg ? String(msg) : "Error"}${details}${hint}`;
    }

    try {
      return JSON.stringify(error, null, 2);
    } catch {
      return String(error);
    }
  }
  return String(error);
}


const discordLogBuffer: string[] = [];
let discordLogTimeout: ReturnType<typeof setTimeout> | null = null;

function flushDiscordLogs() {
  if (discordLogBuffer.length === 0) return;
  const webhookUrl = process.env.DISCORD_PROCESS_LOG_WEBHOOK_URL;
  if (!webhookUrl) {
    discordLogBuffer.length = 0;
    return;
  }

  const text = discordLogBuffer.join("\n").substring(0, 1900); // Discord webhook message max length is 2000 chars
  discordLogBuffer.length = 0;

  const payload = {
    content: `\`\`\`log\n${text}\n\`\`\``
  };

  fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }).catch((err) => {
    console.error("Failed to stream logs to Discord", err);
  });
}

function queueDiscordLog(line: string) {
  discordLogBuffer.push(line);
  if (!discordLogTimeout) {
    discordLogTimeout = setTimeout(() => {
      discordLogTimeout = null;
      flushDiscordLogs();
    }, 3000);
  }
}

function writeLog(
  level: Exclude<LogLevel, "silent">,
  scope: string,
  message: string
): void {
  if (!shouldLog(level)) return;

  const timestamp = new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  });
  const line = `[${timestamp}] [${scope}] ${message}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);

  queueDiscordLog(line);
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
