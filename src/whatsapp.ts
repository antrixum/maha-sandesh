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
let destroying = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const MAX_INIT_ATTEMPTS = 3;
const INIT_RETRY_DELAY_MS = 30_000;
const READY_TIMEOUT_MS = 10 * 60 * 1000;
const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR?.trim() || ".wwebjs_auth";
const PROTOCOL_TIMEOUT_MS =
  Number(process.env.WHATSAPP_PROTOCOL_TIMEOUT_MS || 600_000) || 600_000;
const SEND_DELAY_MS =
  Number(process.env.WHATSAPP_SEND_DELAY_MS || 1_000) || 1_000;

let lastSendAt = 0;
let reconnecting = false;
let loggedOut = false;

const POST_SCRAPE_READY_DELAY_MS =
  Number(process.env.WHATSAPP_POST_SCRAPE_DELAY_MS || 3_000) || 3_000;
/** If `ready` never fires after loading hits 100%, ping the page and proceed. */
const READY_FALLBACK_MS =
  Number(process.env.WHATSAPP_READY_FALLBACK_MS || 90_000) || 90_000;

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
  protocolTimeout: number;
  args: string[];
} {
  const executablePath = resolveChromiumPath();
  const opts = {
    headless: true,
    protocolTimeout: PROTOCOL_TIMEOUT_MS,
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

function formatWhatsAppError(err: unknown): string {
  if (err instanceof Error) {
    const parts = [err.name, err.message, err.stack].filter(Boolean);
    return parts.join("\n");
  }
  return String(err);
}

function isSessionBrokenError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    const s = String(err);
    return s === "t" || s.includes("Evaluation failed");
  }
  const msg = err.message;
  const stack = err.stack ?? "";
  const combined = `${err.name} ${msg} ${stack}`;
  return (
    msg === "t" ||
    err.name === "t" ||
    combined.includes("Evaluation failed") ||
    combined.includes("detached Frame") ||
    combined.includes("Target closed") ||
    combined.includes("Session closed") ||
    combined.includes("Protocol error") ||
    combined.includes("Execution context was destroyed")
  );
}

/** True when Puppeteer still has a live WhatsApp Web page. */
function verifyWhatsAppSession(): boolean {
  if (!client || !ready || loggedOut) return false;
  const page = client.pupPage;
  return Boolean(page && !page.isClosed());
}

/** Lightweight CDP ping — does not require `ready` (used during init fallback). */
async function pingWhatsAppPage(): Promise<boolean> {
  if (!client?.pupPage || client.pupPage.isClosed()) return false;
  try {
    await client.pupPage.evaluate(() => true);
    return true;
  } catch {
    return false;
  }
}

/** True when Puppeteer still has a live WhatsApp Web page and client is ready. */
async function pingWhatsAppSession(): Promise<boolean> {
  if (!verifyWhatsAppSession()) return false;
  return pingWhatsAppPage();
}

async function reconnectWhatsApp(): Promise<boolean> {
  if (shuttingDown || loggedOut || reconnecting) return false;

  reconnecting = true;
  console.warn("[whatsapp] Browser session lost — reconnecting …");
  ready = false;
  initPromise = null;

  try {
    await sleep(2_000);
    await destroyClient();
    await initWithRetries();
    return ready;
  } catch (err) {
    console.error(
      "[whatsapp] Reconnect failed:\n",
      formatWhatsAppError(err)
    );
    return false;
  } finally {
    reconnecting = false;
  }
}

async function waitBetweenSends(): Promise<void> {
  const elapsed = Date.now() - lastSendAt;
  const wait = SEND_DELAY_MS - elapsed;
  if (wait > 0) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  lastSendAt = Date.now();
}

async function resolveChatId(digits: string): Promise<string | null> {
  if (!client) return `${digits}@c.us`;

  const numberId = await client.getNumberId(digits);
  if (numberId?._serialized) return numberId._serialized;

  console.warn(`[whatsapp] ${digits} is not registered on WhatsApp — skipping`);
  return null;
}

async function destroyClient(): Promise<void> {
  if (!client) return;
  destroying = true;
  try {
    await client.destroy();
  } catch {
    // Browser may already be dead after Target closed.
  }
  client = null;
  ready = false;
  destroying = false;
}

