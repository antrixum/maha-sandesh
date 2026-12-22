import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";
import {
  confirmTwilioDelivery,
  ensureTwilioReady,
  getTwilioDelivery,
  getTwilioState,
  isFailedDelivery,
  sendTwilioTemplate,
} from "./twilioClient.js";
import {
  ensureWhatsAppReady,
  getWhatsAppState,
  getWhatsAppStatus,
  initWhatsApp,
  isWhatsAppInitializing,
  isWhatsAppReady,
  sendWhatsAppMessage,
  waitForWhatsAppInit,
  type WhatsAppStatus,
} from "./whatsappClient.js";

// Chooses how WhatsApp messages go out:
//   twilio  the WhatsApp Business API (default)
//   webjs   whatsapp-web.js with a linked phone (the original method)
// GR alerts and sign-in codes choose separately, because each needs its own
// approved Twilio template. Anything Twilio isn't set up for uses webjs.

const log = createLogger("sender");

export type SenderProvider = "twilio" | "webjs";

const CODE_CONFIRM_MS = 8_000;
const DELIVERY_CHECK_DELAY_MS = 60_000;

export function getAlertProvider(): SenderProvider {
  const { whatsappProvider, twilio } = loadConfig();
  return whatsappProvider === "twilio" && twilio.missing.length === 0 ? "twilio" : "webjs";
}

// The admin switch (app_settings alerts.gr_whatsapp, migration 010), as last read from the
// database by refreshAlertsSwitch (resolutionRepository) before each scrape and status check.
let alertsSwitch = true;

export function setAlertsSwitch(on: boolean): void {
  if (on !== alertsSwitch) log.info(`GR alerts switched ${on ? "on" : "off"} on the admin page`);
  alertsSwitch = on;
}

/** Off when GR_ALERTS_ENABLED=false or the admin switch is off. Stops alerts only; sign-in codes still go out. */
export function areAlertsEnabled(): boolean {
  return loadConfig().grAlertsEnabled && alertsSwitch;
}

export function getCodeProvider(): SenderProvider {
  return getAlertProvider() === "twilio" && loadConfig().twilio.codeContentSid
    ? "twilio"
    : "webjs";
}

export async function initSenders(): Promise<void> {
  const { whatsappProvider, twilio } = loadConfig();
  if (whatsappProvider === "twilio" && twilio.missing.length) {
    log.error(`Twilio is not set up (missing ${twilio.missing.join(", ")}): using the linked phone instead`);
  }
  log.info(`GR alerts ${areAlertsEnabled() ? `via ${getAlertProvider()}` : "turned off"}, sign-in codes via ${getCodeProvider()}`);

  const starting: Promise<void>[] = [];
  if (getAlertProvider() === "twilio") starting.push(ensureTwilioReady());
  if (getCodeProvider() === "webjs") starting.push(initWhatsApp());
  for (const result of await Promise.allSettled(starting)) {
    if (result.status === "rejected") log.error("A WhatsApp sender failed to start", result.reason);
  }
}

// ---------------------------------------------------------------- GR alerts

/** True when GR alerts can go out now (or are turned off). While it is false, new GRs are
 *  still saved and their alerts wait in pending_alerts (resolutionRepository). */
export function isAlertSenderReady(): boolean {
  if (!areAlertsEnabled()) return true;
  return getAlertProvider() === "twilio" ? getTwilioState() === "ready" : isWhatsAppReady();
}

/** How long a scrape waits for the sender. A linked phone waiting for a QR scan never
 *  finishes starting, and waiting for it without a limit stalled every later scrape. */
const SENDER_WAIT_MS = 60_000;

export async function ensureAlertSenderReady(): Promise<void> {
  // Twilio is still checked with alerts off, because the codes may need it.
  if (!areAlertsEnabled() && getAlertProvider() === "webjs") return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getAlertProvider() === "twilio" ? ensureTwilioReady() : ensureWhatsAppReady(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`WhatsApp sender not ready within ${SENDER_WAIT_MS / 1000} s`)), SENDER_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Gives a linked phone that is still starting up a moment before a scrape. */
export async function waitForAlertSender(timeoutMs: number): Promise<void> {
  if (getAlertProvider() === "webjs" && isWhatsAppInitializing()) {
    await waitForWhatsAppInit(timeoutMs);
  }
}

