import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium as playwrightChromium } from "playwright";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";
import { validateIndianWhatsAppPhone } from "../lib/phoneUtils.js";

// whatsapp-web.js is CommonJS; use createRequire for clean interop in NodeNext ESM.
const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client, LocalAuth, MessageAck } = require("whatsapp-web.js") as typeof import("whatsapp-web.js") & {
  MessageAck: {
    ACK_ERROR: number;
    ACK_PENDING: number;
    ACK_SERVER: number;
    ACK_DEVICE: number;
    ACK_READ: number;
    ACK_PLAYED: number;
  };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const qrcode = require("qrcode-terminal") as typeof import("qrcode-terminal");

const log = createLogger("whatsapp");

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
/** After `authenticated`, if `ready` never fires, ping and proceed. */
const AUTHENTICATED_READY_FALLBACK_MS = 10_000;

let lastSendAt = 0;
let reconnecting = false;
let loggedOut = false;

/** Caches phone → WhatsApp chat id after successful lookup or send. */
const chatIdCache = new Map<string, string>();

function getWhatsAppConfig() {
  return loadConfig().whatsapp;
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
    return s === "t" || s.includes("Evaluation failed");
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
    combined.includes("Execution context was destroyed")
  );
}

function verifyWhatsAppSession(): boolean {
  if (!client || !ready || loggedOut) return false;
  const page = client.pupPage;
  return Boolean(page && !page.isClosed());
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
  const elapsed = Date.now() - lastSendAt;
  const wait = getWhatsAppConfig().sendDelayMs - elapsed;
  if (wait > 0) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  lastSendAt = Date.now();
}

function phoneChatId(digits: string): string {
  return `${digits}@c.us`;
}

/**
 * Syncs a contact with WhatsApp servers and opens a chat thread.
 * Without this, cold contacts accept sendMessage() but the phone never gets it
 * (or it lands only in Message Requests).
 */
