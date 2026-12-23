import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { apiUrl, errorText } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { useConsole } from "./ConsoleContext";
import { count, fmtDateTime, fmtTime, plural } from "./format";
import { LinksCard } from "./Links";
import { loadAdminSession, SessionExpired } from "./session";
import { EmptyState, ErrorState, Kpi, SearchBox, Skeleton } from "./ui";

/** GET /api/admin/knowledge (knowledge/documents.py). */
type DocStatus = "waiting" | "processing" | "indexed" | "failed" | "removed";
interface LastCheck { at?: string; error?: string; dry_run?: boolean; found?: number; new?: number; changed?: number; skipped?: Record<string, number> }
interface SourceCount { source_id: string; name: string; enabled: boolean; outside?: boolean; checking?: boolean; last_run?: LastCheck | null; waiting: number; processing: number; indexed: number; failed: number; removed: number }
interface KbDocument {
  id: string; source_id: string; external_id: string; doc_type: string; title: string; title_en: string | null; lang: string | null;
  url: string | null; published_at: string | null; page_count: number | null; licence: string | null; status: DocStatus;
  index_error: string | null; index_attempts: number; indexed_at: string | null; removed_at: string | null; created_at: string;
  has_file: boolean; passages: number;
}
interface Overview { sources: SourceCount[]; documents: KbDocument[]; total: number; doc_types: string[] }

const PAGE = 50;
const STATUS: Record<DocStatus, { label: string; chip: string }> = {
  indexed: { label: "Indexed", chip: "chip-ok" }, waiting: { label: "Waiting", chip: "chip-neutral" },
  processing: { label: "Indexing", chip: "chip-navy" }, failed: { label: "Failed", chip: "chip-bad" }, removed: { label: "Removed", chip: "chip-warn" },
};
const FILTERS: { id: DocStatus | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "indexed", label: "Indexed" }, { id: "waiting", label: "Waiting" },
  { id: "processing", label: "Indexing" }, { id: "failed", label: "Failed" }, { id: "removed", label: "Removed" },
];
const KIND_LABEL: Record<string, string> = {
  circular: "Circular", notification: "Notification", gr: "GR", order: "Order", act: "Act", rule: "Rule", guideline: "Guideline", report: "Report", other: "Other",
  disclosure: "Disclosure", charter: "Citizen charter", decision: "Committee decision", agenda: "Committee agenda", project: "Project",
};

