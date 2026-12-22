import "dotenv/config";
import express, { type Request, type Response } from "express";
import { spawnSync } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import cron from "node-cron";
import { DB_TABLES, loadConfig } from "./config/index.js";
import { createLogger, formatError } from "./lib/logger.js";
import {
  deleteExpiredResolutions,
  isDatabaseConfigured,
  refreshAlertsSwitch,
  sendPendingAlerts,
} from "./repositories/resolutionRepository.js";
import { REGULAR_SCRAPE, type ScrapeKind, scrapeAndSyncResolutions } from "./services/resolutionScraper.js";
import {
  getSenderStates,
  getSenderStatus,
  initSenders,
  isCodeSenderReady,
  sendSignInCode,
  waitForAlertSender,
} from "./services/messageSender.js";

const config = loadConfig();
const log = createLogger("server");

const app = express();
app.use(express.json());

let isScrapeRunning = false;
let isCleanupRunning = false;

// Last run of each scheduled job, for the admin System health page. In memory,
// so it resets when the worker restarts.
type JobRun = {
  source: "cron" | "manual";
  /** For scrapes: "scrape", "hourly sweep" or "nightly sweep". */
  kind?: string;
  startedAt: string;
  finishedAt?: string;
  ok?: boolean;
  summary?: string;
  error?: string;
};
const lastJobRuns: { scrape: JobRun | null; cleanup: JobRun | null } = {
  scrape: null,
  cleanup: null,
};
// When a scrape or sweep last finished without an error: System health warns when this is old.
let lastScrapeOkAt: string | null = null;

type HeartbeatStats = {
  newCount: number;
  totalScraped?: number;
  pagesVisited?: number;
  llmCallsCount?: number;
  regexBypassCount?: number;
  audienceCounts?: Record<string, number>;
  modelsUsed?: Record<string, number>;
};

async function sendDiscordHeartbeat(stats: HeartbeatStats | number): Promise<void> {
  const webhookUrl = process.env.DISCORD_HEARTBEAT_WEBHOOK_URL;
  if (!webhookUrl) return;

  const newCount = typeof stats === "number" ? stats : stats.newCount;
  const totalScraped = typeof stats === "number" ? newCount : (stats.totalScraped ?? newCount);
  const pagesVisited = typeof stats === "number" ? 1 : (stats.pagesVisited ?? 1);
  const llmCalls = typeof stats === "number" ? 0 : (stats.llmCallsCount ?? 0);
  const regexBypasses = typeof stats === "number" ? 0 : (stats.regexBypassCount ?? 0);
  const audienceCounts = typeof stats === "number" ? undefined : stats.audienceCounts;
  const modelsUsed = typeof stats === "number" ? undefined : stats.modelsUsed;

  const config = loadConfig();
  const isDbConfigured = isDatabaseConfigured();
  const dbStatusText = isDbConfigured
    ? `✅ Saved to Postgres (\`${DB_TABLES.resolutions}\`) • WhatsApp notifications active`
    : `⚠️ Database NOT configured (saved locally to government-resolutions.json)`;

  let modelsStr = "Gemini Flash";
  if (modelsUsed && Object.keys(modelsUsed).length > 0) {
    modelsStr = Object.entries(modelsUsed)
      .map(([m, c]) => `${m} (${c})`)
      .join(", ");
  }

  const audienceParts: string[] = [];
  if (audienceCounts) {
    if (audienceCounts.POLITICAL_LEADERSHIP) audienceParts.push(`🏛️ Cabinet & Public Policy: **${audienceCounts.POLITICAL_LEADERSHIP}**`);
    if (audienceCounts.BUREAUCRACY_OFFICIALS) audienceParts.push(`👔 Govt Officers: **${audienceCounts.BUREAUCRACY_OFFICIALS}**`);
    if (audienceCounts.CITIZEN_PUBLIC) audienceParts.push(`👥 Citizen: **${audienceCounts.CITIZEN_PUBLIC}**`);
    if (audienceCounts.COMMERCIAL_VENDOR) audienceParts.push(`💼 Commercial: **${audienceCounts.COMMERCIAL_VENDOR}**`);
  }

  const fields = [
    {
      name: "📋 Portal Scan",
      value: `• **${totalScraped}** total GR(s) on portal\n• **${pagesVisited}** page(s) checked`,
      inline: true
    },
    {
      name: "🆕 New Resolutions",
      value: newCount > 0 
        ? `• **${newCount}** new GR(s) processed` 
        : `• **0** new (all already indexed)`,
      inline: true
    },
    {
      name: "🤖 LLM Telemetry",
      value: llmCalls > 0
        ? `• **${llmCalls}** call(s) made\n• Model: \`${modelsStr}\``
        : `• **0** calls (100% saved by DB cache)`,
      inline: true
    },
    {
      name: "⚡ Phase 0 Regex",
      value: regexBypasses > 0
        ? `• **${regexBypasses}** GR(s) bypassed LLM (0 tokens)`
        : `• **0** bypasses`,
      inline: true
    }
  ];

  if (audienceParts.length > 0) {
    fields.push({
      name: "🎯 5D Audience Breakdown",
      value: audienceParts.join(" | "),
      inline: false
    });
  }

  fields.push({
    name: "🗄️ Database Sync",
    value: dbStatusText,
    inline: false
  });

  const embedColor = newCount > 0 ? 0x2ECC71 : 0x3498DB;
  const nowTs = Math.floor(Date.now() / 1000);

  const payload = {
    content: `💓 **Scraper Heartbeat:** ${newCount} new GR(s) found | 🤖 \`${llmCalls}\` LLM call(s) made | ⚡ \`${regexBypasses}\` Phase 0 bypass(es)`,
    embeds: [{
      title: "💓 Maharashtra GR Scraper Heartbeat",
      description: `Scrape cycle completed at <t:${nowTs}:f> (<t:${nowTs}:R>)`,
      color: embedColor,
      fields,
      footer: {
        text: "Maharashtra GR Intelligence • 5D Waterfall Engine"
      },
      timestamp: new Date().toISOString()
    }]
  };

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    log.error("Failed to send Discord heartbeat", err);
  }
}

