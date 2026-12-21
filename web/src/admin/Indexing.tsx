import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { errorText } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { useConsole } from "./ConsoleContext";
import { count, fmtDateTime, fmtTime, plural } from "./format";
import {
  elapsed, money, runTime, STAGES, STATUS_LABEL, TRIGGER_LABEL,
  type Pipeline, type PipelineRun, type QueuedDocument, type RunStatus, type Stage, type StageStatus,
} from "./pipeline";
import { SessionExpired } from "./session";
import { EmptyState, ErrorState, Kpi, Skeleton } from "./ui";

const BUSY_POLL_MS = 4000;
const IDLE_POLL_MS = 20000;
const PAGE = 50;
const FILTERS: { id: RunStatus | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "running", label: "Running" }, { id: "failed", label: "Failed" },
  { id: "passed", label: "Passed" }, { id: "skipped", label: "Unchanged" }, { id: "canceled", label: "Canceled" },
];

export function IndexingPage() {
  useTitle("Indexing · MahaSandesh admin");
  const { api, toast } = useConsole();
  const [data, setData] = useState<Pipeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [filter, setFilter] = useState<RunStatus | "all">("all");
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [acting, setActing] = useState("");

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ limit: String(limit), ...(filter === "all" ? {} : { status: filter }) });
      const next = await api<Pipeline>(`/api/admin/pipeline?${query}`);
      setData(next);
      setError(null);
      setAt(Date.now());
    } catch (err) {
      if (!(err instanceof SessionExpired)) setError(errorText(err));
    }
  }, [api, filter, limit]);

  useEffect(() => { void load(); }, [load]);
  const busy = !!data && (data.worker.worker === "working" || data.runs.some((r) => r.status === "running"));
  // Reloads while the page is open: often while a run is going, slowly otherwise.
  useEffect(() => {
    if (!data && !error) return undefined;
    const timer = window.setTimeout(() => void load(), busy ? BUSY_POLL_MS : IDLE_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [data, error, busy, load]);
  const now = useNow(busy ? 1000 : 0);

  async function act(name: string, path: string, body: object, done: (d: Record<string, unknown>) => string) {
    setActing(name);
    try {
      const result = await api<Record<string, unknown>>(path, { method: "POST", body });
      toast(done(result));
      await load();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not do that: ${errorText(err)}`);
    } finally {
      setActing("");
    }
  }
  const togglePause = () => (data?.paused
    ? act("pause", "/api/admin/pipeline/resume", {}, () => "Indexing resumed.")
    : act("pause", "/api/admin/pipeline/pause", {}, () => "Indexing paused. A run in progress stops after its current stage."));
  const setAutoQueue = (on: boolean) => act("auto", "/api/admin/pipeline/settings", { auto_queue: on },
    (r) => (on ? `Auto-queue is on.${r.added ? ` ${plural(Number(r.added), "new GR")} queued.` : ""}` : "Auto-queue is off. New GRs are no longer queued by themselves."));
  const runAgain = (run: PipelineRun) => act(`run-${run.doc_id}`, `/api/admin/pipeline/documents/${run.doc_id}/run`, {},
    () => `GR ${run.external_id} is queued for a full run.`);
  const queueLatest = (n: number) => act("queue", "/api/admin/pipeline/queue", { latest: n },
    (r) => (r.added ? `${plural(Number(r.added), "GR")} added to the queue.` : "Those GRs are already in the queue or indexed."));

  const toggle = (id: number) => setOpen((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const checked = at ? `Updated ${fmtTime(at, true)}${busy ? " · updating every few seconds" : ""}` : error ? "Could not load" : "Loading…";
  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>Indexing</h1>
          <p className="sub muted"><Icon name="clock" size={14} /><span>Each GR goes through five stages before the chat can cite it. {checked}</span></p>
        </div>
        {data && <div className="row-wrap gap-8">
          <QueueForm busy={acting === "queue"} onQueue={queueLatest} />
          <button type="button" className={`btn${data.paused ? " btn-primary" : ""}`} disabled={acting === "pause"} aria-busy={acting === "pause"} onClick={() => void togglePause()}>
            <Icon name={data.paused ? "playPlain" : "pauseBars"} />{data.paused ? "Resume indexing" : "Pause indexing"}
          </button>
          <button type="button" className="btn" onClick={() => void load()}><Icon name="refresh" />Refresh</button>
        </div>}
      </div>

      {!data ? (error
        ? <section className="card flush"><ErrorState title="Could not load the indexing pipeline" text={error} onRetry={() => void load()} /></section>
        : <section className="card flush"><Skeleton label="Loading the indexing pipeline…" /></section>) : (
        <>
          <Notice data={data} error={error} />
          <div className="kpis kpis-4">
            <Kpi label="In the queue" icon="list" value={count(data.documents.waiting)} note={data.paused ? "Paused" : data.documents.waiting ? "Waiting to be indexed" : "Nothing waiting"} />
            <Kpi label="Working on" icon="activity" text value={data.worker.run ?? "—"} note={WORKER_TEXT[data.worker.worker]} />
            <Kpi label="Indexed" icon="check" value={count(data.documents.indexed)} note="GRs the chat can cite" />
            <Kpi label="Failed" icon="alertRound" value={count(data.documents.failed)}
              note={data.gave_up ? `${data.gave_up} gave up after ${data.max_attempts} tries` : data.documents.failed ? "Will be tried again" : "None"} />
          </div>
          <AutoQueueCard auto={data.auto_queue} busy={acting === "auto"} onChange={(on) => void setAutoQueue(on)} />
          <StageGuide />
          <section className="card flush" aria-labelledby="runs-h">
            <div className="toolbar">
              <h2 id="runs-h">Runs</h2>
              <div className="seg" role="group" aria-label="Show runs">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setLimit(PAGE); }}>
                    {f.label}{f.id !== "all" && <span className="count"> {data.run_counts[f.id] ?? 0}</span>}
                  </button>
                ))}
              </div>
              <span className="tiny muted push">Select a run to see each stage.</span>
            </div>
            {data.runs.length ? <RunsTable runs={data.runs} open={open} onToggle={toggle} now={now} acting={acting} onRunAgain={(r) => void runAgain(r)} />
              : <EmptyState title={filter === "all" ? "No runs yet" : `No ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} runs`}
                text={filter === "all" ? "Add GRs to the queue and the worker starts on them within a minute." : "Runs with this outcome appear here."}
                onClear={filter === "all" ? undefined : () => setFilter("all")} />}
            {data.runs.length >= limit && <div className="table-foot"><button type="button" className="btn btn-sm" onClick={() => setLimit((n) => n + PAGE)}>Show more runs</button></div>}
          </section>
          <Queue queue={data.queue} waiting={data.documents.waiting} maxAttempts={data.max_attempts} />
        </>
      )}
    </main>
  );
}

const WORKER_TEXT: Record<Pipeline["worker"]["worker"], string> = {
  off: "The worker is off", idle: "Waiting for GRs", working: "Indexing this GR now", paused: "Paused",
  waiting: "Another process holds the queue", error: "The worker hit an error",
};

function Notice({ data, error }: { data: Pipeline; error: string | null }) {
  if (error) return <p className="alert alert-warn" role="status"><Icon name="alertRound" size={18} /><span>Could not refresh: {error} Showing the last figures.</span></p>;
  if (!data.enabled) return <p className="alert alert-warn" role="status"><Icon name="info" size={18} /><span><strong>The indexing worker is off</strong> on the knowledge service (INDEXER=off, or the database or Qdrant is not set). Queued GRs wait until it runs.</span></p>;
  if (data.worker.worker === "error") return <p className="alert alert-bad" role="status"><Icon name="alertRound" size={18} /><span><strong>The worker stopped with an error</strong> and starts again within a minute: {data.worker.error}</span></p>;
  if (data.paused) return <p className="alert alert-warn" role="status"><Icon name="pauseBars" size={18} /><span><strong>Indexing is paused.</strong> Nothing new is started; queued GRs wait. Press Resume indexing to continue.</span></p>;
  return null;
}

function QueueForm({ busy, onQueue }: { busy: boolean; onQueue: (n: number) => void }) {
  const [n, setN] = useState("20");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = Number(n);
    if (Number.isInteger(value) && value >= 1 && value <= 1000) onQueue(value);
  };
  return (
    <form className="queue-form" onSubmit={submit}>
      <label><span className="sr-only">How many of the newest GRs</span>
        <input className="select" type="number" min={1} max={1000} value={n} onChange={(e) => setN(e.target.value)} />
      </label>
      <button type="submit" className="btn" disabled={busy} aria-busy={busy}><Icon name="plus" />Queue newest GRs</button>
    </form>
  );
}

/** The knowledge.auto_queue feature flag, switched here. */
function AutoQueueCard({ auto, busy, onChange }: { auto: Pipeline["auto_queue"]; busy: boolean; onChange: (on: boolean) => void }) {
  const last = auto.error ? `Last check failed: ${auto.error}`
    : !auto.enabled ? "Off: new GRs wait until someone queues them here."
    : auto.checked_at ? `Checked ${fmtTime(auto.checked_at, true)}${auto.added_at ? ` · last added ${plural(auto.added, "GR")} at ${fmtTime(auto.added_at)}` : " · nothing new since the service started"}`
    : "Checks within a minute.";
  return (
    <section className="card auto-card" aria-labelledby="auto-h">
      <label className="auto-row">
        <input type="checkbox" className="switch" role="switch" checked={auto.enabled} disabled={busy} aria-busy={busy}
          onChange={(e) => onChange(e.target.checked)} />
        <span className="stack">
          <strong id="auto-h">Auto-queue new GRs</strong>
          <span className="small muted">Every GR the scraper saves is queued for indexing within {Math.round(auto.every_seconds / 60) || 1} minute, so the chat can cite it about 10 minutes after it appears on the GR site.</span>
          <span className={`tiny ${auto.error ? "bad-text" : "muted"}`}>{last}</span>
        </span>
        <span className={`chip ${auto.enabled ? "chip-ok" : "chip-neutral"} push`}>{auto.enabled ? "On" : "Off"}</span>
      </label>
    </section>
  );
}

/** What each stage does and what its failure means, in pipeline order. */
function StageGuide() {
  return (
    <section className="card" aria-labelledby="stages-h">
      <h2 id="stages-h" className="card-title"><Icon name="activity" />The five stages</h2>
      <ol className="stage-guide">
        {STAGES.map((s, i) => (
          <li key={s.name}>
            <div className="stage-guide-head"><span className="stage-no">{i + 1}</span><Icon name={s.icon} size={16} /><strong>{s.label}</strong></div>
            <p className="small">{s.does}</p>
            <p className="tiny muted"><strong>Fails when:</strong> {s.fails}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function RunsTable({ runs, open, onToggle, now, acting, onRunAgain }: {
  runs: PipelineRun[]; open: Set<number>; onToggle: (id: number) => void; now: number; acting: string; onRunAgain: (r: PipelineRun) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="data runs-table">
        <thead><tr>
          <th scope="col">Status</th><th scope="col">Run</th><th scope="col">GR</th><th scope="col">Stages</th>
          <th scope="col">Duration</th><th scope="col" className="right">AI cost</th><th scope="col" className="right"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {runs.map((run) => {
            const expanded = open.has(run.id);
            const seconds = elapsed(run.started_at, run.finished_at, now);
            return (
              <Fragment key={run.id}>
                <tr className={`run-row${expanded ? " open" : ""}`} onClick={() => onToggle(run.id)}>
                  <td><StatusBadge status={run.status} /></td>
                  <td className="nowrap">
                    <button type="button" className="link-btn" aria-expanded={expanded} aria-controls={`run-${run.id}`} onClick={(e) => { e.stopPropagation(); onToggle(run.id); }}>
                      <Icon name="chevron" size={14} style={expanded ? undefined : { transform: "rotate(-90deg)" }} />#{run.id}
                    </button>
                    <div className="tiny muted">{TRIGGER_LABEL[run.trigger]} · {fmtDateTime(run.started_at)}</div>
                  </td>
                  <td className="run-gr">
                    <div className="gr-title">{run.title_en || run.title}</div>
                    <div className="gr-meta num">{run.external_id}{run.trigger === "retry" && ` · try ${run.index_attempts}`}</div>
                  </td>
                  <td><MiniGraph stages={run.stages} /></td>
                  <td className="num nowrap">{seconds == null ? "—" : runTime(seconds)}</td>
                  <td className="num right">{money(run.cost_usd)}</td>
                  <td className="right">
                    {run.status !== "running" && run.index_status !== "processing" && (
                      <button type="button" className="btn btn-xs" disabled={acting === `run-${run.doc_id}`} onClick={(e) => { e.stopPropagation(); onRunAgain(run); }}>
                        <Icon name="refresh" size={14} />Run again
                      </button>
                    )}
                  </td>
                </tr>
                {expanded && (
                  <tr className="run-detail" id={`run-${run.id}`}>
                    <td colSpan={7}><PipelineGraph run={run} now={now} /></td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The run's stages in a line, like GitLab's mini pipeline graph. */
function MiniGraph({ stages }: { stages: Stage[] }) {
  return (
    <ol className="mini-graph" aria-label="Stages">
      {STAGES.map((def) => {
        const s = stages.find((x) => x.name === def.name);
        const status = s?.status ?? "pending";
        return (
          <li key={def.name} title={`${def.label}: ${STATUS_LABEL[status]}${s?.summary ? ` · ${s.summary}` : ""}${s?.error ? ` · ${s.error}` : ""}`}>
            <StatusIcon status={status} size={20} />
            <span className="sr-only">{def.label}: {STATUS_LABEL[status]}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** One column per stage, joined by lines, each with its job card: what it did, or why it failed. */
function PipelineGraph({ run, now }: { run: PipelineRun; now: number }) {
  return (
    <div className="pipeline">
      {run.error && <p className={`alert ${run.status === "failed" ? "alert-bad" : "alert-warn"}`}><Icon name="alertRound" size={18} /><span>{run.error}</span></p>}
      <ol className="pipeline-graph">
        {STAGES.map((def) => {
          const s = run.stages.find((x) => x.name === def.name) ?? { name: def.name, status: "pending" as StageStatus };
          const seconds = elapsed(s.started_at, s.finished_at, now);
          return (
            <li key={def.name} className={`stage-col st-${s.status}`}>
              <div className="stage-col-name">{def.label}</div>
              <div className="job">
                <div className="job-head">
                  <StatusIcon status={s.status} size={22} />
                  <span className="job-name">{def.label}</span>
                  <span className="job-time num">{seconds == null ? STATUS_LABEL[s.status] : runTime(seconds)}</span>
                </div>
                {s.summary && <p className="job-summary">{s.summary}</p>}
                {s.error && <p className="job-error">{s.error}</p>}
                {s.status === "skipped" && !s.summary && <p className="job-summary muted">{run.status === "failed" ? "Not run: an earlier stage failed." : "Not needed: the file has not changed."}</p>}
                {s.status === "canceled" && <p className="job-summary muted">Stopped before it finished.</p>}
                {s.facts && (
                  <dl className="job-facts">
                    {Object.entries(s.facts).map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}-v`}>{k === "url" ? <a href={String(v)} target="_blank" rel="noreferrer">open PDF</a> : String(v)}</dd>])}
                  </dl>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="tiny muted">GR {run.external_id} · {run.title}{run.finished_at ? ` · finished ${fmtDateTime(run.finished_at)}` : ""}</p>
    </div>
  );
}

