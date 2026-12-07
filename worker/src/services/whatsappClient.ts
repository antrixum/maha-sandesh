import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { chromium as playwrightChromium } from "playwright";
import QRCode from "qrcode";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";

const require = createRequire(import.meta.url);
const { Client, LocalAuth } = require("whatsapp-web.js") as typeof import("whatsapp-web.js");
const qrcodeTerminal = require("qrcode-terminal") as typeof import("qrcode-terminal");

const log = createLogger("whatsapp");

let client: InstanceType<typeof Client> | null = null;
let ready = false;
let initPromise: Promise<void> | null = null;
let shuttingDown = false;
let destroying = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const MAX_INIT_ATTEMPTS = 3;
const INIT_RETRY_DELAY_MS = 30_000;
const READY_TIMEOUT_MS = 10 * 60 * 1000;

const AUTHENTICATED_READY_FALLBACK_MS = 10_000;

let lastSendAt = 0;
let reconnecting = false;
let loggedOut = false;
// Set when every init attempt failed; cleared once the client is ready again.
let initFailed = false;
// Latest login QR (for the admin console); cleared once the phone links.
let currentQr: { value: string; issuedAt: number } | null = null;

function printQrToConsole(qr: string): void {
  // Written straight to stdout (not through the logger) so the QR shows up in
  // `docker logs` whatever LOG_LEVEL is; production defaults to error-only.
  console.log("");
  console.log("=".repeat(64));
  console.log(" WhatsApp login required: scan this QR with WhatsApp > Linked devices");
  console.log(" (it is replaced by a new code about every 20 seconds)");
  console.log("=".repeat(64));
  qrcodeTerminal.generate(qr, { small: true });
}

function getWhatsAppConfig() {
  return loadConfig().whatsapp;
}

async function handleLogout(): Promise<void> {
  loggedOut = true;
  
  console.log("WhatsApp logged out: wiping the session; a new QR code will be printed here shortly.");

  // Destroy the client so Chromium releases file handles (prevents Windows EBUSY)
  await destroyClient();
  
  // Wait a generous amount of time for Windows to release file locks
  await new Promise(resolve => setTimeout(resolve, 5000));
  
  // Empty the auth folder. Delete its contents rather than the folder itself:
  // in Docker the folder is a volume mount point, which can't be removed (EBUSY).
  const { sessionDirectory } = getWhatsAppConfig();
  for (let i = 0; i < 5; i++) {
    try {
      if (existsSync(sessionDirectory)) {
        for (const entry of await readdir(sessionDirectory)) {
          await rm(join(sessionDirectory, entry), { recursive: true, force: true });
        }
        log.info(`Cleared session directory: ${sessionDirectory}`);
      }
      break;
    } catch (err) {
      log.warn(`Failed to delete session dir (attempt ${i + 1}/5) — retrying in 3s`);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }

  // Clear loggedOut flag and restart initialization to instantly get a new QR code
  loggedOut = false;
  log.info("Rebuilding WhatsApp session after logout...");
  initPromise = initWithRetries().catch((err) => {
    log.error("Failed to re-initialize after logout", err);
    initPromise = null;
  });
}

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
    log.warn(`PUPPETEER_EXECUTABLE_PATH not found — ignoring: ${fromEnv}`);
    delete process.env.PUPPETEER_EXECUTABLE_PATH;
  }

  for (const path of SYSTEM_CHROMIUM_PATHS) {
    if (existsSync(path)) return path;
  }

  return getPlaywrightChromiumPath();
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
    protocolTimeout: getWhatsAppConfig().protocolTimeoutMs,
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
      "--no-zygote",
      "--js-flags=--max-old-space-size=512",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
    ],
    ...(executablePath ? { executablePath } : {}),
  };
  if (executablePath) {
    log.info(`Using Chromium at ${executablePath}`);
  } else {
    log.warn(
      "No Chromium found — install via `npx playwright install chromium` or system package"
    );
  }
  return opts;
}

