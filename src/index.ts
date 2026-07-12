import "dotenv/config";
import express, { type Request, type Response } from "express";
import cron from "node-cron";
import { loadConfig } from "./config/index.js";
import { createLogger } from "./lib/logger.js";
import { deleteExpiredResolutions } from "./repositories/resolutionRepository.js";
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

async function runScrapeJob(source: "cron" | "manual"): Promise<void> {
  if (isScrapeRunning) {
    log.warn(`Scrape already in progress — skipping (${source})`);
    return;
  }

  // Wait briefly for WhatsApp instead of skipping forever when `ready` is slow.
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
  log.job(`scrape started (${source})`);
  log.info(`Starting government resolution scrape (${source})`);
  try {
    await scrapeAndSyncResolutions();
    log.job(`scrape finished (${source})`);
    log.info(`Scrape and sync complete (${source})`);
  } catch (error) {
    log.job(
      `scrape failed (${source}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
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

/** Manual scrape trigger (runs in background — returns immediately). */
app.post("/admin/scrape", (_request: Request, response: Response) => {
  if (isScrapeRunning) {
    response.status(409).json({ status: "busy", message: "Scrape already running" });
    return;
  }

  response.status(202).json({ status: "started", message: "Scrape running in background" });

  void runScrapeJob("manual").catch((error) => {
    log.error("Manual scrape failed", error);
  });
});

/** Manual retention cleanup trigger. */
app.post("/admin/cleanup", async (_request: Request, response: Response) => {
  try {
    const result = await runCleanupJob("manual");
    response.json({ status: "ok", result });
  } catch (error) {
    log.error("Manual cleanup failed", error);
    response.status(500).json({
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

app.listen(config.port, () => {
  log.info(
    `Listening on :${config.port} (${config.environment}, log=${config.logLevel})`
  );
});

initWhatsApp().catch((error) => {
  log.error("Failed to initialise WhatsApp", error);
});

async function shutdown(signal: string): Promise<void> {
  log.info(`Shutting down (${signal})`);
  await shutdownWhatsApp();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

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