function sendShutdownNotificationSync(signal: string): void {
  const webhooks = [
    process.env.DISCORD_ERROR_WEBHOOK_URL,
  ].filter(Boolean) as string[];

  if (!webhooks.length) return;

  const payload = JSON.stringify({
    embeds: [{
      title: "\ud83d\uded1 Server Shutting Down",
      description: `The government resolution server is gracefully shutting down due to a \`${signal}\` signal.`,
      color: 0xFFA500,
      timestamp: new Date().toISOString()
    }]
  });

  // Build a tiny Node script that sends all webhook requests and waits for them
  const script = `
    Promise.all(${JSON.stringify(webhooks)}.map(url =>
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: ${JSON.stringify(payload)}
      }).catch(() => {})
    )).then(() => process.exit(0)).catch(() => process.exit(1));
  `;

  // spawnSync blocks the main thread until the child exits — Windows can't kill us mid-flight
  spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    timeout: 5000,
    stdio: "ignore",
  });
}

async function runScrapeJob(source: "cron" | "manual", kind: ScrapeKind = REGULAR_SCRAPE): Promise<void> {
  if (isScrapeRunning) {
    log.warn(`Scrape already in progress — skipping ${kind.name} (${source})`);
    return;
  }

  await refreshAlertsSwitch();
  await waitForAlertSender(30_000);

  isScrapeRunning = true;
  const run: JobRun = { source, kind: kind.name, startedAt: new Date().toISOString() };
  lastJobRuns.scrape = run;
  log.info(`Starting government resolution ${kind.name} (${source})`);
  try {
    const scrapeResult = await scrapeAndSyncResolutions(kind);
    log.info(`Scrape and sync complete (${source}): ${scrapeResult.newCount} new GR(s), ${scrapeResult.llmCallsCount} LLM calls`);
    const waited = await sendPendingAlerts();
    run.ok = true;
    lastScrapeOkAt = new Date().toISOString();
    run.summary =
      `${scrapeResult.newCount} new GR${scrapeResult.newCount === 1 ? "" : "s"}` +
      (scrapeResult.savedQuietly ? `, ${scrapeResult.savedQuietly} older saved without alerts` : "") +
      (waited ? `, alerts sent for ${waited} GR${waited === 1 ? "" : "s"} that waited for WhatsApp` : "") +
      (scrapeResult.totalScraped != null ? ` of ${scrapeResult.totalScraped} read on ${scrapeResult.pagesVisited} page${scrapeResult.pagesVisited === 1 ? "" : "s"}` : "");
    void sendDiscordHeartbeat(scrapeResult);
  } catch (error) {
    log.error(`Scrape failed (${source})`, error);
    run.ok = false;
    run.error = formatError(error);
    throw error;
  } finally {
    run.finishedAt = new Date().toISOString();
    isScrapeRunning = false;
  }
}

