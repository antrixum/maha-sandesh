import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import {
  ask, hasDevanagari, pagesText, sourceLabel, sourceLink, STEP_TEXT,
  type ChatAnswer, type ChatMessage, type ChatSource, type ChatStatus, type Conversation, type Rating, type Step,
} from "./chatApi";
import { usePortal } from "./PortalContext";

const QUESTION_MAX = 1000;
const EXAMPLES = [
  { lang: "en", q: "From which academic year can the aided ashram school at Rohile in Trimbakeshwar start classes 11 and 12?" },
  { lang: "mr", q: "महाराष्ट्र जीवन प्राधिकरणाच्या ८० वर्षांवरील निवृत्तीवेतनधारकांना निवृत्तीवेतनातील वाढ लागू आहे का?" },
  { lang: "en", q: "Which GRs this month sanction funds for school buildings?" },
];
const CAVEAT = {
  en: "Check the GR itself before official use. A newer GR may have changed this: the chat does not yet know which GRs replace others.",
  mr: "अधिकृत वापरापूर्वी मूळ शासन निर्णय तपासा. नंतरच्या शासन निर्णयाने यात बदल झालेला असू शकतो: कोणता शासन निर्णय कोणता बदलतो हे चॅटला अजून माहीत नाही.",
};

export function Chat() {
  const { session } = usePortal();
  useTitle("Ask · MahaSandesh");
  if (!session) return <SignedOut />;
  return <ChatApp token={session.token} />;
}

function SignedOut() {
  return (
    <div className="container narrow tight">
      <section className="panel panel-pad chat-welcome">
        <span className="tile tile-solid"><Icon name="msg" size={22} /></span>
        <h1 className="page-title">Ask</h1>
        <p className="page-lead">Ask a question in English or Marathi. Answers come from official Maharashtra government documents, and every statement cites the document and page it comes from.</p>
        <p className="notice notice-info"><Icon name="lock" /><span>The chat is for signed-in users. It is free: sign in with your mobile number.</span></p>
        <div className="row-wrap gap-8">
          <Link className="btn btn-primary btn-lg" to="/sign-in?next=/"><Icon name="login" />Sign in to ask</Link>
          <Link className="btn btn-lg" to="/alerts">Create a free profile</Link>
        </div>
      </section>
    </div>
  );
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

  useEffect(() => {
    setHistoryOpen(false);
    setError("");
    if (!id) { setMessages([]); setLoadError(""); return undefined; }
    if (streamed.current === id) return undefined; // already shown as it was answered
    streamed.current = null;
    let stale = false;
    setLoading(true);
    setMessages([]);
    setLoadError("");
    authed<{ messages: ChatMessage[] }>(`/api/chat/conversations/${id}`)
      .then((data) => { if (!stale) setMessages(data.messages); })
      .catch((err) => { if (!stale) setLoadError(err instanceof ApiError && err.status === 404 ? "This conversation was not found. It may have been deleted." : errorText(err)); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [id, authed]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length, pending?.step, pending?.question]);

  async function send(question: string) {
    const q = question.trim();
    if (pending || q.length < 2) return;
    setError("");
    setPending({ question: q, step: null, started: false });
    setText("");
    const before = messages;
    try {
      await ask(token, { question: q, ...(id ? { conversation_id: id } : {}) }, (event) => {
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
          {!id && !pending && <Welcome onPick={(q) => { setText(q); input.current?.focus(); }} />}
          {loading && <p className="muted small">Loading the conversation…</p>}
          {loadError && <p className="notice notice-bad" role="alert"><Icon name="alertRound" />{loadError}</p>}
          {messages.map((m) => (m.role === "user"
            ? <div key={m.id} className="chat-q" lang={hasDevanagari(m.text) ? "mr" : undefined}>{m.text}</div>
            : <Answer key={m.id} message={m} onCite={(source, lang) => setViewing({ source, lang })} />))}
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

function Welcome({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="chat-welcome">
      <p className="page-lead">Ask a question in English or Marathi. The answer is written only from official Maharashtra government documents (today, mainly Government Resolutions, GRs), and each statement cites the document and page it comes from. You can ask follow-up questions.</p>
      <p className="small muted">For example:</p>
      <ul className="chat-examples">
        {EXAMPLES.map((e) => <li key={e.q}><button type="button" className="link-btn" lang={e.lang} onClick={() => onPick(e.q)}>{e.q}</button></li>)}
      </ul>
      <p className="tiny muted">The chat knows the GRs published since early December 2026; older ones are being added.</p>
    </div>
  );
}

function Answer({ message, onCite }: { message: ChatMessage; onCite: (s: ChatSource, lang: string) => void }) {
  const a = message.answer as ChatAnswer;
  const bySource = new Map(a.sources.map((s) => [s.n, s]));
  const lang = a.lang === "mr" ? "mr" : "en";
  return (
    <article className="chat-a panel" lang={lang}>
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
                    <span className="tiny muted">{sourceLabel(s)} · {pagesText(s)}{s.section ? ` · ${s.section}` : ""}{s.published_at ? ` · issued ${s.published_at}` : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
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
