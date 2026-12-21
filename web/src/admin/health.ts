import type { IconName } from "../components/Icon";
import { fmtDuration, fmtTime, plural } from "./format";
import type { Tone } from "./sender";

export interface JobRun { ok?: boolean; kind?: string; startedAt: string; finishedAt?: string | null; source?: string; summary?: string | null; error?: string | null }
export interface Job {
  schedule: string; running?: boolean; last?: JobRun | null; retentionDays?: number;
  /** Scrape only: when a check last finished without an error, and the deeper sweeps (task 1.27). */
  lastOkAt?: string | null; sweeps?: { name: string; cron: string; pages: number }[];
}

/** The worker's GET /internal/status. */
export interface WorkerStatus {
  uptime: number;
  environment: string;
  timeZone: string;
  whatsapp: string;
  senders?: { alerts: { provider: string; enabled?: boolean }; codes: { provider: string; state: string } };
  tables?: { resolutions?: string; users?: string } | null;
  jobs: { scrape: Job; cleanup: Job };
}

/** The knowledge service's GET /internal/status. */
export interface KnowledgeStatus {
  version: string | null;
  uptime: number;
  database: { ok: true; table: string; documents: Record<"waiting" | "processing" | "indexed" | "failed", number> } | { ok: false; error: string };
  index: { ok: true; passages: number } | { ok: false; error: string };
  ai: { ok: boolean };
}

/** GET /api/admin/health. */
export interface Health {
  api: { uptime: number; version: string | null; node: string };
  worker: { ok: true; status: WorkerStatus } | { ok: false; error: string };
  translator: { ok: boolean; ms: number; error?: string };
  database: { ok: true; users: number; grs: number; usersTable: string; grTable: string } | { ok: false; error: string };
  /** null until the service is set up on the API. */
  knowledge?: { ok: true; status: KnowledgeStatus } | { ok: false; error: string } | null;
}

export type ServiceStatus = "Working" | "Down" | "Problem" | "Starting" | "Unknown";
export const STATUS_TONE: Record<ServiceStatus, Tone> = { Working: "ok", Down: "bad", Problem: "bad", Starting: "warn", Unknown: "warn" };

interface Report { status: ServiceStatus; detail: string; meta: string }
export interface Service extends Report { name: string; what: string; icon: IconName }

export const workerOf = (h: Health): WorkerStatus | null => (h.worker.ok ? h.worker.status : null);
export const SENDER = "WhatsApp sender";

export function describeServices(h: Health): Service[] {
  const w = workerOf(h);
  return [
    {
      name: "Website and API", what: "Public portal, sign-in, admin", icon: "globe", status: "Working",
      detail: `Up ${fmtDuration(h.api.uptime)}`, meta: h.api.version ? `Version ${h.api.version}` : "",
    },
    { name: "GR checker", what: "Reads gr.maharashtra.gov.in", icon: "scan", ...checkerReport(h, w) },
    { name: SENDER, what: "Sends alerts and sign-in codes", icon: "phone", ...senderReport(w) },
    {
      name: "Translator", what: "GR to English", icon: "translate",
      status: h.translator.ok ? "Working" : "Down",
      detail: h.translator.ok ? `Answered in ${h.translator.ms} ms` : h.translator.error ?? "", meta: "",
    },
    {
      name: "Database", what: "Subscribers and GRs", icon: "database",
      ...(h.database.ok
        ? { status: "Working", detail: `${plural(h.database.users, "subscriber")}, ${plural(h.database.grs, "GR")} stored`, meta: `Postgres · ${h.database.usersTable}, ${h.database.grTable}` }
        : { status: "Down", detail: h.database.error, meta: "" }),
    },
    ...(h.knowledge ? [{ name: "Knowledge base", what: "Search index behind the chat", icon: "search" as const, ...knowledgeReport(h.knowledge) }] : []),
  ];
}