export type GrAlert = {
  /** Full message, for the linked phone. */
  text: string;
  /** Variables of the approved Twilio template. */
  variables: Record<string, string>;
};

/** `sid` is set for Twilio only, for logDeliveryFailures. */
export async function sendGrAlert(
  phone: string,
  alert: GrAlert
): Promise<{ sent: boolean; sid?: string }> {
  if (!areAlertsEnabled()) return { sent: false };
  if (getAlertProvider() === "webjs") {
    return { sent: await sendWhatsAppMessage(phone, alert.text) };
  }
  const sid = await sendTwilioTemplate(phone, loadConfig().twilio.grContentSid, alert.variables);
  return sid ? { sent: true, sid } : { sent: false };
}

/** Twilio reports failures after accepting a message; log them once they're in. */
export function logDeliveryFailures(sids: string[]): void {
  if (!sids.length) return;
  setTimeout(() => {
    void (async () => {
      const failures: string[] = [];
      for (const sid of sids) {
        try {
          const delivery = await getTwilioDelivery(sid);
          if (isFailedDelivery(delivery)) failures.push(`${sid} [${delivery.errorCode ?? "no code"}]`);
        } catch (error) {
          log.warn(`Could not read the status of ${sid}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failures.length) {
        log.error(`${failures.length} of ${sids.length} alert(s) not delivered: ${failures.join(", ")}`);
      }
    })();
  }, DELIVERY_CHECK_DELAY_MS).unref();
}

// ------------------------------------------------------------ sign-in codes

export function isCodeSenderReady(): boolean {
  return getCodeProvider() === "twilio" ? getTwilioState() === "ready" : isWhatsAppReady();
}

export async function sendSignInCode(phone: string, code: string): Promise<boolean> {
  if (getCodeProvider() === "twilio") {
    const sid = await sendTwilioTemplate(phone, loadConfig().twilio.codeContentSid, { "1": code });
    return sid ? confirmTwilioDelivery(sid, CODE_CONFIRM_MS) : false;
  }
  return sendWhatsAppMessage(
    phone,
    `${code} is your MahaSandesh code. It expires in 10 minutes.\n` +
      `${code} हा तुमचा महासंदेश कोड आहे.\n\n` +
      `Do not share this code with anyone.`
  );
}

// ------------------------------------------------------------------- status

type SenderState = WhatsAppStatus["state"];

export function getSenderStates() {
  const stateOf = (provider: SenderProvider) =>
    provider === "twilio" ? getTwilioState() : getWhatsAppState();
  return {
    alerts: {
      enabled: areAlertsEnabled(),
      switchedOn: alertsSwitch,
      envEnabled: loadConfig().grAlertsEnabled,
      provider: getAlertProvider(),
      state: stateOf(getAlertProvider()),
    },
    codes: { provider: getCodeProvider(), state: stateOf(getCodeProvider()) },
  };
}

export type SenderStatus = WhatsAppStatus & {
  provider: SenderProvider;
  alertsEnabled: boolean;
  /** The admin switch; alerts also need GR_ALERTS_ENABLED (alertsEnvEnabled). */
  alertsSwitchedOn: boolean;
  alertsEnvEnabled: boolean;
  codes: { provider: SenderProvider; state: SenderState; linkedNumber: string | null };
};

/**
 * For the admin page. The top level describes the alert sender; the QR is there
 * whenever the linked phone is in use and needs a scan, even if only for codes.
 */
export async function getSenderStatus(): Promise<SenderStatus> {
  const twilioStatus: WhatsAppStatus = {
    state: getTwilioState(),
    linkedNumber: loadConfig().twilio.from,
    qrSvg: null,
    qrIssuedAt: null,
  };
  const provider = getAlertProvider();
  const codeProvider = getCodeProvider();
  const web = codeProvider === "webjs" ? await getWhatsAppStatus() : null;
  const alerts = provider === "twilio" ? twilioStatus : web ?? twilioStatus;
  const codes = web ?? twilioStatus;
  return {
    ...alerts,
    provider,
    alertsEnabled: areAlertsEnabled(),
    alertsSwitchedOn: alertsSwitch,
    alertsEnvEnabled: loadConfig().grAlertsEnabled,
    qrSvg: web?.qrSvg ?? null,
    qrIssuedAt: web?.qrIssuedAt ?? null,
    codes: { provider: codeProvider, state: codes.state, linkedNumber: codes.linkedNumber },
  };
}
