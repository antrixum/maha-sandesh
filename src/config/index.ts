/**
 * Central application configuration.
 * Table names switch automatically with APP_ENV (staging vs production).
 */

export type AppEnvironment = "development" | "staging" | "production";
export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export type SupabaseConfig = {
  url: string;
  serviceRoleKey: string;
  resolutionsTable: string;
  usersTable: string;
  uniqueColumn: string;
  batchSize: number;
  fetchPageSize: number;
  skipExistingPrefetch: boolean;
};

export type AppConfig = {
  environment: AppEnvironment;
  isProduction: boolean;
  isStaging: boolean;
  port: number;
  logLevel: LogLevel;
  scrapeCronExpression: string;
  cleanupCronExpression: string;
  resolutionRetentionDays: number;
  scrapeOutputFile: string;
  pendingNotificationsFile: string;
  pendingNotificationsMaxAttempts: number;
  supabase: SupabaseConfig | null;
  scrape: {
    earlyStopEnabled: boolean;
    earlyStopStreak: number;
    maxPages: number;
  };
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

function readEnvFlag(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  return value === "1" || value === "true" || value === "yes";
}

let cachedConfig: AppConfig | null = null;

/** Loads and caches config from process.env. Call once after dotenv. */
export function loadConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const environment = parseAppEnvironment(
    process.env.APP_ENV ?? process.env.NODE_ENV
  );
  const isProduction = environment === "production";
  const isStaging = environment === "staging";
  const defaultLogLevel: LogLevel = isProduction ? "error" : "info";

  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    "";
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    "";

  // Only production writes to live tables; development + staging share staging tables.
  const useProductionTables = isProduction;
  const defaultResolutionsTable = useProductionTables
    ? "gov-res"
    : "gov-res-staging";
  const defaultUsersTable = useProductionTables
    ? "gov-users"
    : "gov-users-staging";

  cachedConfig = {
    environment,
    isProduction,
    isStaging,
    port: readEnvInteger("PORT", 3000),
    logLevel: parseLogLevel(process.env.LOG_LEVEL, defaultLogLevel),
    scrapeCronExpression:
      process.env.SCRAPE_CRON?.trim() || "*/10 * * * *",
    cleanupCronExpression: process.env.CLEANUP_CRON?.trim() || "0 2 * * *",
    resolutionRetentionDays:
      readEnvInteger("GR_RETENTION_DAYS", 30) || 30,
    scrapeOutputFile:
      process.env.OUTPUT_FILE?.trim() || "government-resolutions.json",
    pendingNotificationsFile:
      process.env.PENDING_WHATSAPP_FILE?.trim() ||
      "data/pending-whatsapp.json",
    pendingNotificationsMaxAttempts:
      readEnvInteger("PENDING_WHATSAPP_MAX_ATTEMPTS", 5) || 5,
    supabase:
      supabaseUrl && serviceRoleKey
        ? {
            url: supabaseUrl,
            serviceRoleKey,
            resolutionsTable:
              process.env.SUPABASE_GOVT_RES_TABLE?.trim() ||
              defaultResolutionsTable,
            usersTable:
              process.env.SUPABASE_GOV_USERS_TABLE?.trim() ||
              defaultUsersTable,
            uniqueColumn:
              process.env.SUPABASE_RESOLUTION_UNIQUE_COL?.trim() || "ref_id",
            batchSize: readEnvInteger("SUPABASE_BATCH_SIZE", 500) || 500,
            fetchPageSize:
              readEnvInteger("SUPABASE_PREFETCH_PAGE_SIZE", 1000) || 1000,
            skipExistingPrefetch: readEnvFlag(
              "SUPABASE_SKIP_EXISTING_PREFETCH",
              false
            ),
          }
        : null,
    scrape: {
      earlyStopEnabled: readEnvFlag("SCRAPE_EARLY_STOP", true),
      earlyStopStreak: readEnvInteger("SCRAPE_EARLY_STOP_STREAK", 2) || 2,
      // Hard cap: never scrape more than 10 pages per run.
      maxPages: Math.min(
        readEnvInteger("SCRAPE_MAX_PAGES", 10) || 10,
        10
      ),
    },
    whatsapp: {
      sessionDirectory:
        process.env.WHATSAPP_SESSION_DIR?.trim() || ".wwebjs_auth",
      protocolTimeoutMs:
        readEnvInteger("WHATSAPP_PROTOCOL_TIMEOUT_MS", 600_000) || 600_000,
      sendDelayMs: readEnvInteger("WHATSAPP_SEND_DELAY_MS", 1_000) || 1_000,
      postScrapeDelayMs:
        readEnvInteger("WHATSAPP_POST_SCRAPE_DELAY_MS", 3_000) || 3_000,
      readyFallbackMs:
        // After loading hits 100%, mark ready via page ping if `ready` never fires.
        readEnvInteger("WHATSAPP_READY_FALLBACK_MS", 8_000) || 8_000,
    },
  };

  return cachedConfig;
}

/** Clears cached config so env changes take effect (tests / scripts). */
export function resetConfigCache(): void {
  cachedConfig = null;
}