function knowledgeReport(k: NonNullable<Health["knowledge"]>): Report {
  if (!k.ok) return { status: "Down", detail: k.error, meta: "" };
  const { database, index, ai, uptime } = k.status;
  if (!database.ok) return { status: "Problem", detail: database.error, meta: "" };
  if (!index.ok) return { status: "Problem", detail: index.error, meta: "" };
  if (!ai.ok) return { status: "Problem", detail: "Gemini is not configured (GOOGLE_CLOUD_PROJECT)", meta: "" };
  const { indexed, waiting, processing, failed } = database.documents;
  const rest = [waiting + processing && `${waiting + processing} waiting`, failed && `${failed} failed`].filter(Boolean).join(", ");
  return { status: "Working", detail: `${plural(indexed, "document")} indexed${rest ? `, ${rest}` : ""}`, meta: `${plural(index.passages, "passage")} · up ${fmtDuration(uptime)} · ${database.table}` };
}

/** The worker's job that looks for new GRs. */
/** A check runs every 10 minutes, so 30 minutes without a good one means something is wrong. */
const STALE_SECONDS = 30 * 60;

function checkerReport(h: Health, w: WorkerStatus | null): Report {
  if (!w) return { status: "Down", detail: (!h.worker.ok && h.worker.error) || "The worker did not answer.", meta: "" };
  const table = `Table ${w.tables?.resolutions || "not set"}`;
  const { running, last, lastOkAt } = w.jobs.scrape;
  const ago = (iso: string) => (Date.now() - new Date(iso).getTime()) / 1000;
  if (running && last && ago(last.startedAt) > STALE_SECONDS) {
    return { status: "Problem", detail: `A check has been running for ${fmtDuration(ago(last.startedAt))}: it may be stuck, and no new GRs are saved meanwhile`, meta: "Restarting the worker ends it" };
  }
  if (running) return { status: "Working", detail: `Checking the GR site now${last?.kind && last.kind !== "scrape" ? ` (${last.kind})` : ""}`, meta: table };
  if (w.uptime > STALE_SECONDS && (!lastOkAt || ago(lastOkAt) > STALE_SECONDS)) {
    return {
      status: "Problem",
      detail: lastOkAt ? `No successful check for ${fmtDuration(ago(lastOkAt))}` : `No successful check since the worker started ${fmtDuration(w.uptime)} ago`,
      meta: last?.error || table,
    };
  }
  if (!last) return { status: "Working", detail: "No check since the worker started", meta: `Worker up ${fmtDuration(w.uptime)}` };
  const when = fmtTime(last.finishedAt || last.startedAt);
  return last.ok === false
    ? { status: "Problem", detail: `Last check failed at ${when}`, meta: last.error || table }
    : { status: "Working", detail: `Last check ${when}: ${last.summary || "done"}`, meta: table };
}

const PHONE: Record<string, [ServiceStatus, string] | undefined> = {
  ready: ["Working", "Linked and sending"],
  awaiting_scan: ["Down", "Not linked: waiting for a phone to scan the code"],
  logged_out: ["Down", "The phone logged out of WhatsApp"],
  failed: ["Down", "WhatsApp could not start"],
  initialising: ["Starting", "WhatsApp is starting"],
};
const TWILIO: Record<string, [ServiceStatus, string] | undefined> = {
  ready: ["Working", "GR alerts go out through Twilio"],
  failed: ["Down", "Twilio rejected the credentials"],
};

function senderReport(w: WorkerStatus | null): Report {
  if (!w) return { status: "Unknown", detail: "The worker did not answer, so its WhatsApp state is unknown.", meta: "" };
  if (w.senders?.alerts.provider !== "twilio") {
    const [status, detail] = PHONE[w.whatsapp] ?? ["Unknown", w.whatsapp];
    return { status, detail, meta: w.whatsapp === "ready" ? "Alerts and sign-in codes go out" : "No alerts or sign-in codes go out" };
  }
  const alertsOff = w.senders.alerts.enabled === false;
  const [status, sending] = TWILIO[w.whatsapp] ?? ["Starting", "Checking the Twilio account"];
  const detail = alertsOff && status === "Working" ? "GR alerts are turned off" : sending;
  const { codes } = w.senders;
  if (codes.provider === "twilio") return { status, detail, meta: alertsOff ? "Sign-in codes go out through Twilio" : "Sign-in codes through Twilio too" };
  if (codes.state === "ready") return { status, detail, meta: "Sign-in codes by the linked phone" };
  const meta = "Sign-in codes: no phone linked";
  return status === "Working" ? { status: "Problem", detail: alertsOff ? "GR alerts are turned off, and sign-in codes can't go out" : "GR alerts go out, but sign-in codes don't", meta } : { status, detail, meta };
}
