import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium as playwrightChromium } from "playwright";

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
let shuttingDown = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const MAX_INIT_ATTEMPTS = 3;
const INIT_RETRY_DELAY_MS = 30_000;
const READY_TIMEOUT_MS = 10 * 60 * 1000;
const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR?.trim() || ".wwebjs_auth";
const PAIR_PHONE = process.env.WHATSAPP_PAIR_PHONE?.replace(/\D/g, "") || "";

const SYSTEM_CHROMIUM_PATHS = [
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome-stable",
  "/snap/bin/chromium",
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (shuttingDown) {
      reject(new Error("Shutdown requested"));
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (shuttingDown) reject(new Error("Shutdown requested"));
      else resolve();
    }, ms);
  });
}

function getPlaywrightChromiumPath(): string | undefined {
  try {
    const path = playwrightChromium.executablePath();
    return path && existsSync(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

function resolveChromiumPath(): string | undefined {
  const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH?.trim();
  if (fromEnv) {
    if (existsSync(fromEnv)) return fromEnv;
    console.warn(
      `[whatsapp] PUPPETEER_EXECUTABLE_PATH not found: ${fromEnv} — ignoring`
    );
    delete process.env.PUPPETEER_EXECUTABLE_PATH;
  }

  for (const path of SYSTEM_CHROMIUM_PATHS) {
    if (existsSync(path)) return path;
  }

  const playwrightPath = getPlaywrightChromiumPath();
  if (playwrightPath) return playwrightPath;

  return undefined;
}

function buildPuppeteerOptions(): {
  headless: boolean;
  executablePath?: string;
  args: string[];
} {
  const executablePath = resolveChromiumPath();
  const opts = {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-software-rasterizer",
      "--disable-background-networking",
      "--disable-default-apps",
      "--disable-sync",
      "--mute-audio",
    ],
    ...(executablePath ? { executablePath } : {}),
  };
  if (executablePath) {
    console.log(`[whatsapp] Using Chromium at ${executablePath}`);
  } else {
    console.warn(
      "[whatsapp] No Chromium found — install one of:\n" +
        "  npx playwright install chromium   (recommended; already used by scraper)\n" +
        "  sudo snap install chromium          (Ubuntu 22.04)\n" +
        "  npx puppeteer browsers install chrome"
    );
  }
  return opts;
}

async function destroyClient(): Promise<void> {
  if (!client) return;
  try {
    await client.destroy();
  } catch {
    // Browser may already be dead after Target closed.
  }
  client = null;
  ready = false;
}

function buildClientOptions(): ConstructorParameters<typeof Client>[0] {
  const opts: ConstructorParameters<typeof Client>[0] = {
    authStrategy: new LocalAuth({ dataPath: SESSION_DIR }),
    puppeteer: buildPuppeteerOptions(),
  };

  if (PAIR_PHONE) {
    opts.pairWithPhoneNumber = {
      phoneNumber: PAIR_PHONE,
      showNotification: true,
      intervalMs: 180_000,
    };
    console.log(
      `[whatsapp] Pairing-code mode — phone ${PAIR_PHONE} (no QR)`
    );
  }

  return opts;
}

function connectClient(): Promise<void> {
  return new Promise((resolve, reject) => {
    client = new Client(buildClientOptions());

    client.on("code", (code: string) => {
      console.log("[whatsapp] ────────────────────────────────────────");
      console.log(`[whatsapp] Pairing code: ${code}`);
      console.log("[whatsapp] On your phone:");
      console.log("[whatsapp]   Settings → Linked devices → Link a device");
      console.log(
        "[whatsapp]   → Link with phone number instead → enter code above"
      );
      console.log("[whatsapp] ────────────────────────────────────────");
    });

    client.on("qr", (qr: string) => {
      if (PAIR_PHONE) {
        console.warn(
          "[whatsapp] QR fallback shown — pairing code should be used; check WHATSAPP_PAIR_PHONE"
        );
      }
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
    }, READY_TIMEOUT_MS);

    client.on("ready", () => {
      clearTimeout(readyTimeout);
      console.log("[whatsapp] Client ready — messages can now be sent");
      ready = true;
      resolve();
    });

    client.on("auth_failure", (msg: string) => {
      clearTimeout(readyTimeout);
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
      clearTimeout(readyTimeout);
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[whatsapp] Initialize failed:", msg);
      ready = false;
      reject(err instanceof Error ? err : new Error(msg));
    });
  });
}

async function initWithRetries(): Promise<void> {
  for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt++) {
    if (shuttingDown) return;

    try {
      console.log(`[whatsapp] Starting init (attempt ${attempt}/${MAX_INIT_ATTEMPTS}) …`);
      await connectClient();
      return;
    } catch (err) {
      if (shuttingDown) return;

      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[whatsapp] Init attempt ${attempt}/${MAX_INIT_ATTEMPTS} failed: ${msg}`);
      await destroyClient();

      if (attempt === MAX_INIT_ATTEMPTS) {
        initPromise = null;
        throw err instanceof Error ? err : new Error(msg);
      }

      console.log(`[whatsapp] Retrying in ${INIT_RETRY_DELAY_MS / 1000}s …`);
      try {
        await sleep(INIT_RETRY_DELAY_MS);
      } catch {
        return;
      }
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Initialises the WhatsApp client exactly once.
 * On first run a QR code is printed to the terminal — scan it with the
 * WhatsApp mobile app to authenticate. The session is then persisted to
 * `.wwebjs_auth/` so subsequent restarts skip the QR step.
 */
export function initWhatsApp(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = initWithRetries();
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

/** Tear down Chromium so systemd stop/restart does not hang on retry timers. */
export async function shutdownWhatsApp(): Promise<void> {
  shuttingDown = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  await destroyClient();
  initPromise = null;
}

/**
 * Sends a WhatsApp message to a phone number.
 *
 * @param phone - Phone number with country code, digits only (e.g. `"919876543210"`).
 * @param text  - Message body (plain text or WhatsApp markdown).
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
