import "dotenv/config";
import express, { type Request, type Response } from "express";
import cron from "node-cron";
import { run as scrapeAndSync } from "./websiteScraper.js";
import {
  initWhatsApp,
  isWhatsAppInitializing,
  isWhatsAppReady,
  shutdownWhatsApp,
} from "./whatsapp.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

app.get("/", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "gov-server" });
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    whatsapp: isWhatsAppReady() ? "ready" : "initialising",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

app.listen(PORT, () => {
  console.log(`[server] Listening on http://localhost:${PORT}`);
});

// Initialise the WhatsApp client immediately on startup.
// Session is reused from .wwebjs_auth/ — no QR scan needed after first link.
initWhatsApp().catch((err) => {
  console.error("[whatsapp] Failed to initialise:", err);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[server] ${signal} received — shutting down`);
  await shutdownWhatsApp();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// Scrape Maharashtra Government Resolutions and sync to Supabase every hour.
cron.schedule("*/10 * * * *", async () => {
  // On low-RAM VMs, Playwright + Puppeteer Chromium together trigger OOM kills.
  if (isWhatsAppInitializing()) {
    console.log(
      "[cron] WhatsApp still initializing — skipping scrape this cycle to avoid OOM"
    );
    return;
  }

  console.log("[cron] Starting government resolution scrape …");
  try {
    await scrapeAndSync();
    console.log("[cron] Scrape and sync complete.");
  } catch (err) {
    console.error("[cron] Scrape failed:", err);
  }
});
