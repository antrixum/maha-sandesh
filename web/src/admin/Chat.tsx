import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { errorText } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { useConsole } from "./ConsoleContext";
import { count, fmtDateTime, fmtTime } from "./format";
import { SessionExpired } from "./session";
import { ErrorState, Kpi, Skeleton } from "./ui";

/** GET /api/admin/chat (api/chat.js). */
export interface ChatSettings { enabled: boolean; daily_questions: number; daily_spend_usd: number }
interface ChatDay { day: string; questions: number; people: number; errors: number; spent: number }
interface ChatOverview {
  settings: ChatSettings;
  knowledge_ready: boolean;
  today: { questions: number; people: number; errors: number; no_evidence: number; spent: number; avg_ms: number };
  days: ChatDay[];
  resets_at: string;
}

const usd = (n: number) => (n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);

export function ChatPage() {
  useTitle("Chat · MahaSandesh admin");
  const { api } = useConsole();
  const [data, setData] = useState<ChatOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<ChatOverview>("/api/admin/chat"));
      setError(null);
      setAt(Date.now());
    } catch (err) {
      if (!(err instanceof SessionExpired)) setError(errorText(err));
    }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>Chat</h1>
          <p className="sub muted"><Icon name="msg" size={14} /><span>Questions people ask about GRs, with cited answers. Days run midnight to midnight IST. {at ? `Updated ${fmtTime(at, true)}` : ""}</span></p>
        </div>
        <button type="button" className="btn" onClick={() => void load()}><Icon name="refresh" />Refresh</button>
      </div>
      {!data ? (
        <section className="card flush">{error ? <ErrorState title="Chat figures could not be loaded" text={error} onRetry={() => void load()} /> : <Skeleton label="Loading the chat…" />}</section>
      ) : (
        <>
          {!data.knowledge_ready && <p className="alert alert-bad" role="alert"><Icon name="alertRound" />The API has no KNOWLEDGE_URL or KNOWLEDGE_API_KEY, so nobody can ask questions.</p>}
          {data.knowledge_ready && !data.settings.enabled && <p className="alert alert-warn" role="status"><Icon name="pause" />The chat is switched off. People see a message saying so.</p>}
          {data.today.spent >= data.settings.daily_spend_usd && <p className="alert alert-warn" role="status"><Icon name="alert" />Today's spend limit is reached: nobody can ask until midnight IST, unless you raise it.</p>}
          <div className="kpis kpis-4">
            <Kpi label="Questions today" icon="msg" value={count(data.today.questions)} note={`from ${count(data.today.people)} ${data.today.people === 1 ? "person" : "people"}${data.today.questions ? ` · ${(data.today.avg_ms / 1000).toFixed(1)} s an answer` : ""}`} />
            <Kpi label="Spent today" icon="chart" value={usd(data.today.spent)} note={`of ${usd(data.settings.daily_spend_usd)} a day`} />
            <Kpi label="No evidence found" icon="search" value={count(data.today.no_evidence)} note="answers that found nothing to cite" />
            <Kpi label="Failed today" icon="alertRound" value={count(data.today.errors)} note="not counted against anyone's questions" />
          </div>
          <SettingsCard settings={data.settings} onSaved={(settings) => setData({ ...data, settings })} />
          <FeedbackSection />
          <section className="card flush" aria-labelledby="days-h">
            <div className="toolbar"><h2 id="days-h">Last 14 days</h2></div>
            {data.days.length ? (
              <div className="table-scroll">
                <table className="data">
                  <thead><tr><th scope="col">Day</th><th scope="col" className="right">Questions</th><th scope="col" className="right">People</th><th scope="col" className="right">Failed</th><th scope="col" className="right">Spent</th></tr></thead>
                  <tbody>{data.days.map((d) => (
                    <tr key={d.day}><td>{d.day}</td><td className="right">{count(d.questions)}</td><td className="right">{count(d.people)}</td><td className="right">{count(d.errors)}</td><td className="right">{usd(d.spent)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="small muted" style={{ padding: "0 20px 16px" }}>No questions yet.</p>}
            <div className="table-foot tiny muted">Limits start again at {fmtDateTime(data.resets_at)}.</div>
          </section>
        </>
      )}
    </main>
  );
}

function SettingsCard({ settings, onSaved }: { settings: ChatSettings; onSaved: (s: ChatSettings) => void }) {
  const { api, toast } = useConsole();
  const [questions, setQuestions] = useState(String(settings.daily_questions));
  const [spend, setSpend] = useState(String(settings.daily_spend_usd));
  const [busy, setBusy] = useState(false);

  async function save(change: Partial<ChatSettings>, done: string) {
    setBusy(true);
    try {
      const result = await api<{ settings: ChatSettings }>("/api/admin/chat/settings", { method: "POST", body: change });
      onSaved(result.settings);
      setQuestions(String(result.settings.daily_questions));
      setSpend(String(result.settings.daily_spend_usd));
      toast(done);
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not save: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save({ daily_questions: Number(questions), daily_spend_usd: Number(spend) }, "Limits saved. They apply to the next question.");
  };

  return (
    <section className="card" aria-labelledby="chat-set-h">
      <h2 id="chat-set-h" className="card-title"><Icon name="shield" />Access and limits</h2>
      <label className="auto-row" style={{ marginBottom: 16 }}>
        <input type="checkbox" className="switch" role="switch" checked={settings.enabled} disabled={busy}
          onChange={(e) => void save({ enabled: e.target.checked }, e.target.checked ? "The chat is on." : "The chat is off.")} />
        <span className="stack">
          <strong>Chat open to every signed-in user</strong>
          <span className="small muted">Off: people see that the chat is switched off, and no question reaches the AI.</span>
        </span>
        <span className={`chip ${settings.enabled ? "chip-ok" : "chip-neutral"} push`}>{settings.enabled ? "On" : "Off"}</span>
      </label>
      <form className="row-wrap gap-12" style={{ alignItems: "flex-end" }} onSubmit={submit}>
        <label className="field"><span className="field-label">Questions a day, per person</span>
          <input className="input" type="number" min={0} max={1000} step={1} required value={questions} onChange={(e) => setQuestions(e.target.value)} style={{ width: 160 }} />
        </label>
        <label className="field"><span className="field-label">Spend a day, all answers (USD)</span>
          <input className="input" type="number" min={0} max={1000} step={0.5} required value={spend} onChange={(e) => setSpend(e.target.value)} style={{ width: 160 }} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}><Icon name="check" />Save limits</button>
      </form>
      <p className="tiny muted" style={{ marginTop: 10 }}>An answer costs about $0.01 to $0.02. Failed answers count toward the spend but not toward the person's questions.</p>
    </section>
  );
}

// ---- answer feedback (C.16) ----

type Rating = "helpful" | "wrong" | "missing";
interface Source { n: number; gr_number: string; doc_type?: string; title: string; title_en: string | null; page_from: number; page_to: number; section: string | null; text: string }
interface FeedbackItem {
  message_id: string; rating: Rating; comment: string | null; updated_at: string; reviewed_at: string | null;
  question: string | null; answered_at: string;
  answer: { status: string; lang: string; note: string | null; claims: { text: string; sources: number[] }[]; sources: Source[] };
  asked: string | null; found_grs: string[] | null; status: string | null; models: Record<string, number> | null;
  cost_usd: number | null; latency_ms: number | null; rewritten: boolean | null; dropped: number | null; test_id: number | null;
}
interface FeedbackList { feedback: FeedbackItem[]; counts: { rating: Rating; n: number; open: number }[] }

const RATING: Record<Rating, { label: string; chip: string }> = {
  wrong: { label: "Wrong", chip: "chip-bad" }, missing: { label: "Missing something", chip: "chip-warn" }, helpful: { label: "Helpful", chip: "chip-ok" },
};
const FEEDBACK_FILTERS: { id: string; label: string; query: string; rating?: Rating; open?: boolean }[] = [
  { id: "open", label: "To review", query: "open=1", open: true },
  { id: "wrong", label: "Wrong", query: "rating=wrong", rating: "wrong" },
  { id: "missing", label: "Missing something", query: "rating=missing", rating: "missing" },
  { id: "helpful", label: "Helpful", query: "rating=helpful", rating: "helpful" },
  { id: "all", label: "All", query: "" },
];

function FeedbackSection() {
  const { api, toast } = useConsole();
  const [filter, setFilter] = useState("open");
  const [data, setData] = useState<FeedbackList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const f = FEEDBACK_FILTERS.find((x) => x.id === filter)!;
    try {
      setData(await api<FeedbackList>(`/api/admin/chat/feedback?limit=100${f.query ? `&${f.query}` : ""}`));
      setError(null);
    } catch (err) {
      if (!(err instanceof SessionExpired)) setError(errorText(err));
    }
  }, [api, filter]);
  useEffect(() => { void load(); }, [load]);

  async function reviewed(item: FeedbackItem, value: boolean) {
    try {
      await api(`/api/admin/chat/feedback/${item.message_id}/reviewed`, { method: "POST", body: { reviewed: value } });
      toast(value ? "Marked as reviewed." : "Back in the list to review.");
      void load();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not save: ${errorText(err)}`);
    }
  }

  const count = (f: (typeof FEEDBACK_FILTERS)[number]) => {
    if (!data) return null;
    if (f.open) return data.counts.reduce((n, c) => n + c.open, 0);
    if (f.rating) return data.counts.find((c) => c.rating === f.rating)?.n ?? 0;
    return data.counts.reduce((n, c) => n + c.n, 0);
  };
  return (
    <section className="card flush" aria-labelledby="fb-h">
      <div className="toolbar">
        <h2 id="fb-h">Answer feedback</h2>
        <div className="seg" role="group" aria-label="Show feedback">
          {FEEDBACK_FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}{count(f) !== null && <span className="count"> {count(f)}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm push" onClick={() => void load()}><Icon name="refresh" />Refresh</button>
      </div>
      {!data ? (error ? <ErrorState title="Feedback could not be loaded" text={error} onRetry={() => void load()} /> : <Skeleton label="Loading feedback…" />)
        : data.feedback.length === 0 ? <p className="small muted" style={{ padding: "0 20px 16px" }}>{filter === "open" ? "Nothing to review." : "No feedback of this kind yet."}</p>
        : <div className="fb-list">{data.feedback.map((f) => <FeedbackCard key={f.message_id} item={f} onReviewed={(v) => void reviewed(f, v)} onAdded={() => void load()} />)}</div>}
      <div className="table-foot tiny muted">People rate answers on the chat page. "Add to test set" puts the question into the scored test set (knowledge/evals/run.py --with-added).</div>
    </section>
  );
}

function FeedbackCard({ item: f, onReviewed, onAdded }: { item: FeedbackItem; onReviewed: (v: boolean) => void; onAdded: () => void }) {
  const [adding, setAdding] = useState(false);
  const label = (s: Source) => `${s.doc_type && s.doc_type !== "gr" ? s.doc_type : "GR"} ${s.gr_number}, p. ${s.page_from}${s.page_to > s.page_from ? `-${s.page_to}` : ""}${s.section ? `, ${s.section}` : ""}`;
  return (
    <article className="fb-card">
      <div className="row-wrap gap-8">
        <span className={`chip ${RATING[f.rating].chip}`}>{RATING[f.rating].label}</span>
        <span className="tiny muted">{fmtDateTime(f.updated_at)}</span>
        {f.reviewed_at && <span className="chip chip-neutral">Reviewed</span>}
        {f.test_id && <span className="chip chip-navy">In the test set (#{f.test_id})</span>}
        <span className="push row-wrap gap-8">
          {!f.test_id && <button type="button" className="btn btn-sm" onClick={() => setAdding((a) => !a)}><Icon name="plus" />Add to test set</button>}
          <button type="button" className="btn btn-sm" onClick={() => onReviewed(!f.reviewed_at)}><Icon name="check" />{f.reviewed_at ? "Review again" : "Mark reviewed"}</button>
        </span>
      </div>
      <p className="fb-q"><strong>Question:</strong> {f.question ?? <span className="muted">(not kept)</span>}</p>
      {f.asked && f.asked !== f.question && <p className="tiny muted">Searched as: {f.asked}</p>}
      {f.comment && <p className="fb-comment">“{f.comment}”</p>}
      <details>
        <summary className="small">Answer ({f.answer.status.replace("_", " ")}) and {f.answer.sources.length} source{f.answer.sources.length === 1 ? "" : "s"}</summary>
        <ul className="fb-claims">{f.answer.claims.map((c, i) => <li key={i}>{c.text} <span className="tiny muted">[{c.sources.join(", ")}]</span></li>)}</ul>
        {f.answer.note && <p className="small muted">{f.answer.note}</p>}
        <ol className="fb-sources">{f.answer.sources.map((s) => (
          <li key={s.n}><strong>[{s.n}] {label(s)}</strong> · {s.title_en || s.title}<blockquote>{s.text}</blockquote></li>
        ))}</ol>
        <p className="tiny muted">
          GRs found: {(f.found_grs ?? []).join(", ") || "none"} · {f.models ? Object.entries(f.models).map(([m, n]) => `${m} ×${n}`).join(", ") : "models not recorded"}
          {f.cost_usd != null ? ` · $${f.cost_usd.toFixed(4)}` : ""}{f.latency_ms != null ? ` · ${(f.latency_ms / 1000).toFixed(1)} s` : ""}
          {f.rewritten ? " · rewritten once" : ""}{f.dropped ? ` · ${f.dropped} claim(s) left out` : ""}
        </p>
      </details>
      {adding && <AddToTests item={f} onDone={() => { setAdding(false); onAdded(); }} />}
    </article>
  );
}

function AddToTests({ item, onDone }: { item: FeedbackItem; onDone: () => void }) {
  const { api, toast } = useConsole();
  const cited = [...new Set([...item.answer.sources.map((s) => s.gr_number), ...(item.found_grs ?? [])])].filter((g) => /^\d{18}$/.test(g));
  const [question, setQuestion] = useState(item.asked || item.question || "");
  const [lang, setLang] = useState(item.answer.lang === "mr" ? "mr" : "en");
  const [gr, setGr] = useState(cited[0] ?? "");
  const [facts, setFacts] = useState("");
  const [note, setNote] = useState(item.comment ?? "");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ test_id: number }>(`/api/admin/chat/feedback/${item.message_id}/test-set`, {
        method: "POST", body: { question, lang, gr: gr.trim() || null, facts: facts.split(",").map((x) => x.trim()).filter(Boolean), note },
      });
      toast(`Added to the test set as #${r.test_id}.`);
      onDone();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not add it: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="fb-add stack gap-8" onSubmit={submit}>
      <label className="field"><span className="field-label">Question</span>
        <textarea className="input" rows={2} required minLength={2} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <div className="row-wrap gap-12" style={{ alignItems: "flex-end" }}>
        <label className="field"><span className="field-label">Language</span>
          <select className="select" value={lang} onChange={(e) => setLang(e.target.value)}><option value="en">English</option><option value="mr">Marathi</option></select>
        </label>
        <label className="field"><span className="field-label">GR that answers it (empty: no GR does)</span>
          <input className="input" list={`grs-${item.message_id}`} inputMode="numeric" pattern="\d{18}" value={gr} onChange={(e) => setGr(e.target.value)} style={{ width: 230 }} />
          <datalist id={`grs-${item.message_id}`}>{cited.map((g) => <option key={g} value={g} />)}</datalist>
        </label>
        <label className="field" style={{ flex: 1, minWidth: 200 }}><span className="field-label">Facts a right answer contains (comma-separated)</span>
          <input className="input" value={facts} onChange={(e) => setFacts(e.target.value)} placeholder="e.g. 60 lakh, 2027" />
        </label>
      </div>
      <label className="field"><span className="field-label">Note</span>
        <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row-wrap gap-8"><button type="submit" className="btn btn-primary btn-sm" disabled={busy} aria-busy={busy}>Add to test set</button></div>
    </form>
  );
}