function formatWhatsAppError(err: unknown): string {
  if (err instanceof Error) {
    return [err.name, err.message, err.stack].filter(Boolean).join("\n");
  }
  return String(err);
}

function isSessionBrokenError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    const s = String(err);
    return (
      s === "t" ||
      s.includes("Evaluation failed") ||
      s.includes("getChat") ||
      s.includes("WWebJS") ||
      s.includes("Cannot read properties of undefined")
    );
  }
  const combined = `${err.name} ${err.message} ${err.stack ?? ""}`;
  return (
    err.message === "t" ||
    err.name === "t" ||
    combined.includes("Evaluation failed") ||
    combined.includes("detached Frame") ||
    combined.includes("Target closed") ||
    combined.includes("Session closed") ||
    combined.includes("Protocol error") ||
    combined.includes("Execution context was destroyed") ||
    combined.includes("getChat") ||
    combined.includes("WWebJS") ||
    combined.includes("Cannot read properties of undefined")
  );
}

function verifyWhatsAppSession(): boolean {
  if (!client || !ready || loggedOut) {
    log.info(`verifySession: client=${!!client} ready=${ready} loggedOut=${loggedOut}`);
    return false;
  }
  const page = client.pupPage;
  const alive = Boolean(page && !page.isClosed());
  if (!alive) {
    log.warn(`verifySession: page missing or closed`);
  }
  return alive;
}

async function pingWhatsAppPage(): Promise<boolean> {
  if (!client?.pupPage || client.pupPage.isClosed()) return false;
  try {
    await client.pupPage.evaluate(() => true);
    return true;
  } catch {
    return false;
  }
}

