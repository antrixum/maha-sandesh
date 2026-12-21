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
            <Kpi label="Questions today" icon="msg" value={count(data.today.questions)} note={`from ${count(data.today.people)} ${data.today.people === 1 ? "person" : "people"}`} />
            <Kpi label="Spent today" icon="chart" value={usd(data.today.spent)} note={`of ${usd(data.settings.daily_spend_usd)} a day`} />
            <Kpi label="No evidence found" icon="search" value={count(data.today.no_evidence)} note="answers that found nothing to cite" />
            <Kpi label="Failed today" icon="alertRound" value={count(data.today.errors)} note={data.today.questions ? `answers take ${(data.today.avg_ms / 1000).toFixed(1)} s on average` : "not counted against anyone"} />
          </div>
          <SettingsCard settings={data.settings} onSaved={(settings) => setData({ ...data, settings })} />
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
