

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
  cleanupCronExpression: string;
  /** GRs older than this many days are deleted; 0 (the default) keeps every GR. */
  resolutionRetentionDays: number;
  scrapeOutputFile: string;
  supabase: SupabaseConfig | null;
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

  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    "";
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    "";

  const useProductionTables = isProduction;
  const defaultResolutionsTable = useProductionTables
    ? "gov-res"
    : "gov-res-staging";
  const defaultUsersTable = useProductionTables
    ? "gov-users-v2"
    : "gov-users-v2";

  cachedConfig = {
    environment,
    isProduction,
    isStaging,
    port: readEnvInteger("PORT", 3000),
    logLevel: parseLogLevel(process.env.LOG_LEVEL, defaultLogLevel),
    scrapeCronExpression:
      process.env.SCRAPE_CRON?.trim() || "*/10 * * * *",
    cleanupCronExpression: process.env.CLEANUP_CRON?.trim() || "0 2 * * *",
    resolutionRetentionDays: readEnvInteger("GR_RETENTION_DAYS", 0),
    scrapeOutputFile:
      process.env.OUTPUT_FILE?.trim() || "government-resolutions.json",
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
