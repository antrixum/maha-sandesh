

export type AppEnvironment = "development" | "staging" | "production";
export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

/** v2's own Postgres. Tables (db/migrations/001_core.sql): grs, users. */
export type DatabaseConfig = {
  url: string;
  /** Rows per insert or lookup. */
  batchSize: number;
};

export const DB_TABLES = { resolutions: "grs", users: "users" } as const;

export type TwilioConfig = {
  accountSid: string;
  /** Basic auth: an API key SID and secret, or the account SID and auth token. */
  username: string;
  password: string;
  /** Sending number, E.164. */
  from: string;
  grContentSid: string;
  /** Sign-in code template; empty keeps codes on the linked phone. */
  codeContentSid: string;
  /** Names of required variables that aren't set; empty means usable. */
  missing: string[];
};

export type AppConfig = {
  environment: AppEnvironment;
  isProduction: boolean;
  isStaging: boolean;
  port: number;
  logLevel: LogLevel;
  scrapeCronExpression: string;
  /** Deeper reads of the GR list for GRs listed late (task 1.27); empty = off. */
  sweeps: { name: string; cron: string; pages: number }[];
  cleanupCronExpression: string;
  /** GRs older than this many days are deleted; 0 (the default) keeps every GR. */
  resolutionRetentionDays: number;
  scrapeOutputFile: string;
  database: DatabaseConfig | null;
  scrape: {
    earlyStopEnabled: boolean;
    earlyStopStreak: number;
    maxPages: number;
  };
  whatsappProvider: "twilio" | "webjs";
  /** Off: GRs are still saved and matched, but nobody is alerted. Codes are unaffected. */
  grAlertsEnabled: boolean;
  twilio: TwilioConfig;
  whatsapp: {
    sessionDirectory: string;
    protocolTimeoutMs: number;
    sendDelayMs: number;
    postScrapeDelayMs: number;
    readyFallbackMs: number;
  };
};

const LOG_LEVELS: readonly LogLevel[] = [
  "debug",
  "info",
  "warn",
  "error",
  "silent",
];

function parseAppEnvironment(raw: string | undefined): AppEnvironment {
  const value = (raw ?? "development").trim().toLowerCase();
  if (value === "prod" || value === "production") return "production";
  if (value === "staging" || value === "stage") return "staging";
  return "development";
}

function parseLogLevel(
  raw: string | undefined,
  fallback: LogLevel
): LogLevel {
  const value = (raw ?? "").trim().toLowerCase() as LogLevel;
  return LOG_LEVELS.includes(value) ? value : fallback;
}

function readEnvInteger(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** A cron expression from the environment; "off" turns the job off. */
function readCron(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  if (raw && ["off", "false", "0"].includes(raw.toLowerCase())) return "";
  return raw || fallback;
}

function readEnvFlag(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  return value === "1" || value === "true" || value === "yes";
}

function parseWhatsAppProvider(raw: string | undefined): "twilio" | "webjs" {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "" || value === "twilio") return "twilio";
  if (value === "webjs") return "webjs";
  throw new Error(`Invalid WHATSAPP_PROVIDER: ${raw} (use twilio or webjs)`);
}

function loadTwilioConfig(): TwilioConfig {
  const read = (name: string) => process.env[name]?.trim() || "";
  const accountSid = read("TWILIO_ACCOUNT_SID");
  const keySid = read("TWILIO_API_KEY_SID");
  const keySecret = read("TWILIO_API_KEY_SECRET");
  const authToken = read("TWILIO_AUTH_TOKEN");
  const useKey = Boolean(keySid && keySecret);
  const from = read("TWILIO_WHATSAPP_FROM").replace(/^whatsapp:/i, "");
  const grContentSid = read("TWILIO_GR_CONTENT_SID");

  const missing: string[] = [];
  if (!accountSid) missing.push("TWILIO_ACCOUNT_SID");
  if (!useKey && !authToken) {
    missing.push("TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET (or TWILIO_AUTH_TOKEN)");
  }
  if (!from) missing.push("TWILIO_WHATSAPP_FROM");
  if (!grContentSid) missing.push("TWILIO_GR_CONTENT_SID");

  return {
    accountSid,
    username: useKey ? keySid : accountSid,
    password: useKey ? keySecret : authToken,
    from,
    grContentSid,
    codeContentSid: read("TWILIO_CODE_CONTENT_SID"),
    missing,
  };
}

let cachedConfig: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const environment = parseAppEnvironment(
    process.env.APP_ENV ?? process.env.NODE_ENV
  );
  const isProduction = environment === "production";
  const isStaging = environment === "staging";
  const defaultLogLevel: LogLevel = "info";

  const databaseUrl = process.env.DATABASE_URL?.trim() || "";

  cachedConfig = {
    environment,
    isProduction,
    isStaging,
    port: readEnvInteger("PORT", 3000),
    logLevel: parseLogLevel(process.env.LOG_LEVEL, defaultLogLevel),
    scrapeCronExpression:
      process.env.SCRAPE_CRON?.trim() || "*/10 * * * *",
    cleanupCronExpression: process.env.CLEANUP_CRON?.trim() || "0 2 * * *",
    // node-cron runs in UTC here: minute 5 of every hour, and 20:30 UTC = 02:00 IST.
    sweeps: [
      { name: "hourly sweep", cron: readCron("SWEEP_CRON", "5 * * * *"), pages: readEnvInteger("SWEEP_PAGES", 15) || 15 },
      { name: "nightly sweep", cron: readCron("NIGHTLY_SWEEP_CRON", "30 20 * * *"), pages: readEnvInteger("NIGHTLY_SWEEP_PAGES", 60) || 60 },
    ].filter((sweep) => sweep.cron),
    resolutionRetentionDays: readEnvInteger("GR_RETENTION_DAYS", 0),
    scrapeOutputFile:
      process.env.OUTPUT_FILE?.trim() || "government-resolutions.json",
    database: databaseUrl
      ? { url: databaseUrl, batchSize: readEnvInteger("DB_BATCH_SIZE", 500) || 500 }
      : null,
    scrape: {
      earlyStopEnabled: readEnvFlag("SCRAPE_EARLY_STOP", true),
      earlyStopStreak: readEnvInteger("SCRAPE_EARLY_STOP_STREAK", 2) || 2,

      maxPages: Math.min(
        readEnvInteger("SCRAPE_MAX_PAGES", 10) || 10,
        10
      ),
    },
    whatsappProvider: parseWhatsAppProvider(process.env.WHATSAPP_PROVIDER),
    grAlertsEnabled: readEnvFlag("GR_ALERTS_ENABLED", true),
    twilio: loadTwilioConfig(),
    whatsapp: {
      sessionDirectory:
        process.env.WHATSAPP_SESSION_DIR?.trim() || ".wwebjs_auth",
      protocolTimeoutMs:
        readEnvInteger("WHATSAPP_PROTOCOL_TIMEOUT_MS", 600_000) || 600_000,
      sendDelayMs: readEnvInteger("WHATSAPP_SEND_DELAY_MS", 3_000) || 3_000,
      postScrapeDelayMs:
        readEnvInteger("WHATSAPP_POST_SCRAPE_DELAY_MS", 3_000) || 3_000,
      readyFallbackMs:

        readEnvInteger("WHATSAPP_READY_FALLBACK_MS", 8_000) || 8_000,
    },
  };

  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
