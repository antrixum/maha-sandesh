import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";

// WhatsApp through Twilio's REST API. Business-initiated WhatsApp messages must
// use an approved template, so every send here is a ContentSid plus variables.

const log = createLogger("twilio");

const API_BASE = "https://api.twilio.com/2010-04-01";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RATE_LIMIT_RETRIES = 3;

export type TwilioState = "ready" | "initialising" | "failed";

let state: TwilioState = "initialising";
let verifying: Promise<void> | null = null;

class TwilioError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null
  ) {
    super(message);
    this.name = "TwilioError";
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const maskPhone = (digits: string) => `${digits.slice(0, 4)}XXXX${digits.slice(-3)}`;

async function twilioRequest(
  path: string,
  form?: Record<string, string>
): Promise<Record<string, unknown>> {
  const { accountSid, username, password } = loadConfig().twilio;
  const response = await fetch(`${API_BASE}/Accounts/${accountSid}/${path}`, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
    },
    body: form ? new URLSearchParams(form) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new TwilioError(
      String(data.message || `Twilio answered ${response.status}`),
      response.status,
      typeof data.code === "number" ? data.code : null
    );
  }
  return data;
}

/** Checks the credentials with a read-only call; throws when they don't work. */
export async function ensureTwilioReady(): Promise<void> {
  if (state === "ready") return;
  verifying ??= (async () => {
    try {
      // Messages, not the Account resource: standard API keys can't read that one.
      await twilioRequest("Messages.json?PageSize=1");
      state = "ready";
      log.info("Credentials accepted: ready to send");
    } catch (error) {
      const rejected =
        error instanceof TwilioError && (error.status === 401 || error.status === 403);
      state = rejected ? "failed" : "initialising";
      throw error;
    } finally {
      verifying = null;
    }
  })();
  return verifying;
}

export function getTwilioState(): TwilioState {
  return state;
}

/** Queues a template message. Returns its message SID, or null if Twilio refused it. */
export async function sendTwilioTemplate(
  phone: string,
  contentSid: string,
  variables: Record<string, string>
): Promise<string | null> {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const form = {
    To: `whatsapp:+${digits}`,
    From: `whatsapp:${loadConfig().twilio.from}`,
    ContentSid: contentSid,
    ContentVariables: JSON.stringify(variables),
  };

  for (let attempt = 0; ; attempt++) {
    try {
      const message = await twilioRequest("Messages.json", form);
      return String(message.sid);
    } catch (error) {
      // Only a 429 is certain not to have been accepted; retrying a timeout or
      // a 5xx could send the same alert twice.
      if (
        error instanceof TwilioError &&
        error.status === 429 &&
        attempt < MAX_RATE_LIMIT_RETRIES
      ) {
        await delay(1000 * 2 ** attempt);
        continue;
      }
      if (error instanceof TwilioError && error.status === 401) state = "failed";
      const code = error instanceof TwilioError && error.code ? ` [${error.code}]` : "";
      log.error(
        `Send to ${maskPhone(digits)} failed${code}: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  }
}

export type TwilioDelivery = { status: string; errorCode: number | null };

export function isFailedDelivery(delivery: TwilioDelivery): boolean {
  return delivery.status === "failed" || delivery.status === "undelivered";
}

export async function getTwilioDelivery(sid: string): Promise<TwilioDelivery> {
  const data = await twilioRequest(`Messages/${sid}.json`);
  return {
    status: String(data.status),
    errorCode: typeof data.error_code === "number" ? data.error_code : null,
  };
}

/**
 * Twilio accepts a message first and reports problems (not on WhatsApp, Meta's
 * marketing limit) a little later. Waits briefly for that; false means it failed.
 */
export async function confirmTwilioDelivery(sid: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await delay(1000);
    try {
      const delivery = await getTwilioDelivery(sid);
      if (isFailedDelivery(delivery)) {
        log.error(`Message ${sid} ${delivery.status} [${delivery.errorCode ?? "no code"}]`);
        return false;
      }
      if (["sent", "delivered", "read"].includes(delivery.status)) return true;
    } catch (error) {
      log.warn(`Could not read the status of ${sid}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return true; // still queued: accepted, with no failure reported
}