async function runCleanupJob(source: "cron" | "manual"): Promise<{
  scanned: number;
  deleted: number;
  unparseable: number;
} | null> {
  if (isCleanupRunning) {
    log.warn(`Cleanup already in progress — skipping (${source})`);
    return null;
  }

  isCleanupRunning = true;
  const run: JobRun = { source, startedAt: new Date().toISOString() };
  lastJobRuns.cleanup = run;
  log.info(
    `Starting resolution retention cleanup (${source}, ${config.resolutionRetentionDays}d)`
  );
  try {
    const result = await deleteExpiredResolutions(
      config.resolutionRetentionDays
    );
    log.info(
      `Cleanup finished (${source}): scanned ${result.scanned}, deleted ${result.deleted}`
    );
    run.ok = true;
    run.summary = config.resolutionRetentionDays === 0
      ? "Nothing removed: every GR is kept"
      : `${result.deleted} old GR${result.deleted === 1 ? "" : "s"} removed of ${result.scanned} checked`;
    return result;
  } catch (error) {
    log.error(`Cleanup failed (${source})`, error);
    run.ok = false;
    run.error = formatError(error);
    throw error;
  } finally {
    run.finishedAt = new Date().toISOString();
    isCleanupRunning = false;
  }
}

app.get("/", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "gov-server",
    environment: config.environment,
  });
});

app.get("/crash", () => {
  // Simulates an asynchronous fatal crash that bypasses Express error handling
  setTimeout(() => {
    throw new Error("🚨 SIMULATED FATAL CRASH FOR TESTING 🚨");
  }, 100);
});