export function KnowledgePage() {
  useTitle("Knowledge · MahaSandesh admin");
  const { api, toast } = useConsole();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [source, setSource] = useState("");
  const [status, setStatus] = useState<DocStatus | "all">("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [uploading, setUploading] = useState(false);
  const [acting, setActing] = useState("");
  const [confirming, setConfirming] = useState("");

  const load = useCallback(async () => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (source) query.set("source", source);
    if (status !== "all") query.set("status", status);
    if (q.trim()) query.set("q", q.trim());
    try {
      setData(await api<Overview>(`/api/admin/knowledge?${query}`));
      setError(null);
      setAt(Date.now());
    } catch (err) {
      if (!(err instanceof SessionExpired)) setError(errorText(err));
    }
  }, [api, source, status, q, limit]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), q ? 300 : 0); // a pause while typing a search
    return () => window.clearTimeout(timer);
  }, [load, q]);
  const busy = !!data && (data.documents.some((d) => d.status === "waiting" || d.status === "processing") || data.sources.some((s) => s.checking));
  useEffect(() => {
    if (!data) return undefined;
    const timer = window.setTimeout(() => void load(), busy ? 5000 : 30000);
    return () => window.clearTimeout(timer);
  }, [data, busy, load]);

  async function act(doc: KbDocument, kind: "reindex" | "remove") {
    if (kind === "remove" && confirming !== doc.id) {
      setConfirming(doc.id);
      window.setTimeout(() => setConfirming((c) => (c === doc.id ? "" : c)), 6000);
      return;
    }
    setConfirming("");
    setActing(doc.id);
    try {
      if (kind === "remove") {
        const r = await api<{ passages: number }>(`/api/admin/knowledge/documents/${doc.id}/remove`, { method: "POST", body: {} });
        toast(`${doc.external_id} removed: ${plural(r.passages, "passage")} can no longer be found or cited.`);
      } else {
        await api(`/api/admin/pipeline/documents/${doc.id}/run`, { method: "POST", body: {} });
        toast(`${doc.external_id} is queued for indexing${doc.status === "removed" ? ", and will be back in the chat when it is done" : ""}.`);
      }
      await load();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not do that: ${errorText(err)}`);
    } finally {
      setActing("");
    }
  }

  async function runSource(s: SourceCount, kind: "check" | "on" | "off") {
    setActing(s.source_id);
    try {
      await api(`/api/admin/knowledge/sources/${s.source_id}${kind === "check" ? "/check" : ""}`, { method: "POST", body: kind === "check" ? {} : { enabled: kind === "on" } });
      toast(kind === "off" ? `${s.name} is off. What is already indexed stays in the chat.`
        : kind === "on" ? `${s.name} is on. Its new documents are being found and indexed.`
          : s.enabled ? `Checking ${s.name} for new documents.` : `Counting what ${s.name} would add. Nothing is loaded while it is off.`);
      await load();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not do that: ${errorText(err)}`);
    } finally {
      setActing("");
    }
  }

  const totals = (data?.sources ?? []).reduce((t, s) => ({
    indexed: t.indexed + s.indexed, waiting: t.waiting + s.waiting + s.processing, failed: t.failed + s.failed, removed: t.removed + s.removed,
  }), { indexed: 0, waiting: 0, failed: 0, removed: 0 });
  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>Knowledge</h1>
          <p className="sub muted"><Icon name="database" size={14} /><span>What the chat can cite, by source. Uploaded documents are indexed like GRs, usually within a minute or two. {at ? `Updated ${fmtTime(at, true)}` : ""}</span></p>
        </div>
        <div className="row-wrap gap-8">
          <button type="button" className="btn btn-primary" aria-expanded={uploading} onClick={() => setUploading((u) => !u)}><Icon name="plus" />Upload a document</button>
          <button type="button" className="btn" onClick={() => void load()}><Icon name="refresh" />Refresh</button>
        </div>
      </div>

      {uploading && <UploadCard kinds={data?.doc_types ?? Object.keys(KIND_LABEL)} onDone={() => { setUploading(false); setSource("admin-upload"); setStatus("all"); void load(); }} onCancel={() => setUploading(false)} />}

      {!data ? (
        <section className="card flush">{error ? <ErrorState title="Could not load the knowledge base" text={error} onRetry={() => void load()} /> : <Skeleton label="Loading documents…" />}</section>
      ) : (
        <>
          <div className="kpis kpis-4">
            <Kpi label="Indexed" icon="check" value={count(totals.indexed)} note="documents the chat can cite" />
            <Kpi label="Waiting or indexing" icon="clock" value={count(totals.waiting)} note="see Indexing for each run" />
            <Kpi label="Failed" icon="alertRound" value={count(totals.failed)} note={totals.failed ? "the error is on each row" : "none"} />
            <Kpi label="Removed" icon="x" value={count(totals.removed)} note="kept, but not searched or cited" />
          </div>
          <section className="card flush" aria-labelledby="src-h">
            <div className="toolbar"><h2 id="src-h">By source</h2><span className="tiny muted">A source that is on is checked once a day, and its new documents are indexed, which costs money for each page read. Checking one that is off only counts what it would add.</span></div>
            <div className="table-scroll">
              <table className="data">
                <thead><tr><th scope="col">Source</th><th scope="col" className="right">Indexed</th><th scope="col" className="right">Waiting</th><th scope="col" className="right">Indexing</th><th scope="col" className="right">Failed</th><th scope="col" className="right">Removed</th><th scope="col" /></tr></thead>
                <tbody>{data.sources.map((s) => (
                  <tr key={s.source_id}>
                    <td><strong>{s.name}</strong><div className="tiny muted">{s.source_id}{s.enabled ? "" : s.outside ? " · off" : " · paused"}</div>{s.outside && <LastCheckText source={s} />}</td>
                    <td className="right">{count(s.indexed)}</td><td className="right">{count(s.waiting)}</td><td className="right">{count(s.processing)}</td>
                    <td className="right">{count(s.failed)}</td><td className="right">{count(s.removed)}</td>
                    <td className="right">
                      <div className="row-wrap gap-8" style={{ justifyContent: "flex-end" }}>
                        {s.outside && (
                          <>
                            <label className="row-wrap gap-8 tiny"><input type="checkbox" className="switch" role="switch" aria-label={`${s.name}: on or off`} checked={s.enabled}
                              disabled={acting === s.source_id} onChange={(e) => void runSource(s, e.target.checked ? "on" : "off")} />{s.enabled ? "On" : "Off"}</label>
                            <button type="button" className="btn btn-sm" disabled={acting === s.source_id || s.checking} aria-busy={s.checking} aria-label={`Check ${s.name} now`} onClick={() => void runSource(s, "check")}>
                              <Icon name="refresh" size={14} />{s.checking ? "Checking…" : "Check now"}
                            </button>
                          </>
                        )}
                        <button type="button" className="btn btn-sm" aria-label={`Show documents of ${s.name}`} onClick={() => { setSource(s.source_id); setLimit(PAGE); }}>Show</button>
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>

          <LinksCard />

          <section className="card flush" aria-labelledby="docs-h">
            <div className="toolbar">
              <h2 id="docs-h">Documents</h2>
              <select className="select" aria-label="Source" value={source} onChange={(e) => { setSource(e.target.value); setLimit(PAGE); }}>
                <option value="">All sources</option>
                {data.sources.map((s) => <option key={s.source_id} value={s.source_id}>{s.name}</option>)}
              </select>
              <div className="seg" role="group" aria-label="Status">
                {FILTERS.map((f) => <button key={f.id} type="button" aria-pressed={status === f.id} onClick={() => { setStatus(f.id); setLimit(PAGE); }}>{f.label}</button>)}
              </div>
              <SearchBox label="Search documents" placeholder="Number or title" value={q} onChange={(v) => { setQ(v); setLimit(PAGE); }} />
            </div>
            {data.documents.length === 0 ? <EmptyState title="No documents" text={source || status !== "all" || q ? "Nothing matches these filters." : "Nothing is indexed yet."} onClear={source || status !== "all" || q ? () => { setSource(""); setStatus("all"); setQ(""); } : undefined} />
              : (
                <div className="table-scroll">
                  <table className="data kb-table">
                    <thead><tr><th scope="col">Document</th><th scope="col">Status</th><th scope="col" className="right">Passages</th><th scope="col">Added</th><th scope="col" className="right">Actions</th></tr></thead>
                    <tbody>{data.documents.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <div className="gr-title" lang={/[\u0900-\u097f]/.test(d.title_en || d.title) ? "mr" : undefined}>{d.title_en || d.title}</div>
                          <div className="tiny muted">{KIND_LABEL[d.doc_type] ?? d.doc_type} {d.external_id}{d.published_at ? ` · issued ${d.published_at}` : ""}{d.page_count ? ` · ${plural(d.page_count, "page")}` : ""}{d.licence ? ` · licence: ${d.licence}` : ""}</div>
                        </td>
                        <td>
                          <span className={`chip ${STATUS[d.status].chip}`}>{STATUS[d.status].label}</span>
                          {d.status === "failed" && d.index_error && <div className="tiny bad-text">{d.index_error}</div>}
                          {d.status === "removed" && d.removed_at && <div className="tiny muted">{fmtDateTime(d.removed_at)}</div>}
                          {d.status === "indexed" && d.indexed_at && <div className="tiny muted">{fmtDateTime(d.indexed_at)}</div>}
                        </td>
                        <td className="right">{count(d.passages)}</td>
                        <td className="nowrap tiny">{fmtDateTime(d.created_at)}</td>
                        <td className="right">
                          <div className="row-wrap gap-8" style={{ justifyContent: "flex-end" }}>
                            {d.has_file && d.status !== "removed" && <a className="btn btn-xs" href={apiUrl(`/api/kb/documents/${d.id}/file`)} target="_blank" rel="noopener"><Icon name="file" size={14} />PDF</a>}
                            <button type="button" className="btn btn-xs" disabled={acting === d.id || d.status === "processing"} onClick={() => void act(d, "reindex")}>
                              <Icon name="refresh" size={14} />{d.status === "removed" ? "Restore" : "Re-index"}
                            </button>
                            {d.status !== "removed" && (
                              <button type="button" className={`btn btn-xs ${confirming === d.id ? "btn-danger" : "btn-danger-line"}`} disabled={acting === d.id || d.status === "processing"} onClick={() => void act(d, "remove")}>
                                <Icon name="x" size={14} />{confirming === d.id ? "Remove from chat?" : "Remove"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            <div className="table-foot tiny muted row-wrap gap-12">
              <span>{data.documents.length > 0 && `Showing ${data.documents.length} of ${plural(data.total, "document")}`}</span>
              {data.total > data.documents.length && <button type="button" className="btn btn-sm" onClick={() => setLimit((l) => l + 100)}>Show more</button>}
              <span className="push">Remove takes a document's passages out of the search index, so the chat can no longer find or cite it; Restore indexes it again.</span>
            </div>
          </section>
        </>
      )}
    </main>
  );
}

/** What the last check of an outside source found, and what it left out and why. */
function LastCheckText({ source }: { source: SourceCount }) {
  const last = source.last_run;
  if (source.checking) return <div className="tiny muted">Checking now…</div>;
  if (!last?.at) return <div className="tiny muted">Never checked</div>;
  if (last.error) return <div className="tiny bad-text">Check failed {fmtDateTime(last.at)}: {last.error}</div>;
  const skipped = Object.entries(last.skipped ?? {});
  const found = last.dry_run ? `would add ${plural(last.new ?? 0, "document")} (counted only)` : `${count(last.found ?? 0)} found, ${count(last.new ?? 0)} new, ${count(last.changed ?? 0)} changed`;
  return (
    <div className="tiny muted">
      Checked {fmtDateTime(last.at)}: {found}
      {skipped.length > 0 && <div>Skipped: {skipped.map(([why, n]) => `${count(n)} ${why}`).join(" · ")}</div>}
    </div>
  );
}

function UploadCard({ kinds, onDone, onCancel }: { kinds: string[]; onDone: () => void; onCancel: () => void }) {
  const { toast } = useConsole();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("circular");
  const [licence, setLicence] = useState("");
  const [lang, setLang] = useState("mr");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [titleEn, setTitleEn] = useState("");
  const [issuer, setIssuer] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose a PDF file.");
    if (file.size > 50 * 1024 * 1024) return setError("The file is larger than 50 MB, the most the server accepts.");
    setBusy(true);
    setError("");
    const query = new URLSearchParams({ title, doc_type: kind, licence, lang });
    for (const [key, value] of [["external_id", number], ["published_at", date], ["title_en", titleEn], ["issuer", issuer]]) {
      if (value.trim()) query.set(key, value.trim());
    }
    try {
      const res = await fetch(apiUrl(`/api/admin/knowledge/upload?${query}`), {
        method: "POST", body: file,
        headers: { "Content-Type": "application/pdf", Authorization: `Bearer ${loadAdminSession()?.token ?? ""}` },
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; external_id?: string };
      if (res.status === 413) throw new Error("The file is too large for the server to accept.");
      if (!res.ok) throw new Error(data.error || `The upload failed (${res.status}).`);
      toast(`Uploaded as ${data.external_id}. It is queued for indexing.`);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="up-h">
      <h2 id="up-h" className="card-title"><Icon name="download" />Upload a document</h2>
      <p className="small muted">A circular, notification or other official PDF. Once indexed, the chat can cite it like a GR. Scanned pages are read with OCR (about $0.001 a page).</p>
      {error && <p className="alert alert-bad" role="alert"><Icon name="alertRound" />{error}</p>}
      <form className="stack gap-12" onSubmit={submit}>
        <label className="field"><span className="field-label">PDF file</span>
          <input type="file" accept="application/pdf,.pdf" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="field"><span className="field-label">Title, as on the document</span>
          <input className="input" required minLength={2} maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="row-wrap gap-12" style={{ alignItems: "flex-end" }}>
          <label className="field"><span className="field-label">Kind</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}</select>
          </label>
          <label className="field"><span className="field-label">Main language</span>
            <select className="select" value={lang} onChange={(e) => setLang(e.target.value)}><option value="mr">Marathi</option><option value="en">English</option><option value="hi">Hindi</option></select>
          </label>
          <label className="field"><span className="field-label">Its number (optional)</span>
            <input className="input" maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9._/\-]*" placeholder="e.g. WRD/2026/45" value={number} onChange={(e) => setNumber(e.target.value)} style={{ width: 200 }} />
          </label>
          <label className="field"><span className="field-label">Issued on (optional)</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />
          </label>
        </div>
        <label className="field"><span className="field-label">Licence: under what terms we may use it</span>
          <input className="input" required maxLength={500} placeholder="e.g. Government document, published on the department's website" value={licence} onChange={(e) => setLicence(e.target.value)} />
        </label>
        <div className="row-wrap gap-12">
          <label className="field" style={{ flex: 1, minWidth: 240 }}><span className="field-label">English title (optional)</span>
            <input className="input" maxLength={500} value={titleEn} onChange={(e) => setTitleEn(e.target.value)} />
          </label>
          <label className="field" style={{ flex: 1, minWidth: 240 }}><span className="field-label">Issued by (optional)</span>
            <input className="input" maxLength={200} placeholder="e.g. Water Resources Department" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
          </label>
        </div>
        <div className="row-wrap gap-8">
          <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}><Icon name="download" />Upload and index</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}