async function syncContactChat(digits: string): Promise<string | null> {
  if (!client?.pupPage || client.pupPage.isClosed()) return null;

  try {
    return await client.pupPage.evaluate(async (phone: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const win = window as any;
      const widFactory = win.require("WAWebWidFactory");
      const chatWid = widFactory.createWid(`${phone}@c.us`);

      try {
        const syncUtils = win.require("WAWebContactSyncUtils");
        if (syncUtils?.constructUsyncDeltaQuery) {
          await syncUtils.constructUsyncDeltaQuery([chatWid]);
        }
      } catch {
        // Not available on every WhatsApp Web build.
      }

      try {
        const result = await win
          .require("WAWebFindChatAction")
          .findOrCreateLatestChat(chatWid);
        return result?.chat?.id?._serialized ?? null;
      } catch {
        return null;
      }
    }, digits);
  } catch (error) {
    log.warn(
      `Contact sync failed for ${digits}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}

/** Ordered chat-id candidates: synced thread, @c.us, then @lid lookup. */
async function resolveDeliveryTargets(digits: string): Promise<string[]> {
  const targets: string[] = [];
  const add = (chatId: string | null | undefined) => {
    if (chatId && !targets.includes(chatId)) targets.push(chatId);
  };

  const cached = chatIdCache.get(digits);
  if (cached) add(cached);

  add(await syncContactChat(digits));
  add(phoneChatId(digits));

  if (client) {
    try {
      const numberId = await client.getNumberId(digits);
      add(numberId?._serialized);
    } catch {
      // Best-effort.
    }
  }

  return targets;
}

type SentMessage = {
  ack: number;
  id: { id: string };
};

/** Waits until WhatsApp confirms the message reached a device (ack ≥ 2). */
function waitForDeviceAck(
  sentMessage: SentMessage,
  timeoutMs = 20_000
): Promise<number> {
  if (sentMessage.ack >= MessageAck.ACK_DEVICE) {
    return Promise.resolve(sentMessage.ack);
  }
  if (!client) return Promise.resolve(sentMessage.ack);

  return new Promise((resolve) => {
    const messageId = sentMessage.id.id;
    const timer = setTimeout(() => {
      client!.off("message_ack", onAck);
      resolve(sentMessage.ack);
    }, timeoutMs);

    const onAck = (msg: SentMessage, ack: number) => {
      if (msg.id.id !== messageId) return;
      clearTimeout(timer);
      client!.off("message_ack", onAck);
      resolve(ack);
    };

    client!.on("message_ack", onAck);
  });
}

async function trySendToChatId(
  chatId: string,
  text: string
): Promise<{ ok: boolean; ack: number; error?: string }> {
  if (!client) {
    return { ok: false, ack: MessageAck.ACK_ERROR, error: "no client" };
  }

  const sent = await client.sendMessage(chatId, text, {
    sendSeen: false,
    waitUntilMsgSent: true,
  });

  if (!sent) {
    return {
      ok: false,
      ack: MessageAck.ACK_ERROR,
      error: "send returned null (chat not found)",
    };
  }

  const ack = await waitForDeviceAck(sent as SentMessage);
  return {
    ok: ack >= MessageAck.ACK_DEVICE,
    ack,
    error: ack >= MessageAck.ACK_DEVICE ? undefined : `ack=${ack}`,
  };
}

/** Drops a cached chat id (e.g. after send failure). */
export function invalidateChatIdCache(phone: string): void {
  const validation = validateIndianWhatsAppPhone(phone);
  if (validation.ok) chatIdCache.delete(validation.digits);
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
  chatIdCache.clear();
  destroying = false;
}

function connectClient(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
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
      if (await pingWhatsAppPage()) {
        finishReady(source, readyTimeout);
      } else {
        log.warn(`Ready fallback ping failed — still waiting (${source})`);
      }
    };

    client = new Client({
      authStrategy: new LocalAuth({ dataPath: sessionDirectory }),
      puppeteer: buildPuppeteerOptions(),
    });

    client.on("qr", (qr: string) => {
      // QR must always print so first-time auth works even when LOG_LEVEL=error.
      console.log("[whatsapp] Scan the QR code below with your WhatsApp app:");
      qrcode.generate(qr, { small: true });
    });

    client.on("authenticated", () => {
      log.info("Authenticated — session saved");
      // `ready` often never fires on headless VMs; don't wait forever.
      if (!settled && !ready) {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => {
          void tryReadyFallback("post-auth fallback", readyTimeout);
        }, AUTHENTICATED_READY_FALLBACK_MS);
      }
    });

    const readyTimeout = setTimeout(() => {
      if (!ready && !settled) {
        log.warn("ready event not received after 10 min — trying page ping");
        void tryReadyFallback("10 min timeout fallback", readyTimeout);
      }
    }, READY_TIMEOUT_MS);

    client.on("loading_screen", (percent: number, message: string) => {
      log.info(`Loading: ${percent}% — ${message}`);
      if (percent === 100 && !settled && !ready) {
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
      log.warn(`Disconnected: ${reason}`);
      ready = false;
      initPromise = null;

      if (reason === "LOGOUT") {
        loggedOut = true;
        log.error(
          "Session logged out — stop service, rm -rf .wwebjs_auth, restart, scan QR"
        );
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
      await connectClient();
      return;
    } catch (err) {
      if (shuttingDown) return;

      const msg = err instanceof Error ? err.message : String(err);
      log.error(`Init attempt ${attempt} failed: ${msg}`);
      await destroyClient();

      if (attempt === MAX_INIT_ATTEMPTS) {
        initPromise = null;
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

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Initialises the WhatsApp client exactly once.
 * First run prints a QR code; session persists under WHATSAPP_SESSION_DIR.
 */
export function initWhatsApp(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = initWithRetries();
  return initPromise;
}

export function isWhatsAppReady(): boolean {
  return verifyWhatsAppSession();
}

/** Pause after Playwright scrape before waking WhatsApp for sends. */
export async function waitAfterScrapeBeforeWhatsApp(): Promise<void> {
  const delay = getWhatsAppConfig().postScrapeDelayMs;
  if (delay <= 0) return;
  log.info(`Waiting ${delay / 1000}s after scrape before notifications`);
  await new Promise((resolve) => setTimeout(resolve, delay));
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

/**
 * Waits until WhatsApp is ready, or until `timeoutMs` elapses.
 * Returns true if ready within the timeout.
 */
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

/**
 * Sends a WhatsApp message to a phone number.
 * @returns `true` only when WhatsApp confirms device-level delivery (ack ≥ 2).
 * @param phone - Digits with country code (e.g. `"919876543210"`).
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  referenceId?: string
): Promise<boolean> {
  const grLabel = referenceId ? ` (GR ${referenceId})` : "";
  const validation = validateIndianWhatsAppPhone(phone);
  if (!validation.ok) {
    log.unsent(`${validation.reason}${grLabel}`);
    return false;
  }
  const digits = validation.digits;

  if (loggedOut) {
    log.unsent(`${digits} — session logged out${grLabel}`);
    return false;
  }

  const deliver = async (): Promise<boolean> => {
    if (!client || !ready) throw new Error("WhatsApp client not ready");
    await waitBetweenSends();

    const targets = await resolveDeliveryTargets(digits);
    if (!targets.length) {
      log.unsent(`${digits} — no delivery target${grLabel}`);
      return false;
    }

    let lastAck = MessageAck.ACK_ERROR;
    let lastError = "no target succeeded";

    for (const chatId of targets) {
      try {
        const result = await trySendToChatId(chatId, text);
        lastAck = result.ack;
        if (result.ok) {
          chatIdCache.set(digits, chatId);
          log.delivered(
            `${digits} via ${chatId}${grLabel} (ack=${result.ack})`
          );
          return true;
        }
        lastError = result.error ?? `ack=${result.ack}`;
        log.warn(
          `${digits} via ${chatId} — not confirmed on device (${lastError})`
        );
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        log.warn(`${digits} via ${chatId} failed: ${lastError}`);
        invalidateChatIdCache(digits);
      }
    }

    log.unsent(
      `${digits}${grLabel} — not delivered (${lastError}, last ack=${lastAck}). User should message the bot once, then check WhatsApp Message Requests.`
    );
    return false;
  };

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (!(await pingWhatsAppSession())) {
        if (!(await reconnectWhatsApp())) {
          log.unsent(`${digits} — client not ready${grLabel}`);
          return false;
        }
      }
      return await deliver();
    } catch (err) {
      if (attempt === 2 || !isSessionBrokenError(err)) {
        log.unsent(`${digits}${grLabel}: ${formatWhatsAppError(err)}`);
        return false;
      }
      log.warn(`Send error for ${digits} — reconnecting (attempt ${attempt}/2)`);
      if (!(await reconnectWhatsApp())) {
        log.unsent(`${digits} — reconnect failed${grLabel}`);
        return false;
      }
    }
  }
  return false;
}