app.get("/health", (_request: Request, response: Response) => {
  // 503 when WhatsApp gave up, so the container health check reports it
  // (waiting for a QR scan is "initialising", not a failure).
  const senders = getSenderStates();
  const whatsapp = senders.alerts.state;
  response.status(whatsapp === "failed" ? 503 : 200).json({
    status: whatsapp === "failed" ? "degraded" : "ok",
    environment: config.environment,
    whatsapp,
    senders,
    isScrapeRunning,
    isCleanupRunning,
    tables: config.database ? DB_TABLES : null,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// Internal API used by the portal API (admin console). Never published through
// nginx; it also needs WORKER_API_KEY, because the QR it returns links a
// device to the sending WhatsApp account.
const WORKER_API_KEY = (process.env.WORKER_API_KEY || "").trim();

function hasWorkerKey(request: Request): boolean {
  const given = String(request.header("x-worker-key") || "");
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(WORKER_API_KEY).digest();
  return timingSafeEqual(a, b);
}

app.get("/internal/whatsapp", async (request: Request, response: Response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!WORKER_API_KEY) {
    response.status(503).json({ error: "WORKER_API_KEY is not configured" });
    return;
  }
  if (!hasWorkerKey(request)) {
    response.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    await refreshAlertsSwitch();
    response.json(await getSenderStatus());
  } catch (error) {
    log.error("WhatsApp status failed", error);
    response.status(500).json({ error: formatError(error) });
  }
});

// Sends a portal sign-in code. The API generates, stores and checks the code;
// the worker only delivers the message. 503 when WhatsApp isn't linked/ready so
// the portal can say so instead of waiting.
app.post("/internal/send-code", async (request: Request, response: Response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!WORKER_API_KEY) {
    response.status(503).json({ error: "WORKER_API_KEY is not configured" });
    return;
  }
  if (!hasWorkerKey(request)) {
    response.status(401).json({ error: "unauthorized" });
    return;
  }
  const phone = String(request.body?.phone || "").replace(/\D/g, "");
  const code = String(request.body?.code || "");
  if (!/^91\d{10}$/.test(phone) || !/^\d{6}$/.test(code)) {
    response.status(400).json({ error: "phone (91XXXXXXXXXX) and a 6-digit code are required" });
    return;
  }
  if (!isCodeSenderReady()) {
    response.status(503).json({ error: "whatsapp_not_ready" });
    return;
  }
  try {
    const sent = await sendSignInCode(phone, code);
    if (!sent) {
      response.status(502).json({ error: "send_failed" });
      return;
    }
    log.info(`Sign-in code sent to ${phone.slice(0, 4)}XXXX${phone.slice(-3)}`);
    response.json({ sent: true });
  } catch (error) {
    log.error("Sign-in code send failed", error);
    response.status(502).json({ error: "send_failed" });
  }
});

// Worker status for the admin System health page (via the API).
app.get("/internal/status", (request: Request, response: Response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!WORKER_API_KEY) {
    response.status(503).json({ error: "WORKER_API_KEY is not configured" });
    return;
  }
  if (!hasWorkerKey(request)) {
    response.status(401).json({ error: "unauthorized" });
    return;
  }
  response.json({
    environment: config.environment,
    whatsapp: getSenderStates().alerts.state,
    senders: getSenderStates(),
    databaseConfigured: isDatabaseConfigured(),
    tables: config.database ? DB_TABLES : null,
    jobs: {
      scrape: {
        schedule: config.scrapeCronExpression,
        running: isScrapeRunning,
        last: lastJobRuns.scrape,
        lastOkAt: lastScrapeOkAt,
        sweeps: config.sweeps,
      },
      cleanup: {
        schedule: config.cleanupCronExpression,
        running: isCleanupRunning,
        retentionDays: config.resolutionRetentionDays,
        last: lastJobRuns.cleanup,
      },
    },
    // node-cron runs in the process time zone (UTC in the container unless TZ is set).
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// Starts a job from the admin page and returns at once (a scrape takes minutes).
app.post("/internal/jobs/:name", (request: Request, response: Response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!WORKER_API_KEY) {
    response.status(503).json({ error: "WORKER_API_KEY is not configured" });
    return;
  }
  if (!hasWorkerKey(request)) {
    response.status(401).json({ error: "unauthorized" });
    return;
  }
  const name = request.params.name;
  if (name !== "scrape" && name !== "cleanup") {
    response.status(404).json({ error: "unknown job" });
    return;
  }
  if (name === "scrape" ? isScrapeRunning : isCleanupRunning) {
    response.status(409).json({ error: "already_running" });
    return;
  }
  const job = name === "scrape" ? runScrapeJob("manual") : runCleanupJob("manual");
  void job.catch(() => {
    // Logged by the job and kept in lastJobRuns.
  });
  response.status(202).json({ started: true });
});

app.post("/admin/scrape", async (_request: Request, response: Response) => {
  try {
    await runScrapeJob("manual");
    response.json({ status: "ok" });
  } catch (error) {
    log.error("Manual scrape failed", error);
    response.status(500).json({
      status: "error",
      message: formatError(error),
    });
  }
});

app.post("/admin/cleanup", async (_request: Request, response: Response) => {
  try {
    const result = await runCleanupJob("manual");
    response.json({ status: "ok", result });
  } catch (error) {
    log.error("Manual cleanup failed", error);
    response.status(500).json({
      status: "error",
      message: formatError(error),
    });
  }
});

app.listen(config.port, () => {
  log.info(
    `Listening on :${config.port} (${config.environment}, log=${config.logLevel})`
  );
});

log.info(`Server started — WhatsApp initializing, database=${isDatabaseConfigured() ? "configured" : "NOT configured"}`);

void refreshAlertsSwitch().then(initSenders);

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  log.info(`Shutting down (${signal})`);
  sendShutdownNotificationSync(signal);
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason) => {
  log.error("Unhandled promise rejection", reason);
});

process.on("uncaughtException", (error) => {
  log.error("Uncaught exception", error);
});

if (!cron.validate(config.scrapeCronExpression)) {
  throw new Error(`Invalid SCRAPE_CRON: ${config.scrapeCronExpression}`);
}
if (!cron.validate(config.cleanupCronExpression)) {
  throw new Error(`Invalid CLEANUP_CRON: ${config.cleanupCronExpression}`);
}

cron.schedule(config.scrapeCronExpression, () => {
  void runScrapeJob("cron").catch((error) => {
    log.error("Scrape cron failed", error);
  });
});

for (const sweep of config.sweeps) {
  if (!cron.validate(sweep.cron)) throw new Error(`Invalid cron for the ${sweep.name}: ${sweep.cron}`);
  cron.schedule(sweep.cron, () => {
    void runScrapeJob("cron", { name: sweep.name, pages: sweep.pages }).catch((error) => {
      log.error(`The ${sweep.name} failed`, error);
    });
  });
}

cron.schedule(config.cleanupCronExpression, () => {
  void runCleanupJob("cron").catch((error) => {
    log.error("Cleanup cron failed", error);
  });
});

log.info(
  `Cron scheduled: scrape=${config.scrapeCronExpression}, ` +
    config.sweeps.map((s) => `${s.name}=${s.cron} (${s.pages} pages), `).join("") +
    `cleanup=${config.cleanupCronExpression}`
);