let cachedLoadUtils: (() => void) | null = null;
function getLoadUtils(): (() => void) | null {
  if (!cachedLoadUtils) {
    try {
      const utils = require("whatsapp-web.js/src/util/Injected/Utils.js");
      cachedLoadUtils = utils.LoadUtils;
    } catch (err) {
      log.warn(`Could not load LoadUtils from whatsapp-web.js: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return cachedLoadUtils;
}

export async function injectWWebJS(): Promise<boolean> {
  if (!client?.pupPage || client.pupPage.isClosed()) return false;
  try {
    const fn = getLoadUtils();
    if (typeof fn === "function") {
      await client.pupPage.evaluate(fn);
      return true;
    }
  } catch (err) {
    log.warn(`Failed to inject WWebJS: ${err instanceof Error ? err.message : String(err)}`);
  }
  return false;
}

export async function isWhatsAppStoreReady(): Promise<boolean> {
  if (!client?.pupPage || client.pupPage.isClosed()) return false;
  try {
    const isReady = await client.pupPage.evaluate(() => {
      const w = window as any;
      return Boolean(
        w.WWebJS &&
        typeof w.WWebJS.getChat === "function" &&
        typeof w.WWebJS.sendMessage === "function"
      );
    });
    return Boolean(isReady);
  } catch {
    return false;
  }
}

async function pingWhatsAppSession(): Promise<boolean> {
  if (!verifyWhatsAppSession()) return false;
  return pingWhatsAppPage();
}

async function reconnectWhatsApp(): Promise<boolean> {
  if (shuttingDown || loggedOut || reconnecting) return false;

  reconnecting = true;
  log.warn("Browser session lost — reconnecting");
  ready = false;
  initPromise = null;

  try {
    await sleep(2_000);
    await destroyClient();
    await initWithRetries();
    return ready;
  } catch (err) {
    log.error("Reconnect failed", err);
    return false;
  } finally {
    reconnecting = false;
  }
}

async function waitBetweenSends(): Promise<void> {
  if (lastSendAt === 0) {
    return;
  }
  const baseDelay = getWhatsAppConfig().sendDelayMs;
  // Add a random jitter (500ms to 2000ms) to emulate human behavior and avoid automated spam detection
  const jitter = Math.floor(Math.random() * 1500) + 500;
  const targetDelay = baseDelay + jitter;

  const elapsed = Date.now() - lastSendAt;
  const wait = targetDelay - elapsed;
  if (wait > 0) {
    log.info(`Pacing WhatsApp send: waiting ${(wait / 1000).toFixed(1)}s`);
    await sleep(wait);
  }
}

async function resolveChatId(digits: string): Promise<string | null> {
  if (!client) return `${digits}@c.us`;

  const numberId = await client.getNumberId(digits);
  if (numberId?._serialized) return numberId._serialized;

  log.warn(`${digits} is not registered on WhatsApp — skipping`);
  return null;
}

async function destroyClient(): Promise<void> {
  currentQr = null;
  if (!client) return;
  destroying = true;
  try {
    const browserProcess = (client as any).pupBrowser?.process?.();
    const pid = browserProcess?.pid;

    // Remove listeners so dying client doesn't emit disconnected or unhandled errors
    try {
      client.removeAllListeners();
    } catch {
      // Ignore
    }

    await Promise.race([
      client.destroy().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);

    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Process already terminated
      }
    }
  } catch (err) {
    log.warn(`destroyClient error: ${err}`);
  } finally {
    client = null;
    ready = false;
    destroying = false;
  }
}

/**
 * Chromium leaves Singleton{Lock,Socket,Cookie} in the profile while running. When
 * the process dies without cleaning up (container recreated, OOM kill), the next
 * launch sees a lock held by "another computer" (the old container's hostname)
 * and refuses to start. Only one worker ever uses this profile, so locks present
 * before we launch are always stale.
 */
async function clearStaleChromiumLocks(sessionDirectory: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(sessionDirectory);
  } catch {
    return; // no session yet
  }
  // LocalAuth keeps the Chromium profile in <dataPath>/session[-<clientId>]
  const profiles = entries.filter((e) => e === "session" || e.startsWith("session-"));
  for (const profile of profiles) {
    for (const lock of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
      const lockPath = join(sessionDirectory, profile, lock);
      try {
        // rm with force: also removes dangling symlinks (these are symlinks)
        await rm(lockPath, { force: true });
      } catch (err) {
        log.warn(`Could not remove stale Chromium lock ${lockPath}: ${String(err)}`);
      }
    }
  }
}

function connectClient(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let hasAuthenticated = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const { sessionDirectory, readyFallbackMs } = getWhatsAppConfig();

    const finishReady = (
      source: string,
      readyTimeout: ReturnType<typeof setTimeout>
    ) => {
      if (settled || ready) return;
      settled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      clearTimeout(readyTimeout);
      ready = true;
      log.info(`Client ready (${source})`);
      resolve();
    };

    const tryReadyFallback = async (
      source: string,
      readyTimeout: ReturnType<typeof setTimeout>
    ) => {
      if (settled || ready) return;
      let readyNow = await isWhatsAppStoreReady();
      if (!readyNow) {
        await injectWWebJS();
        readyNow = await isWhatsAppStoreReady();
      }
      if (readyNow) {
        finishReady(source, readyTimeout);
      } else {
        log.warn(`Ready fallback ping: WWebJS not yet initialized (${source})`);
      }
    };

    client = new Client({
      authStrategy: new LocalAuth({ dataPath: sessionDirectory }),
      puppeteer: buildPuppeteerOptions(),
    });

    client.on("qr", (qr: string) => {
      currentQr = { value: qr, issuedAt: Date.now() };
      printQrToConsole(qr);
    });

    client.on("authenticated", () => {
      if (hasAuthenticated) return;
      hasAuthenticated = true;
      currentQr = null;
      log.info("Authenticated — session saved");
      console.log("WhatsApp authenticated: session saved");

      if (!settled && !ready) {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => {
          void tryReadyFallback("post-auth fallback", readyTimeout);
        }, AUTHENTICATED_READY_FALLBACK_MS);
      }
    });

    const readyTimeout = setTimeout(() => {
      if (!ready && !settled) {
        if (!hasAuthenticated) {
          log.info("Still waiting for QR code scan...");
          return;
        }
        log.warn("ready event not received after 10 min — trying page ping");
        void tryReadyFallback("10 min timeout fallback", readyTimeout);
      }
    }, READY_TIMEOUT_MS);

    client.on("loading_screen", (percent: number, message: string) => {
      log.info(`Loading: ${percent}% — ${message}`);
      if (percent === 100 && !settled && !ready && hasAuthenticated) {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => {
          void tryReadyFallback("post-loading fallback", readyTimeout);
        }, readyFallbackMs);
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
      log.error(`Authentication failed: ${msg}`);
      ready = false;
      reject(new Error(`WhatsApp auth failure: ${msg}`));
    });

    client.on("disconnected", (reason: string) => {
      log.warn(`Disconnected: reason=${reason} shuttingDown=${shuttingDown} destroying=${destroying} reconnecting=${reconnecting}`);
      ready = false;
      initPromise = null;

      if (reason === "LOGOUT") {
        log.error("Session logged out — attempting automatic recovery");
        void handleLogout().catch(err => log.error("Failed to recover from logout", err));
        return;
      }

      if (!shuttingDown && !destroying && !reconnecting) {
        void reconnectWhatsApp().catch((err) => {
          log.error("Background reconnect failed", err);
        });
      }
    });

    void client.initialize().catch((err: unknown) => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      clearTimeout(readyTimeout);
      if (settled) return;
      settled = true;
      const msg = err instanceof Error ? err.message : String(err);
      log.error(`Initialize failed: ${msg}`);
      ready = false;
      reject(err instanceof Error ? err : new Error(msg));
    });
  });
}

async function initWithRetries(): Promise<void> {
  for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt++) {
    if (shuttingDown) return;

    try {
      log.info(`Starting init (attempt ${attempt}/${MAX_INIT_ATTEMPTS})`);
      await clearStaleChromiumLocks(getWhatsAppConfig().sessionDirectory);
      await connectClient();
      initFailed = false;
      return;
    } catch (err) {
      if (shuttingDown) return;

      const msg = err instanceof Error ? err.message : String(err);
      log.error(`Init attempt ${attempt} failed: ${msg}`);
      await destroyClient();

      if (attempt === MAX_INIT_ATTEMPTS) {
        initPromise = null;
        initFailed = true;
        throw err instanceof Error ? err : new Error(msg);
      }

      log.info(`Retrying init in ${INIT_RETRY_DELAY_MS / 1000}s`);
      try {
        await sleep(INIT_RETRY_DELAY_MS);
      } catch {
        return;
      }
    }
  }
}

export function initWhatsApp(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = initWithRetries();
  return initPromise;
}

export function isWhatsAppReady(): boolean {
  return verifyWhatsAppSession();
}

/** "failed" means every init attempt failed and nothing is retrying. */
// whatsapp-web.js replaces the QR about every 20 s; anything older is stale.
const QR_MAX_AGE_MS = 60_000;

export type WhatsAppStatus = {
  state: "ready" | "awaiting_scan" | "initialising" | "failed" | "logged_out";
  linkedNumber: string | null;
  qrSvg: string | null;
  qrIssuedAt: string | null;
};

// For the admin console (via the API): link state, and the login QR as SVG
// while a scan is needed.
export async function getWhatsAppStatus(): Promise<WhatsAppStatus> {
  const base = { linkedNumber: null, qrSvg: null, qrIssuedAt: null };
  if (isWhatsAppReady()) {
    const wid = (client?.info as { wid?: { user?: string } } | undefined)?.wid;
    return { ...base, state: "ready", linkedNumber: wid?.user ?? null };
  }
  if (loggedOut) return { ...base, state: "logged_out" };
  const qr = currentQr;
  if (qr && Date.now() - qr.issuedAt < QR_MAX_AGE_MS) {
    const qrSvg = await QRCode.toString(qr.value, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
    return { ...base, state: "awaiting_scan", qrSvg, qrIssuedAt: new Date(qr.issuedAt).toISOString() };
  }
  return { ...base, state: getWhatsAppState() };
}

export function getWhatsAppState(): "ready" | "initialising" | "failed" {
  if (isWhatsAppReady()) return "ready";
  return initFailed && !initPromise ? "failed" : "initialising";
}

export async function waitAfterScrapeBeforeWhatsApp(): Promise<void> {
  const delay = getWhatsAppConfig().postScrapeDelayMs;
  if (delay <= 0) return;
  log.info(`Waiting ${delay / 1000}s after scrape before notifications`);
  await new Promise((resolve) => setTimeout(resolve, delay));
}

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

  log.warn("Session not alive — reconnecting");
  const ok = await reconnectWhatsApp();
  if (!ok) throw new Error("WhatsApp not ready after reconnect");
  if (!(await pingWhatsAppSession())) {
    throw new Error("WhatsApp ping failed after reconnect");
  }
}

export function isWhatsAppInitializing(): boolean {
  return initPromise !== null && !ready;
}

export async function waitForWhatsAppInit(
  timeoutMs: number
): Promise<boolean> {
  if (ready) return true;
  if (!initPromise) return false;

  await Promise.race([
    initPromise.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  return ready;
}

export async function shutdownWhatsApp(): Promise<void> {
  shuttingDown = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  await destroyClient();
  initPromise = null;
}

export async function sendWhatsAppMessage(
  phone: string,
  text: string
): Promise<boolean> {
  const digits = phone.replace(/\D/g, "");
  if (!digits) {
    log.warn("sendMessage: empty phone — skipping");
    return false;
  }

  if (loggedOut) {
    log.warn(`sendMessage: session logged out — skipping ${digits}`);
    return false;
  }

  const deliver = async (): Promise<void> => {
    if (!client || !ready) {
      log.warn(`deliver: client=${!!client} ready=${ready} — throwing`);
      throw new Error("WhatsApp client not ready");
    }
    await waitBetweenSends();

    // Verify WWebJS is injected and ready in page context
    if (client.pupPage && !client.pupPage.isClosed()) {
      let isReady = await isWhatsAppStoreReady();
      if (!isReady) {
        log.info(`WWebJS not yet detected before sending to ${digits} — attempting injection...`);
        await injectWWebJS();
        isReady = await isWhatsAppStoreReady();
      }

      if (!isReady) {
        const maxWaitMs = 15_000;
        const startTime = Date.now();
        while (!isReady && (Date.now() - startTime) < maxWaitMs) {
          log.info(`Waiting for WWebJS hydration before sending to ${digits}...`);
          await injectWWebJS();
          await sleep(1_500);
          isReady = await isWhatsAppStoreReady();
        }
      }

      if (!isReady) {
        log.warn(`WWebJS still reported unready after wait — attempting direct sendMessage to ${digits} as fallback`);
      }
    }

    const chatId = await resolveChatId(digits);
    if (!chatId) return;
    await client.sendMessage(chatId, text, { sendSeen: false });
    log.info(`Sent message to ${digits}`);
  };

  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const sessionAlive = await pingWhatsAppSession();
        if (!sessionAlive) {
          log.warn(`sendMessage: ping failed for ${digits} — attempting reconnect (attempt ${attempt})`);
          if (!(await reconnectWhatsApp())) {
            log.warn(`sendMessage: reconnect failed — skipping ${digits}`);
            return false;
          }
        }
        await deliver();
        return true;
      } catch (err) {
        if (attempt === 2 || !isSessionBrokenError(err)) {
          log.error(`Failed to send to ${digits}: ${formatWhatsAppError(err)}`);
          return false;
        }
        log.warn(`Send error for ${digits} (${err instanceof Error ? err.message : String(err)}) — attempting recovery (attempt ${attempt}/2)`);
        if (client?.pupPage && !client.pupPage.isClosed()) {
          await injectWWebJS();
          await sleep(2_000);
        } else {
          if (!(await reconnectWhatsApp())) return false;
        }
      }
    }
    return false;
  } finally {
    lastSendAt = Date.now();
  }
}
