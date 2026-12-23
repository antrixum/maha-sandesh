import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import {
  ask, EXAMPLES, hasDevanagari, pagesText, PMC_EXAMPLES, sourceKind, sourceLabel, sourceLink, STEP_TEXT,
  type ChatAnswer, type ChatMessage, type ChatSource, type ChatStatus, type Conversation, type Rating, type Step,
} from "./chatApi";
import { unitName, useOrganisations, type Organisation } from "./departments";
import { ASK_DRAFT_KEY, Landing } from "./Landing";
import { usePortal } from "./PortalContext";

const QUESTION_MAX = 1000;
const CAVEAT = {
  en: "Check the document itself before official use. A newer one may have changed this: Ask does not yet know which documents replace others.",
  mr: "अधिकृत वापरापूर्वी मूळ दस्तऐवज तपासा. नंतरच्या दस्तऐवजाने यात बदल झालेला असू शकतो: कोणता दस्तऐवज कोणता बदलतो हे Ask ला अजून माहीत नाही.",
};

export function Chat() {
  const { session } = usePortal();
  useTitle("Ask · MahaSandesh");
  if (!session) return <Landing />;
  return <ChatApp token={session.token} />;
}

interface Pending { question: string; step: Step | null; started: boolean }

function ChatApp({ token }: { token: string }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authed, signOut, toast, confirm } = usePortal();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [listError, setListError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [scope, setScope] = useState<string | null>(null); // where to search; kept with each conversation
  const orgs = useOrganisations();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [viewing, setViewing] = useState<{ source: ChatSource; lang: string } | null>(null);
  const streamed = useRef<string | null>(null); // a conversation whose messages came from the stream
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const loadList = useCallback(async () => {
    try {
      setConversations((await authed<{ conversations: Conversation[] }>("/api/chat/conversations")).conversations);
      setListError("");
    } catch (err) {
      setListError(errorText(err));
    }
  }, [authed]);
  const loadStatus = useCallback(async () => {
    try {
      setStatus(await authed<ChatStatus>("/api/chat/status"));
    } catch {
      setStatus(null);
    }
  }, [authed]);
  useEffect(() => { void loadList(); void loadStatus(); }, [loadList, loadStatus]);
  useEffect(() => { // a question typed on the landing page before signing in
    const draft = sessionStorage.getItem(ASK_DRAFT_KEY);
    if (!draft) return;
    sessionStorage.removeItem(ASK_DRAFT_KEY);
    setText(draft);
    input.current?.focus();
  }, []);

  useEffect(() => {
    setHistoryOpen(false);
    setError("");
    if (!id) { setMessages([]); setLoadError(""); setScope(null); return undefined; }
    if (streamed.current === id) return undefined; // already shown as it was answered
    streamed.current = null;
    let stale = false;
    setLoading(true);
    setMessages([]);
    setLoadError("");
    authed<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/chat/conversations/${id}`)
      .then((data) => { if (!stale) { setMessages(data.messages); setScope(data.conversation.scope ?? null); } })
      .catch((err) => { if (!stale) setLoadError(err instanceof ApiError && err.status === 404 ? "This conversation was not found. It may have been deleted." : errorText(err)); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [id, authed]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length, pending?.step, pending?.question]);

  async function send(question: string, everyone = false) {
    const q = question.trim();
    if (pending || q.length < 2) return;
    setError("");
    setPending({ question: q, step: null, started: false });
    setText("");
    const before = messages;
    try {
      await ask(token, { question: q, scope, ...(everyone ? { everyone } : {}), ...(id ? { conversation_id: id } : {}) }, (event) => {
        if (event.type === "start") {
          setStatus((s) => (s ? { ...s, left: event.left, used: s.used + 1 } : s));
          setPending((p) => p && { ...p, started: true });
          if (!id) {
            streamed.current = event.conversation.id;
            setConversations((list) => [event.conversation, ...(list ?? [])]);
            navigate(`/chat/${event.conversation.id}`);
          }
          setMessages((m) => [...m, event.question]);
        } else if (event.type === "step") {
          setPending((p) => p && { ...p, step: event.step });
        } else if (event.type === "answer") {
          setMessages((m) => [...m, event.message]);
          setConversations((list) => {
            const current = list?.find((c) => c.id === (id ?? streamed.current));
            return current ? [{ ...current, updated_at: new Date().toISOString() }, ...(list ?? []).filter((c) => c !== current)] : list;
          });
        } else {
          setError(event.error);
          setText(q);
          setMessages(before);
          setStatus((s) => (s ? { ...s, left: s.left + 1, used: Math.max(0, s.used - 1) } : s));
          if (event.conversation_deleted) {
            setConversations((list) => (list ?? []).filter((c) => c.id !== streamed.current));
            navigate("/", { replace: true });
          }
        }
      });
    } catch (err) {
      setText(q);
      if (err instanceof ApiError && err.status === 401) return signOut("/sign-in", "Please sign in again.");
      setError(errorText(err));
    } finally {
      setPending(null);
      void loadStatus(); // the server's count, now that the question is recorded
      input.current?.focus();
    }
  }

  async function remove(c: Conversation) {
    if (!(await confirm("Delete this conversation?", `“${c.title}” and its answers will be deleted for good.`, "Delete"))) return;
    try {
      await authed(`/api/chat/conversations/${c.id}`, { method: "DELETE" });
      setConversations((list) => (list ?? []).filter((x) => x.id !== c.id));
      toast("Conversation deleted.");
      if (c.id === id) navigate("/");
    } catch (err) {
      toast(`Could not delete it: ${errorText(err)}`);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(text);
    }
  };

  const blocked = status && !status.available ? status.message : null;
  const current = conversations?.find((c) => c.id === id);
  return (
    <div className="chat">
      <aside className={`chat-side panel${historyOpen ? " open" : ""}`} aria-label="Your conversations">
        <div className="chat-side-head">
          <Link className="btn btn-primary btn-block" to="/" onClick={(e) => { if (pending) { e.preventDefault(); toast("Wait for the answer first."); return; } setHistoryOpen(false); }}><Icon name="plus" />New question</Link>
        </div>
        <h2 className="chat-side-title">History</h2>
        {conversations === null ? <p className="small muted chat-side-note">{listError || "Loading…"}</p>
          : conversations.length === 0 ? <p className="small muted chat-side-note">Your questions will appear here.</p>
          : (
            <ul className="chat-list">
              {conversations.map((c) => (
                <li key={c.id} className={c.id === id ? "current" : undefined}>
                  <Link to={`/chat/${c.id}`} onClick={(e) => { if (pending) { e.preventDefault(); toast("Wait for the answer first."); } }} lang={hasDevanagari(c.title) ? "mr" : undefined} aria-current={c.id === id ? "page" : undefined}>{c.title}</Link>
                  <button type="button" className="btn btn-icon btn-sm" aria-label={`Delete “${c.title}”`} onClick={() => void remove(c)}><Icon name="x" size={16} /></button>
                </li>
              ))}
            </ul>
          )}
      </aside>

      <section className="chat-main" aria-label="Conversation">
        <div className="chat-top">
          <button type="button" className="btn btn-sm chat-history-btn" aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)}><Icon name="list" />History</button>
          <h1 className="chat-title" lang={current && hasDevanagari(current.title) ? "mr" : undefined}>{id ? current?.title ?? "Conversation" : "Ask"}</h1>
          {status && <span className="small muted chat-left">{status.left} of {status.limit} questions left today</span>}
        </div>

        <div className="chat-thread" aria-live="polite">
          {!id && !pending && <Welcome orgs={orgs} scope={scope} onPick={(q) => { setText(q); input.current?.focus(); }} />}
          {loading && <p className="muted small">Loading the conversation…</p>}
          {loadError && <p className="notice notice-bad" role="alert"><Icon name="alertRound" />{loadError}</p>}
          {messages.map((m, i) => (m.role === "user"
            ? <div key={m.id} className="chat-q" lang={hasDevanagari(m.text) ? "mr" : undefined}>{m.text}</div>
            : <Answer key={m.id} message={m} orgs={orgs} onCite={(source, lang) => setViewing({ source, lang })}
                onEveryone={i === messages.length - 1 && !pending && !blocked && messages[i - 1]?.role === "user" ? () => void send(messages[i - 1].text, true) : undefined} />))}
          {pending && (
            <>
              {!pending.started && <div className="chat-q" lang={hasDevanagari(pending.question) ? "mr" : undefined}>{pending.question}</div>}
              <div className="chat-working" role="status"><span className="spinner" aria-hidden="true" />{pending.step ? STEP_TEXT[pending.step] : "Sending your question…"}</div>
            </>
          )}
          <div ref={end} />
        </div>

        <form className="chat-compose" onSubmit={submit}>
          {error && <p className="notice notice-bad" role="alert"><Icon name="alertRound" /><span>{error}</span></p>}
          {blocked && !error && <p className="notice notice-warn" role="status"><Icon name="clock" /><span>{blocked}</span></p>}
          {orgs && orgs.length > 0 && <ScopePicker orgs={orgs} value={scope} onChange={setScope} disabled={!!pending} />}
          <div className="chat-compose-row">
            <label className="sr-only" htmlFor="chat-q">{id ? "Ask a follow-up question" : "Your question"}</label>
            <textarea id="chat-q" ref={input} className="input chat-input" rows={2} maxLength={QUESTION_MAX} value={text}
              placeholder={id ? "Ask a follow-up question…" : "Ask a question, in English or मराठी…"}
              lang={hasDevanagari(text) ? "mr" : undefined}
              disabled={!!pending} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
            <button type="submit" className="btn btn-primary btn-lg" disabled={!!pending || text.trim().length < 2 || !!blocked} aria-busy={!!pending}>
              <Icon name="arrow" />Ask
            </button>
          </div>
          <p className="tiny muted">Answers cite the documents and pages they come from. Check the source before official use.</p>
        </form>
      </section>

      {viewing && <SourceViewer source={viewing.source} lang={viewing.lang} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** Where to search: everything, one organisation, or one of its departments. */
function ScopePicker({ orgs, value, onChange, disabled }: { orgs: Organisation[]; value: string | null; onChange: (scope: string | null) => void; disabled: boolean }) {
  return (
    <div className="chat-scope">
      <label className="small" htmlFor="chat-scope">Search in <span lang="mr" className="muted">(कुठे शोधायचे)</span></label>
      <select id="chat-scope" className="input" value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">All sources (सर्व स्रोत)</option>
        {orgs.map((o) => (
          <optgroup key={o.id} label={o.name}>
            <option value={o.id}>All of {o.name}{o.name_mr ? ` (${o.name_mr})` : ""}</option>
            {o.departments.map((d) => <option key={d.id} value={d.id}>{d.name}{d.name_mr ? ` (${d.name_mr})` : ""}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

function Welcome({ orgs, scope, onPick }: { orgs: Organisation[] | null; scope: string | null; onPick: (q: string) => void }) {
  const city = orgs?.find((o) => o.id === "pmc");
  return (
    <div className="chat-welcome">
      <p className="page-lead">Ask a question in English or Marathi. The answer is written only from official documents: Maharashtra Government Resolutions (GRs), Acts and rules{city ? `, and the circulars, charters and reports of ${city.name}` : ""}. Each statement cites the document and page it comes from. You can ask follow-up questions.</p>
      {city && <Examples title={`About ${city.name}:`} items={PMC_EXAMPLES} onPick={onPick} />}
      {!scope && <Examples title={city ? "About the State's GRs:" : "For example:"} items={EXAMPLES} onPick={onPick} />}
      <p className="tiny muted">Ask knows the GRs published since early December 2026{city ? ` and the first set of ${city.name}'s documents` : ""}; more are being added.</p>
    </div>
  );
}

function Examples({ title, items, onPick }: { title: string; items: readonly { lang: string; q: string }[]; onPick: (q: string) => void }) {
  return (
    <>
      <p className="small muted">{title}</p>
      <ul className="chat-examples">
        {items.map((e) => <li key={e.q}><button type="button" className="link-btn" lang={e.lang} onClick={() => onPick(e.q)}>{e.q}</button></li>)}
      </ul>
    </>
  );
}

const WORDS = {
  en: { only: (n: string) => `Searched only in ${n}`, first: (n: string) => `Prioritised for ${n}`, everyone: "Search all departments",
    concerns: "Departments concerned", related: "They work with", for: "for" },
  mr: { only: (n: string) => `फक्त येथे शोधले: ${n}`, first: (n: string) => `${n} साठी प्राधान्य दिले`, everyone: "सर्व विभागांमध्ये शोधा",
    concerns: "संबंधित विभाग", related: "यांच्यासोबत काम करतात", for: "यासाठी" },
};

function Answer({ message, orgs, onCite, onEveryone }: {
  message: ChatMessage; orgs: Organisation[] | null; onCite: (s: ChatSource, lang: string) => void; onEveryone?: () => void;
}) {
  const a = message.answer as ChatAnswer;
  const bySource = new Map(a.sources.map((s) => [s.n, s]));
  const lang = a.lang === "mr" ? "mr" : "en";
  const w = WORDS[lang];
  const named = (d: { name: string; name_mr: string | null }) => (lang === "mr" && d.name_mr) || d.name;
  const scoped = unitName(a.scope, orgs, lang);
  const own = (a.departments ?? []).filter((d) => !d.related);
  const near = (a.departments ?? []).filter((d) => d.related);
  return (
    <article className="chat-a panel" lang={lang}>
      {(scoped || a.personal) && (
        <p className="tiny muted chat-basis">
          {scoped ? <span>{w.only(scoped)}</span> : a.personal && (
            <>
              <span>{w.first(named(a.personal))}</span>
              {onEveryone && <button type="button" className="link-btn" onClick={onEveryone}>{w.everyone}</button>}
            </>
          )}
        </p>
      )}
      {a.claims.length > 0 && (
        <ul className="claims">
          {a.claims.map((c, i) => (
            <li key={i}>
              {c.text}{" "}
              {c.sources.map((n) => {
                const s = bySource.get(n);
                return s ? <button key={n} type="button" className="cite" title={`${sourceLabel(s)}, ${pagesText(s)}`} onClick={() => onCite(s, lang)}>{n}</button> : null;
              })}
            </li>
          ))}
        </ul>
      )}
      {a.note && <p className={`notice ${a.status === "no_evidence" ? "notice-info" : "notice-warn"}`}><Icon name="info" /><span>{a.note}</span></p>}
      {a.sources.length > 0 && (
        <div className="sources" lang="en">
          <h3 className="sources-title">Sources</h3>
          <ol className="source-list">
            {a.sources.map((s) => (
              <li key={s.n}>
                <button type="button" className="source-btn" onClick={() => onCite(s, lang)}>
                  <span className="cite" aria-hidden="true">{s.n}</span>
                  <span className="source-text">
                    <span className="source-name" lang={hasDevanagari(s.title_en || s.title) ? "mr" : undefined}>{s.title_en || s.title}</span>
                    <span className="tiny muted"><span className="kind">{sourceKind(s)}</span>{" "}{sourceLabel(s) === sourceKind(s) ? "" : `${s.gr_number} · `}{pagesText(s)}{s.section ? ` · ${s.section}` : ""}{s.published_at ? ` · issued ${s.published_at}` : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {own.length > 0 && (
        <div className="chat-depts small">
          <p><strong>{w.concerns}:</strong> {own.map(named).join(", ")}</p>
          {near.length > 0 && <p className="muted"><strong>{w.related}:</strong></p>}
          {near.length > 0 && <ul>{near.map((d) => <li key={d.id} className="muted">{named(d)}{d.reason ? <span lang="en">: {d.reason}</span> : null}</li>)}</ul>}
        </div>
      )}
      {a.status !== "no_evidence" && <p className="tiny muted caveat"><Icon name="alert" size={14} /><span>{CAVEAT[lang]}</span></p>}
      <Feedback message={message} />
    </article>
  );
}

const RATINGS: { id: Rating; label: string }[] = [
  { id: "helpful", label: "Helpful" }, { id: "wrong", label: "Wrong" }, { id: "missing", label: "Missing something" },
];

/** Helpful / Wrong / Missing something, with a comment (C.16). Read by the team on the admin Chat page. */
function Feedback({ message }: { message: ChatMessage }) {
  const { authed, toast } = usePortal();
  const [saved, setSaved] = useState(message.feedback ?? null);
  const [choice, setChoice] = useState<Rating | null>(null); // chosen, comment not sent yet
  const [comment, setComment] = useState(message.feedback?.comment ?? "");
  const [busy, setBusy] = useState(false);

  async function save(rating: Rating | null, text: string) {
    setBusy(true);
    try {
      const data = await authed<{ feedback: ChatMessage["feedback"] }>(`/api/chat/messages/${message.id}/feedback`, { method: "POST", body: { rating, comment: text } });
      setSaved(data.feedback ?? null);
      setChoice(null);
      toast(rating ? "Thank you. Your feedback helps us correct the chat." : "Feedback removed.");
    } catch (err) {
      toast(`Could not save it: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }
  const pick = (r: Rating) => {
    if (saved?.rating === r && !choice) return void save(null, "");
    if (r === "helpful") return void save(r, "");
    setChoice(r);
  };
  const shown = choice ?? saved?.rating ?? null;
  return (
    <div className="feedback" lang="en">
      <div className="feedback-row">
        <span className="tiny muted">Was this answer right?</span>
        {RATINGS.map((r) => (
          <button key={r.id} type="button" className={`btn btn-sm${shown === r.id ? " on" : ""}`} aria-pressed={shown === r.id} disabled={busy} onClick={() => pick(r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      {choice && (
        <form className="feedback-form" onSubmit={(e) => { e.preventDefault(); void save(choice, comment.trim()); }}>
          <label className="small" htmlFor={`fb-${message.id}`}>{choice === "wrong" ? "What is wrong? (optional)" : "What is missing? (optional)"}</label>
          <textarea id={`fb-${message.id}`} className="input" rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)}
            placeholder={choice === "wrong" ? "For example: the GR says 60 lakh, not 50 lakh" : "For example: it does not say who can apply"} />
          <div className="row-wrap gap-8">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy} aria-busy={busy}>Send feedback</button>
            <button type="button" className="btn btn-sm" onClick={() => setChoice(null)}>Cancel</button>
          </div>
        </form>
      )}
      {!choice && saved?.comment && <p className="tiny muted">Your comment: “{saved.comment}”</p>}
    </div>
  );
}

function SourceViewer({ source: s, lang, onClose }: { source: ChatSource; lang: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const link = sourceLink(s);
  return (
    <div className="viewer-backdrop" onClick={onClose}>
      <div className="viewer panel" role="dialog" aria-modal="true" aria-labelledby="viewer-h" onClick={(e) => e.stopPropagation()}>
        <div className="viewer-head">
          <span className="cite" aria-hidden="true">{s.n}</span>
          <h2 id="viewer-h" lang={hasDevanagari(s.title_en || s.title) ? "mr" : undefined}>{s.title_en || s.title}</h2>
          <button ref={close} type="button" className="btn btn-icon" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <p className="small muted">{sourceLabel(s)}{s.published_at ? ` · issued ${s.published_at}` : ""}</p>
        {s.title_en && <p className="small" lang="mr">{s.title}</p>}
        <p className="small"><strong>{pagesText(s).replace(/^p/, "P")}</strong>{s.section ? ` · ${s.section}` : ""}{s.para ? ` · ${s.para}` : ""}</p>
        <blockquote className="viewer-text" lang={hasDevanagari(s.text) ? "mr" : undefined}>{s.text}</blockquote>
        <div className="row-wrap gap-8">
          {link && <a className="btn btn-primary" href={link} target="_blank" rel="noopener"><Icon name="file" />Open the {s.doc_type === "gr" ? "GR" : "document"} at {pagesText(s).split("–")[0]}</a>}
          {s.url && s.doc_id && <a className="btn" href={s.url} target="_blank" rel="noopener noreferrer"><Icon name="external" />Official copy</a>}
        </div>
        <p className="tiny muted">{lang === "mr" ? CAVEAT.mr : CAVEAT.en}</p>
      </div>
    </div>
  );
}
