import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "../lib/api";
import { SessionExpired, type AdminApi } from "./session";

/** GET /api/admin/whatsapp (the worker's sender status). */
export interface SenderStatus {
  state: string;
  provider?: string;
  /** false: the worker saves new GRs but alerts nobody. */
  alertsEnabled?: boolean;
  /** The admin switch (app_settings alerts.gr_whatsapp). */
  alertsSwitchedOn?: boolean;
  /** false: GR_ALERTS_ENABLED=false in the worker's env file, which the switch can't override. */
  alertsEnvEnabled?: boolean;
  linkedNumber?: string | null;
  qrSvg?: string | null;
  qrIssuedAt?: string | null;
  codes?: { provider: string; state: string; linkedNumber?: string | null };
}

export type Tone = "ok" | "warn" | "bad" | "neutral";
export interface SenderBanner { title: string; text: string; link: boolean }
export interface SenderView { pill: string; tone: Tone; text: string; banner: SenderBanner | null }

const DOWN = ["awaiting_scan", "logged_out", "failed"];
const STARTING = { pill: "Starting", tone: "neutral", text: "WhatsApp is starting. If it needs to be linked, the code appears here within a minute." } as const;
const LINKED_PHONE: Record<string, { pill: string; tone: Tone; text: string } | undefined> = {
  initialising: STARTING,
  awaiting_scan: { pill: "Not linked", tone: "bad", text: "No GR alerts or sign-in codes can go out until a phone is linked. Scan the code with the sender phone." },
  logged_out: { pill: "Logged out", tone: "bad", text: "The phone unlinked this device. A new link code is being prepared." },
  failed: { pill: "Failed", tone: "bad", text: "WhatsApp could not start after several attempts. Check the worker logs (docker logs on the worker container)." },
};

const e164 = (v: string | null | undefined): string => (v ? `+${v.replace(/\D/g, "")}` : "");

/**
 * The sender card's text, plus the banner shown on every page when something can't go out.
 * Twilio sends GR alerts by default; sign-in codes stay on the linked phone until they have
 * a Twilio template.
 */
export function senderView(wa: SenderStatus): SenderView {
  if (wa.provider !== "twilio") {
    if (wa.state === "ready") {
      const from = wa.linkedNumber ? ` from ${e164(wa.linkedNumber)}` : "";
      const text = wa.alertsEnabled === false ? `Sign-in codes are sent${from} by the linked phone. GR alerts are turned off.`
        : `Alerts and sign-in codes are sent${from} by the linked phone.`;
      return { pill: "Linked", tone: "ok", text, banner: null };
    }
    return {
      ...(LINKED_PHONE[wa.state] ?? STARTING),
      banner: DOWN.includes(wa.state)
        ? { title: "The WhatsApp sender is not linked.", text: "No GR alerts or sign-in codes can go out until it is.", link: true } : null,
    };
  }
  if (wa.state === "failed") {
    return {
      pill: "Twilio failed", tone: "bad", text: "Twilio rejected the worker's credentials. Check the TWILIO_ settings in the worker's env file.",
      banner: { title: "Twilio rejected the worker's credentials.", text: "No GR alerts or sign-in codes can go out.", link: false },
    };
  }
  if (wa.state !== "ready") {
    return { pill: "Starting", tone: "neutral", text: "The worker has not confirmed its Twilio account yet. It tries again at each check for new GRs.", banner: null };
  }
  const codes = wa.codes ?? { provider: "webjs", state: wa.state, linkedNumber: wa.linkedNumber };
  const alertsOff = wa.alertsEnabled === false;
  const alerts = alertsOff ? "GR alerts are turned off." : `GR alerts are sent through Twilio from ${e164(wa.linkedNumber)}.`;
  if (codes.provider === "twilio") {
    return {
      pill: alertsOff ? "Codes only" : "Working", tone: "ok",
      text: alertsOff ? `Sign-in codes are sent through Twilio from ${e164(wa.linkedNumber)}. ${alerts}` : `${alerts} Sign-in codes too.`,
      banner: null,
    };
  }
  if (codes.state === "ready") {
    return { pill: "Working", tone: "ok", text: `${alerts} Sign-in codes are sent by the linked phone${codes.linkedNumber ? ` (${e164(codes.linkedNumber)})` : ""}.`, banner: null };
  }
  const down = DOWN.includes(codes.state);
  return {
    pill: down ? "Codes not working" : "Codes starting", tone: "warn",
    text: `${alerts} Sign-in codes still use a linked phone, and ${down ? "none is linked, so nobody can sign up or sign in" : "it is starting"}.`,
    banner: down ? { title: "Sign-in codes can't be sent.", text: `${alertsOff ? "Nobody" : "GR alerts still go out, but nobody"} can sign up or sign in until a phone is linked.`, link: true } : null,
  };
}

const FAST_MS = 5000; // while something needs a scan
const ERROR_MS = 30000;
const SLOW_MS = 60000;

export interface Sender { status: SenderStatus | null; error: string | null; checkedAt: number | null; refresh: () => void }

/** Polls the sender while the console is open and its tab is visible. */
export function useSender(api: AdminApi): Sender {
  const [state, setState] = useState<Omit<Sender, "refresh">>({ status: null, error: null, checkedAt: null });
  const pollNow = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let inFlight = false;
    let timer: number | undefined;
    const poll = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      window.clearTimeout(timer);
      let next = FAST_MS;
      try {
        const status = await api<SenderStatus>("/api/admin/whatsapp");
        if (status.state === "ready" && (!status.codes || status.codes.state === "ready")) next = SLOW_MS;
        if (!stopped) setState({ status, error: null, checkedAt: Date.now() });
      } catch (err) {
        if (err instanceof SessionExpired) return;
        next = ERROR_MS;
        if (!stopped) setState((s) => ({ ...s, error: errorText(err) }));
      } finally {
        inFlight = false;
      }
      if (!stopped && !document.hidden) timer = window.setTimeout(poll, next);
    };
    const onVisible = () => { if (!document.hidden) void poll(); };
    pollNow.current = () => void poll();
    document.addEventListener("visibilitychange", onVisible);
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api]);

  const refresh = useCallback(() => pollNow.current(), []);
  return { ...state, refresh };
}