function connectClient(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const finishReady = (source: string, readyTimeout: ReturnType<typeof setTimeout>) => {
      if (settled || ready) return;
      settled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      clearTimeout(readyTimeout);
      ready = true;
      console.log(`[whatsapp] Client ready (${source}) — messages can now be sent`);
      resolve();
    };

    const tryReadyFallback = async (
      source: string,
      readyTimeout: ReturnType<typeof setTimeout>
    ) => {
      if (settled || ready) return;
      if (await pingWhatsAppPage()) {
        finishReady(source, readyTimeout);
      } else {
        console.warn(
          `[whatsapp] ${source}: page ping failed — still waiting for ready event …`
        );
      }
    };

    client = new Client({
      authStrategy: new LocalAuth({ dataPath: SESSION_DIR }),
      puppeteer: buildPuppeteerOptions(),
    });

    client.on("qr", (qr: string) => {
      console.log("[whatsapp] Scan the QR code below with your WhatsApp app:");
      qrcode.generate(qr, { small: true });
    });

    client.on("authenticated", () => {
      console.log("[whatsapp] Authenticated — session saved");
    });

    const readyTimeout = setTimeout(() => {
      if (!ready && !settled) {
        console.warn(
          "[whatsapp] ready event not received after 10 min — trying page ping fallback …"
        );
        void tryReadyFallback("10 min timeout fallback", readyTimeout);
      }
    }, READY_TIMEOUT_MS);

    client.on("loading_screen", (percent: number, message: string) => {
      console.log(`[whatsapp] Loading: ${percent}% — ${message}`);
      if (percent === 100 && !settled && !ready) {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => {
          void tryReadyFallback("post-loading fallback", readyTimeout);
        }, READY_FALLBACK_MS);
      }
    });

    client.on("ready", () => {
      finishReady("ready event", readyTimeout);
    });

    client.on("auth_failure", (msg: string) => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      clearTimeout(readyTimeout);
      if (settled) return;
      settled = true;
      console.error("[whatsapp] Authentication failed:", msg);
      ready = false;
      reject(new Error(`WhatsApp auth failure: ${msg}`));
    });

    client.on("disconnected", (reason: string) => {
      console.warn("[whatsapp] Disconnected:", reason);
      ready = false;
      initPromise = null;

      if (reason === "LOGOUT") {
        loggedOut = true;
        console.error(
          "[whatsapp] Session logged out — stop the service, run `rm -rf .wwebjs_auth`, restart, and scan QR"
        );
        return;
      }

      if (!shuttingDown && !destroying && !reconnecting) {
        void reconnectWhatsApp().catch((err) => {
          console.error(
            "[whatsapp] Background reconnect failed:\n",
            formatWhatsAppError(err)
          );
        });
      }
    });

    void client.initialize().catch((err: unknown) => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      clearTimeout(readyTimeout);
      if (settled) return;
      settled = true;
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

/** True once the client has completed authentication and can send. */
export function isWhatsAppReady(): boolean {
  return verifyWhatsAppSession();
}

/** Pause after Playwright scrape before waking WhatsApp for sends. */
export async function waitAfterScrapeBeforeWhatsApp(): Promise<void> {
  if (POST_SCRAPE_READY_DELAY_MS <= 0) return;
  console.log(
    `[whatsapp] Waiting ${POST_SCRAPE_READY_DELAY_MS / 1000}s after scrape before notifications …`
  );
  await new Promise((resolve) => setTimeout(resolve, POST_SCRAPE_READY_DELAY_MS));
}

/**
 * Ensures WhatsApp is connected before sending notifications.
 * Reconnects if the client thinks it is ready but the browser frame is dead.
 */
export async function ensureWhatsAppReady(): Promise<void> {
  if (shuttingDown) return;

  if (loggedOut) {
    throw new Error("WhatsApp session logged out — re-scan QR required");
  }

  if (isWhatsAppInitializing()) {
    await initPromise!;
  } else if (!initPromise) {
    await initWhatsApp();
  }

  if (await pingWhatsAppSession()) return;

  console.warn("[whatsapp] Session not alive — reconnecting …");
  const ok = await reconnectWhatsApp();
  if (!ok) {
    throw new Error("WhatsApp not ready after reconnect");
  }

  if (!(await pingWhatsAppSession())) {
    throw new Error("WhatsApp ping failed after reconnect");
  }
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

  if (loggedOut) {
    console.warn(
      `[whatsapp] sendMessage: session logged out — skipping message to ${digits}`
    );
    return;
  }

  const deliver = async (): Promise<void> => {
    if (!client || !ready) {
      throw new Error("WhatsApp client not ready");
    }
    await waitBetweenSends();
    const chatId = await resolveChatId(digits);
    if (!chatId) return;
    await client.sendMessage(chatId, text, { sendSeen: false });
    console.log(`[whatsapp] Sent message to ${digits} (${chatId})`);
  };

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (!(await pingWhatsAppSession())) {
        if (!(await reconnectWhatsApp())) {
          console.warn(
            `[whatsapp] sendMessage: client not ready — skipping message to ${digits}`
          );
          return;
        }
      }
      await deliver();
      return;
    } catch (err) {
      if (attempt === 2 || !isSessionBrokenError(err)) {
        console.error(
          `[whatsapp] Failed to send to ${digits}:\n${formatWhatsAppError(err)}`
        );
        return;
      }
      console.warn(
        `[whatsapp] Send evaluate error for ${digits} — reconnecting (attempt ${attempt}/2) …`
      );
      if (!(await reconnectWhatsApp())) return;
    }
  }
}