function Queue({ queue, waiting, maxAttempts }: { queue: QueuedDocument[]; waiting: number; maxAttempts: number }) {
  return (
    <section className="card flush" aria-labelledby="queue-h">
      <div className="toolbar">
        <h2 id="queue-h">Up next</h2>
        <span className="tiny muted">Newest GRs first, then failed ones when their retry is due ({maxAttempts} tries at most, 10 and 20 minutes apart).</span>
      </div>
      {!queue.length ? <div className="state"><span className="muted">The queue is empty.</span></div> : (
        <div className="table-scroll">
          <table className="data">
            <thead><tr><th scope="col">GR</th><th scope="col">State</th><th scope="col">Last error</th></tr></thead>
            <tbody>
              {queue.map((q) => (
                <tr key={q.doc_id}>
                  <td><div className="gr-title">{q.title_en || q.title}</div><div className="gr-meta num">{q.external_id}</div></td>
                  <td className="nowrap">{q.index_status === "waiting"
                    ? <><StatusIcon status="pending" size={16} /> Waiting</>
                    : <><StatusIcon status="failed" size={16} /> Retry {q.next_try ? `at ${fmtTime(q.next_try)}` : "soon"} · try {q.index_attempts + 1} of {maxAttempts}</>}</td>
                  <td className="small">{q.index_error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {waiting > queue.length && <div className="table-foot tiny muted">and {plural(waiting - queue.length, "more GR")} waiting</div>}
        </div>
      )}
    </section>
  );
}

export function StatusBadge({ status }: { status: RunStatus }) {
  return <span className={`ci-badge st-${status}`}><StatusIcon status={status} size={14} bare />{status === "skipped" ? "Unchanged" : STATUS_LABEL[status]}</span>;
}

/** GitLab-style status icon: a ring in the status colour with a glyph; running spins. */
export function StatusIcon({ status, size = 16, bare = false }: { status: StageStatus; size?: number; bare?: boolean }) {
  return (
    <svg className={`ci-icon st-${status}${bare ? " bare" : ""}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" className="ring" />
      {status === "passed" && <path d="M4.8 8.2l2.1 2.1 4.3-4.6" />}
      {status === "failed" && <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />}
      {status === "running" && <path className="spin" d="M8 3.5a4.5 4.5 0 0 1 4.5 4.5" />}
      {status === "pending" && <circle cx="8" cy="8" r="1.6" className="dot" />}
      {status === "skipped" && <path d="M5 5.5l2.5 2.5L5 10.5M8.5 5.5L11 8l-2.5 2.5" />}
      {status === "canceled" && <path d="M5 11l6-6" />}
    </svg>
  );
}

/** The time, updated every `ms` while it is not 0 (for the times of running stages). */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ms) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return now;
}
