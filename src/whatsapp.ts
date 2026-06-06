import { Boom } from "@hapi/boom";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";

// ── Singleton state ───────────────────────────────────────────────────────────

let socket: WASocket | null = null;
let ready = false;
let initPromise: Promise<void> | null = null;
let shuttingDown = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const MAX_INIT_ATTEMPTS = 3;
const INIT_RETRY_DELAY_MS = 30_000;
const READY_TIMEOUT_MS = 10 * 60 * 1000;
const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR?.trim() || ".baileys_auth";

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

async function destroySocket(): Promise<void> {
  if (!socket) return;
  try {
    socket.end(new Error("shutdown"));
  } catch {
    // Socket may already be closed.
  }
  socket = null;
  ready = false;
}

function connectSocket(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimeout);
      ready = false;
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimeout);
      ready = true;
      console.log("[whatsapp] Client ready — messages can now be sent");
      resolve();
    };

    const readyTimeout = setTimeout(() => {
      if (!ready) {
        console.error(
          "[whatsapp] Connection not open after 10 min — check network or re-scan QR"
        );
        fail(new Error("WhatsApp connection timeout"));
      }
    }, READY_TIMEOUT_MS);

    void (async () => {
      try {
        const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
        const { version } = await fetchLatestBaileysVersion();

        socket = makeWASocket({
          version,
          auth: state,
          printQRInTerminal: false,
          syncFullHistory: false,
          markOnlineOnConnect: false,
        });

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", (update) => {
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            console.log(
              "[whatsapp] Scan the QR code below with your WhatsApp app:"
            );
            qrcode.generate(qr, { small: true });
          }

          if (connection === "open") {
            succeed();
            return;
          }

          if (connection === "close") {
            const statusCode = (lastDisconnect?.error as Boom | undefined)
              ?.output?.statusCode;
            const loggedOut = statusCode === DisconnectReason.loggedOut;

            if (!ready && !settled) {
              fail(
                new Error(
                  loggedOut
                    ? "WhatsApp logged out — delete auth dir and re-scan QR"
                    : `Connection closed before ready (code ${statusCode ?? "unknown"})`
                )
              );
              return;
            }

            ready = false;
            console.warn(
              `[whatsapp] Disconnected (code ${statusCode ?? "unknown"})`
            );

            if (!loggedOut && !shuttingDown) {
              initPromise = null;
              console.log("[whatsapp] Reconnecting …");
              void initWhatsApp().catch((err) => {
                console.error("[whatsapp] Reconnect failed:", err);
              });
            } else {
              initPromise = null;
            }
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[whatsapp] Initialize failed:", msg);
        fail(err instanceof Error ? err : new Error(msg));
      }
    })();
  });
}

async function initWithRetries(): Promise<void> {
  for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt++) {
    if (shuttingDown) return;

    try {
      console.log(
        `[whatsapp] Starting init (attempt ${attempt}/${MAX_INIT_ATTEMPTS}) …`
      );
      await connectSocket();
      return;
    } catch (err) {
      if (shuttingDown) return;

      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        `[whatsapp] Init attempt ${attempt}/${MAX_INIT_ATTEMPTS} failed: ${msg}`
      );
      await destroySocket();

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
 * Initialises the WhatsApp client exactly once (Baileys — no Chromium/Puppeteer).
 * On first run a QR code is printed to the terminal — scan it with the
 * WhatsApp mobile app. The session is persisted to `.baileys_auth/`.
 */
export function initWhatsApp(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = initWithRetries();
  return initPromise;
}

/** True once connected and ready to send. */
export function isWhatsAppReady(): boolean {
  return ready;
}

/** True while a connection attempt is in progress. */
export function isWhatsAppInitializing(): boolean {
  return initPromise !== null && !ready;
}

/** Tear down the socket so systemd stop/restart exits promptly. */
export async function shutdownWhatsApp(): Promise<void> {
  shuttingDown = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  await destroySocket();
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
  if (!socket || !ready) {
    console.warn(
      `[whatsapp] sendMessage: client not ready — skipping message to ${digits}`
    );
    return;
  }
  const jid = `${digits}@s.whatsapp.net`;
  try {
    await socket.sendMessage(jid, { text });
    console.log(`[whatsapp] Sent message to ${digits}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[whatsapp] Failed to send to ${digits}: ${msg}`);
  }
}
