import { createRequire } from "node:module";

// whatsapp-web.js is CommonJS; use createRequire for clean interop in NodeNext ESM.
const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client, LocalAuth } = require("whatsapp-web.js") as typeof import("whatsapp-web.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const qrcode = require("qrcode-terminal") as typeof import("qrcode-terminal");

// ── Singleton state ───────────────────────────────────────────────────────────

let client: InstanceType<typeof Client> | null = null;
let ready = false;
let initPromise: Promise<void> | null = null;

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Initialises the WhatsApp client exactly once.
 * On first run a QR code is printed to the terminal — scan it with the
 * WhatsApp mobile app to authenticate. The session is then persisted to
 * `.wwebjs_auth/` so subsequent restarts skip the QR step.
 *
 * Call this once at server startup (e.g. in `src/index.ts`) before any
 * messages are sent.
 */
export function initWhatsApp(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = new Promise((resolve, reject) => {
    client = new Client({
      authStrategy: new LocalAuth(),
      puppeteer: {
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--no-zygote",
          "--single-process",
          "--disable-extensions",
          "--disable-software-rasterizer",
        ],
      },
    });

    client.on("qr", (qr: string) => {
      console.log("[whatsapp] Scan the QR code below with your WhatsApp app:");
      qrcode.generate(qr, { small: true });
    });

    client.on("authenticated", () => {
      console.log("[whatsapp] Authenticated — session saved");
    });

    client.on("loading_screen", (percent: number, message: string) => {
      console.log(`[whatsapp] Loading: ${percent}% — ${message}`);
    });

    const readyTimeout = setTimeout(() => {
      if (!ready) {
        console.error(
          "[whatsapp] ready event not received after 10 min — Chromium may be OOM-killed or hung"
        );
      }
    }, 10 * 60 * 1000);

    client.on("ready", () => {
      clearTimeout(readyTimeout);
      console.log("[whatsapp] Client ready — messages can now be sent");
      ready = true;
      resolve();
    });

    client.on("auth_failure", (msg: string) => {
      console.error("[whatsapp] Authentication failed:", msg);
      ready = false;
      reject(new Error(`WhatsApp auth failure: ${msg}`));
    });

    client.on("disconnected", (reason: string) => {
      console.warn("[whatsapp] Disconnected:", reason);
      ready = false;
      initPromise = null;
    });

    void client.initialize().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[whatsapp] Initialize failed:", msg);
      ready = false;
      initPromise = null;
      client = null;
      reject(err instanceof Error ? err : new Error(msg));
    });
  });

  return initPromise;
}

/** True once the client has completed authentication and is ready to send. */
export function isWhatsAppReady(): boolean {
  return ready;
}

/** True while init is in progress (Puppeteer Chromium is open). */
export function isWhatsAppInitializing(): boolean {
  return initPromise !== null && !ready;
}

/**
 * Sends a WhatsApp message to a phone number.
 *
 * @param phone - Phone number with country code, digits only (e.g. `"919876543210"`).
 * @param text  - Message body (plain text or WhatsApp markdown).
 *
 * Silently warns and skips when the client is not yet ready or the phone
 * number is empty, so a missing WhatsApp session never crashes the sync.
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string
): Promise<void> {
  const digits = phone.replace(/\D/g, "");
  if (!digits) {
    console.warn("[whatsapp] sendMessage: empty phone — skipping");
    return;
  }
  if (!client || !ready) {
    console.warn(
      `[whatsapp] sendMessage: client not ready — skipping message to ${digits}`
    );
    return;
  }
  const chatId = `${digits}@c.us`;
  try {
    await client.sendMessage(chatId, text);
    console.log(`[whatsapp] Sent message to ${digits}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[whatsapp] Failed to send to ${digits}: ${msg}`);
  }
}
