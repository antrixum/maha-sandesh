import "dotenv/config";
import express, { type Request, type Response } from "express";
import { spawnSync } from "node:child_process";
import cron from "node-cron";
import { loadConfig } from "./config/index.js";
import { createLogger, formatError } from "./lib/logger.js";
import { deleteExpiredResolutions, isSupabaseConfigured } from "./repositories/resolutionRepository.js";
import { scrapeAndSyncResolutions } from "./services/resolutionScraper.js";
import {
  initWhatsApp,
  isWhatsAppInitializing,
  isWhatsAppReady,
  shutdownWhatsApp,
  waitForWhatsAppInit,
} from "./services/whatsappClient.js";

const config = loadConfig();
const log = createLogger("server");

const app = express();
app.use(express.json());

let isScrapeRunning = false;
let isCleanupRunning = false;

async function sendDiscordHeartbeat(newCount: number): Promise<void> {
  const webhookUrl = process.env.DISCORD_HEARTBEAT_WEBHOOK_URL;
  if (!webhookUrl) return;

  const dbStatus = isSupabaseConfigured() 
    ? `✅ Synced to Supabase and WhatsApp notifications processed! (${newCount} new GRs found)` 
    : `⚠️ **Supabase is NOT configured!** Data was only saved locally to \`government-resolutions.json\`. No WhatsApp notifications were sent. (${newCount} new GRs found locally)`;

  const payload = {
    content: `✅ **Scraping completed successfully!** (Time: <t:${Math.floor(Date.now() / 1000)}:R>)\n${dbStatus}`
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
    process.env.DISCORD_QR_WEBHOOK_URL,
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

async function runScrapeJob(source: "cron" | "manual"): Promise<void> {
  if (isScrapeRunning) {
    log.warn(`Scrape already in progress — skipping (${source})`);
    return;
  }

  if (isWhatsAppInitializing()) {
    log.info("WhatsApp still initializing — waiting up to 30s before scrape");
    const waited = await waitForWhatsAppInit(30_000);
    if (!waited && isWhatsAppInitializing()) {
      log.warn(
        `WhatsApp still initializing after wait — scraping anyway (${source})`
      );
    }
  }

  isScrapeRunning = true;
  log.info(`Starting government resolution scrape (${source})`);
  try {
    const newCount = await scrapeAndSyncResolutions();
    log.info(`Scrape and sync complete (${source}): ${newCount} new GR(s)`);
    void sendDiscordHeartbeat(newCount);
  } catch (error) {
    log.error(`Scrape failed (${source})`, error);
    throw error;
  } finally {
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
    return result;
  } catch (error) {
    log.error(`Cleanup failed (${source})`, error);
    throw error;
  } finally {
    isCleanupRunning = false;
  }
}

app.get("/", (_request: Request, response: Response) => {
  response.json({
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
  response.json({
    status: "ok",
    environment: config.environment,
    whatsapp: isWhatsAppReady() ? "ready" : "initialising",
    isScrapeRunning,
    isCleanupRunning,
    tables: config.supabase
      ? {
          resolutions: config.supabase.resolutionsTable,
          users: config.supabase.usersTable,
        }
      : null,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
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

log.info(`Server started — WhatsApp initializing, Supabase=${isSupabaseConfigured() ? "configured" : "NOT configured"}`);

async function sendStartupNotification(): Promise<void> {
  const webhooks = [
    process.env.DISCORD_QR_WEBHOOK_URL,
  ].filter(Boolean) as string[];

  if (!webhooks.length) return;

  const payload = JSON.stringify({
    embeds: [{
      title: "🟢 Server Online",
      description: `The government resolution server has started successfully and WhatsApp is connected.`,
      color: 0x00FF00,
      timestamp: new Date().toISOString()
    }]
  });

  await Promise.all(webhooks.map(url =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload
    }).catch(() => {})
  ));
}

initWhatsApp().then(() => {
  void sendStartupNotification();
}).catch((error) => {
  log.error("Failed to initialise WhatsApp", error);
});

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

cron.schedule(config.cleanupCronExpression, () => {
  void runCleanupJob("cron").catch((error) => {
    log.error("Cleanup cron failed", error);
  });
});

log.info(
  `Cron scheduled: scrape=${config.scrapeCronExpression}, cleanup=${config.cleanupCronExpression}`
);
