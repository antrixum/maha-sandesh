import type { IconName } from "../components/Icon";

/** The knowledge service's indexing pipeline (knowledge/pipeline.py), as GET /api/admin/pipeline gives it. */
export type StageStatus = "pending" | "running" | "passed" | "failed" | "skipped" | "canceled";
export type RunStatus = "running" | "passed" | "failed" | "skipped" | "canceled";
export type StageName = "download" | "read" | "split" | "embed" | "index";

export interface Stage {
  name: StageName;
  status: StageStatus;
  started_at?: string;
  finished_at?: string;
  summary?: string;
  facts?: Record<string, string | number>;
  error?: string;
}

export interface PipelineRun {
  id: number;
  trigger: "new" | "retry" | "manual";
  status: RunStatus;
  stages: Stage[];
  error: string | null;
  started_at: string;
  finished_at: string | null;
  doc_id: string;
  external_id: string;
  title: string;
  title_en: string | null;
  url: string | null;
  index_status: string;
  index_attempts: number;
  cost_usd: number | null;
}

export interface QueuedDocument {
  doc_id: string;
  external_id: string;
  title: string;
  title_en: string | null;
  index_status: "waiting" | "failed";
  index_attempts: number;
  index_error: string | null;
  next_try: string | null;
}

export interface Pipeline {
  enabled: boolean;
  paused: boolean;
  worker: { worker: "off" | "idle" | "working" | "paused" | "waiting" | "error"; run: string | null; error: string | null };
  /** Feature flag knowledge.auto_queue: new GRs in the grs table are queued once a minute. */
  auto_queue: { enabled: boolean; every_seconds: number; checked_at: string | null; added: number; added_at: string | null; error: string | null };
  documents: Record<"waiting" | "processing" | "indexed" | "failed", number>;
  gave_up: number;
  max_attempts: number;
  runs: PipelineRun[];
  run_counts: Record<RunStatus, number>;
  queue: QueuedDocument[];
}

export const STAGES: { name: StageName; label: string; icon: IconName; does: string; fails: string }[] = [
  { name: "download", label: "Download", icon: "download", does: "Gets the PDF from gr.maharashtra.gov.in and keeps a copy. An unchanged file skips the rest.", fails: "The GR site is down or slow, or the file is missing." },
  { name: "read", label: "Read text", icon: "scan", does: "Takes the text from each page: the PDF's own text when it is sound, otherwise Gemini reads the page image (OCR).", fails: "The file is damaged or not a PDF, it has no readable text, or Gemini is unavailable." },
  { name: "split", label: "Split", icon: "list", does: "Cuts the text into passages by section and clause, each knowing its pages, so answers can cite them.", fails: "The text was too short or garbled to split." },
  { name: "embed", label: "Embed", icon: "target", does: "Turns each passage into a meaning vector, so questions in English or Marathi find it.", fails: "Gemini is unavailable or over its quota." },
  { name: "index", label: "Index", icon: "database", does: "Replaces the GR's passages in the database and the search index together. The chat can now cite it.", fails: "The database or the search index (Qdrant) is down." },
];

export const STATUS_LABEL: Record<StageStatus, string> = {
  pending: "Waiting", running: "Running", passed: "Passed", failed: "Failed", skipped: "Skipped", canceled: "Canceled",
};

export const TRIGGER_LABEL: Record<PipelineRun["trigger"], string> = { new: "New", retry: "Retry", manual: "Run again" };

/** "4 s", "2 min 05 s", "1 h 03 min". */
export function runTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
}

export function elapsed(from?: string | null, to?: string | null, now = Date.now()): number | null {
  if (!from) return null;
  return ((to ? Date.parse(to) : now) - Date.parse(from)) / 1000;
}

export const money = (usd: number | null): string => (usd == null ? "—" : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`);
