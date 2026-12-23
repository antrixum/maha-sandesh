import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { Icon, PathIcon, ROLE_ICONS, TOPIC_ICONS } from "../components/Icon";
import { DEPARTMENTS, DEPT_BY_CODE, DIVISIONS, ROLE_BY_ID, ROLES, TOPIC_IDS, TOPICS } from "../data/reference";
import { ApiError, errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { addRole, editableChoices, effectiveIntents, estimate, freshChoices, ownIntents, removeRole, toggled, toPreferences, type Choices } from "./choices";
import { WorkSelect } from "./departments";
import { CodeInput, FieldError, ResendCode } from "./fields";
import { mask } from "./format";
import { lockSignIn } from "./lock";
import { usePortal } from "./PortalContext";
import type { CodeSent, PortalUser, Session } from "./types";

export function Choose() {
  const { session, pending, exitTo } = usePortal();
  // Fixed on arrival: confirming the code starts a session but must not turn sign-up into editing.
  const [signup] = useState(() => !session);
  if (!session && !pending) return <Navigate to={exitTo("/alerts")} replace />;
  return <ChooseForm signup={signup} />;
}

interface PartProps { s: Choices; set: Dispatch<SetStateAction<Choices>> }

function ChooseForm({ signup }: { signup: boolean }) {
  useTitle("Choose your alerts · MahaSandesh");
  const navigate = useNavigate();
  const { session, signupDraft, refreshMe, authed, updateUser, toast } = usePortal();
  // Signed in straight after a password sign-up, choices made for a role (?role= on /alerts) wait in the draft.
  const [s, set] = useState<Choices>(() => (session ? signupDraft.current ?? editableChoices(session.user ?? {}) : signupDraft.current ?? freshChoices()));
  useEffect(() => { if (session) signupDraft.current = null; }, [session, signupDraft]); // used once
  const [work, setWork] = useState<string | null>(session?.user?.work_unit ?? null);
  const [deptError, setDeptError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const deptBlock = useRef<HTMLElement>(null);
  const deptSearch = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (signup) signupDraft.current = s;
  }, [signup, signupDraft, s]);

  // Pick up changes an admin made to the profile since it was last loaded.
  useEffect(() => {
    if (signup) return;
    let stale = false;
    void refreshMe().then((user) => { if (user && !stale) set(editableChoices(user)); });
    return () => { stale = true; };
  }, [signup, refreshMe]);

  async function save() {
    if (!session) {
      setError("Confirm your number with the WhatsApp code first.");
      codeInput.current?.focus();
      return;
    }
    if (!s.depts.length) {
      setDeptError("Choose at least one department.");
      deptBlock.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      deptSearch.current?.focus({ preventScroll: true });
      return;
    }
    setDeptError("");
    setError("");
    setBusy(true);
    try {
      const data = await authed<{ user: PortalUser }>("/api/preferences", { method: "POST", body: toPreferences(s) });
      updateUser(data.user);
      if (signup && work) { // only orders Ask's results: a failure here must not hold up the alerts
        await authed<{ user: PortalUser }>("/api/me/work", { method: "POST", body: { work_unit: work } }).then((d) => updateUser(d.user), () => undefined);
      }
      toast("Saved. Your alerts follow these choices from now on.");
      navigate("/settings");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container tight">
      <div className="split">
        <div className="split-main">
          <div>
            <h1 className="page-title">{signup ? "Choose your alerts" : "Change your alerts"}</h1>
            <p className="page-lead">You can change all of this later. Fewer choices means fewer, more useful messages.</p>
          </div>
          {signup && <ConfirmNumber codeInput={codeInput} onConfirmed={() => { setError(""); saveButton.current?.focus(); }} />}

          <section className="panel block" aria-labelledby="who-h">
            <div>
              <h2 id="who-h" className="section-title"><Icon name="user" size={18} />What best describes you?</h2>
              <p className="section-sub">Pick one or more. Each sets sensible topics and departments, which you can adjust below.</p>
            </div>
            <div className="roles">
              {ROLES.map((r) => {
                const on = s.roles.includes(r.id);
                return (
                  <button key={r.id} type="button" className="role" aria-pressed={on} onClick={() => set(on ? removeRole(s, r.id) : addRole(s, r.id))}>
                    <span className="role-tile"><PathIcon path={ROLE_ICONS[r.id]} size={18} /></span>
                    <span className="role-name">{r.name}</span>
                    <span className="role-desc">{r.desc}</span>
                    <span className="role-est">About {r.est} alerts a week</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel block" aria-labelledby="topic-h">
            <div>
              <h2 id="topic-h" className="section-title"><Icon name="tag" size={18} />Topics</h2>
              <p className="section-sub">The kind of decision a GR makes. Used for every department you have not narrowed below.</p>
            </div>
            <div className="toggles">
              {TOPICS.map(([id, name]) => (
                <button key={id} type="button" className="toggle" aria-pressed={s.topics.includes(id)} onClick={() => set({ ...s, topics: toggled(s.topics, id) })}><PathIcon path={TOPIC_ICONS[id]} />{name}</button>
              ))}
            </div>
          </section>

          <section ref={deptBlock} className="panel block" aria-labelledby="dept-h">
            <div className="actions" style={{ alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 320px" }}>
                <h2 id="dept-h" className="section-title"><Icon name="building" size={18} />Departments</h2>
                <p className="section-sub">Choose at least one. A GR from a department you did not choose never reaches you. For each one you can narrow the action types.</p>
              </div>
              <span className="small muted num">{s.depts.length} of {DEPARTMENTS.length} chosen</span>
            </div>
            <Departments s={s} set={set} searchInput={deptSearch} />
            <FieldError>{deptError}</FieldError>
          </section>

          <section className="panel block" aria-labelledby="where-h">
            <div>
              <h2 id="where-h" className="section-title"><Icon name="pin" size={18} />Districts</h2>
              <p className="section-sub">Statewide GRs always reach you. Pick districts to also get GRs that apply only there; GRs for other districts are left out.</p>
            </div>
            <Districts s={s} set={set} />
          </section>

          <section className="panel skip-block" aria-labelledby="noise-h">
            <input id="skip-amend" type="checkbox" checked={s.skip} onChange={(e) => set({ ...s, skip: e.target.checked })} />
            <label htmlFor="skip-amend">
              <span id="noise-h" className="t">Skip corrigendums <span lang="mr" className="muted" style={{ fontWeight: 500 }}>(शुद्धीपत्रक)</span></span>
              <span className="small muted">Leaves out routine typo corrections and date extensions to earlier GRs. Recommended.</span>
            </label>
          </section>

          {signup && (
            <section className="panel block" aria-labelledby="work-h">
              <div>
                <h2 id="work-h" className="section-title"><Icon name="building" size={18} />Where do you work? (optional)</h2>
                <p className="section-sub">Helps Ask, not your alerts: when your question names no department, yours comes first. You can change it or turn it off in Settings.</p>
              </div>
              <label className="sr-only" htmlFor="work-unit">Which department or office do you work in?</label>
              <WorkSelect id="work-unit" value={work} onChange={setWork} />
            </section>
          )}

          <FieldError>{error}</FieldError>
          <div className="actions">
            <button ref={saveButton} className="btn btn-primary btn-lg" type="button" disabled={busy} aria-busy={busy} onClick={save}><Icon name="check" size={18} /><span>{signup ? "Save and start alerts" : "Save changes"}</span></button>
            <Link className="btn btn-lg" to={signup ? "/alerts" : "/settings"}><Icon name="arrowL" size={18} />Back</Link>
          </div>
        </div>
        <Preview s={s} />
      </div>
    </div>
  );
}

function ConfirmNumber({ codeInput, onConfirmed }: { codeInput: RefObject<HTMLInputElement | null>; onConfirmed: () => void }) {
  const { session, saveSession, signOut, pending, setPending, toast } = usePortal();
  const [sentTo] = useState(() => (pending ? pending.sent_to || mask(pending.phone) : ""));
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmed = Boolean(session);

  async function verify() {
    if (!pending) return;
    if (code.length !== 6) {
      setInvalid(true);
      setError("Enter the 6-digit code from WhatsApp.");
      return;
    }
    setBusy(true);
    try {
      const data = await request<Session>("/api/auth/verify-code", { method: "POST", body: { phone: pending.phone, code } });
      saveSession({ token: data.token, user: data.user });
      setPending(null);
      setInvalid(false);
      setError("");
      toast("Number confirmed. Now save your choices to start alerts.");
      onConfirmed();
    } catch (err) {
      if (err instanceof ApiError && err.data.code === "locked") {
        lockSignIn(err.data.locked_until);
        setPending(null);
        signOut("/sign-in"); // shows how long sign-in is paused
        return;
      }
      setInvalid(true);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!pending) return;
    const { phone, first_name, last_name } = pending;
    try {
      const data = await request<CodeSent>("/api/auth/request-code", { method: "POST", body: { phone, purpose: "signup", first_name, last_name, messaging_consent: true } });
      setPending({ ...pending, sent_at: Date.now(), resend_in: data.resend_in || 60 });
      setError("");
      toast("A new code is on its way on WhatsApp.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="panel block" aria-labelledby="code-h">
      <div className="actions" style={{ alignItems: "flex-end", gap: 16 }}>
        <div className="field" style={{ flex: "1 1 260px" }}>
          <h2 id="code-h" className="section-title"><Icon name="shield" size={18} />Confirm your number</h2>
          <label htmlFor="su-code" className="muted" style={{ fontWeight: 400 }}>Enter the 6-digit code we sent on WhatsApp to {sentTo}</label>
          <div className="actions" style={{ gap: 8 }}>
            <CodeInput ref={codeInput} id="su-code" describedBy="su-code-msg" value={code} onChange={(v) => { setCode(v); setInvalid(false); }} invalid={invalid} disabled={confirmed} onEnter={verify} />
            {!confirmed && <button className="btn btn-primary btn-lg" type="button" disabled={busy} aria-busy={busy} onClick={verify}>Confirm</button>}
          </div>
          <FieldError id="su-code-msg">{error}</FieldError>
          <span className="small muted"><ResendCode readyAt={pending ? pending.sent_at + pending.resend_in * 1000 : 0} disabled={confirmed} onResend={resend} /></span>
        </div>
        {confirmed && <span className="status status-ok"><Icon name="check" />Number confirmed</span>}
      </div>
    </section>
  );
}

function Departments({ s, set, searchInput }: PartProps & { searchInput: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const q = query.trim().toLowerCase();
  const hits = q ? DEPARTMENTS.filter((d) => !s.depts.includes(d.code) && (d.name.toLowerCase().includes(q) || d.mr.includes(q))) : [];
  const setIntents = (code: number, intents: readonly string[] | null) => {
    const deptIntents = { ...s.deptIntents };
    if (intents) deptIntents[code] = [...intents];
    else delete deptIntents[code];
    set({ ...s, deptIntents });
  };
  const remove = (code: number) => {
    const deptIntents = { ...s.deptIntents };
    delete deptIntents[code];
    set({ ...s, depts: s.depts.filter((c) => c !== code), deptIntents });
    if (open === code) setOpen(null);
  };
  return (
    <>
      <div className="tools-row">
        <label className="search-box"><Icon name="search" /><span className="sr-only">Search departments</span>
          <input ref={searchInput} type="search" placeholder="Search departments, in English or मराठी" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className="btn" type="button" style={{ height: 40 }} onClick={() => set({ ...s, depts: DEPARTMENTS.map((d) => d.code) })}>Select all</button>
        <button className="btn" type="button" style={{ height: 40 }} onClick={() => { set({ ...s, depts: [] }); setOpen(null); }}>Clear</button>
      </div>
      {q && (
        <div className="results">
          {hits.length ? hits.map((d) => (
            <button key={d.code} type="button" className="result" onClick={() => { set({ ...s, depts: [...s.depts, d.code] }); setQuery(""); searchInput.current?.focus(); }}>
              <span className="dept-name"><b>{d.name}</b><span lang="mr">{d.mr}</span></span><span className="add"><Icon name="plus" />Add</span>
            </button>
          )) : <div className="empty">No other department matches “{q}”.</div>}
        </div>
      )}
      <div className="dept-list">
        {!s.depts.length && <div className="empty">No departments yet. Search above, pick a role, or select all.</div>}
        {s.depts.map((code) => {
          const d = DEPT_BY_CODE[code];
          if (!d) return null;
          const own = ownIntents(s, code);
          const effective = effectiveIntents(s, code);
          const isOpen = open === code;
          const summary = own
            ? own.length === TOPICS.length ? "All action types" : `${own.length} of ${TOPICS.length} action types`
            : s.topics.length ? "Follows your topics" : "All action types";
          return (
            <div key={code} className={`dept-row${isOpen ? " open" : ""}`}>
              <div className="dept-main">
                <span className="dept-name"><b>{d.name}</b><span lang="mr">{d.mr}</span></span>
                <span className="dept-sum">{summary}</span>
                <button type="button" className="btn btn-sm" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : code)}><Icon name="chevron" />Action types</button>
                <button type="button" className="btn btn-sm btn-icon" aria-label={`Remove ${d.name}`} onClick={() => remove(code)}><Icon name="x" /></button>
              </div>
              {isOpen && (
                <div className="dept-drawer">
                  <span className="tiny muted">Only these action types from {d.name} will reach you.{own ? "" : " Ticking or unticking one sets this department's own list."}</span>
                  <div className="intent-grid">
                    {TOPICS.map(([id, name]) => (
                      <label key={id}><input type="checkbox" checked={effective.includes(id)}
                        onChange={(e) => setIntents(code, TOPIC_IDS.filter((t) => (t === id ? e.target.checked : effective.includes(t))))} />{name}</label>
                    ))}
                  </div>
                  <div className="actions" style={{ gap: 8 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setIntents(code, TOPIC_IDS)}>Tick all</button>
                    {own && <button type="button" className="btn btn-sm" onClick={() => setIntents(code, null)}>Use my topics instead</button>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Districts({ s, set }: PartProps) {
  const [division, setDivision] = useState("Pune");
  return (
    <>
      <div className="toggles" role="tablist" aria-label="Division">
        {Object.entries(DIVISIONS).map(([name, list]) => {
          const n = list.filter((d) => s.districts.includes(d)).length;
          return <button key={name} type="button" className="toggle" role="tab" aria-selected={name === division} onClick={() => setDivision(name)}>{name}{n > 0 && <span className="count-dot">{n}</span>}</button>;
        })}
      </div>
      <div className="actions">
        <span style={{ fontWeight: 500 }}>{division} division</span>
        <button className="btn btn-sm" type="button" onClick={() => set({ ...s, districts: [...new Set([...s.districts, ...DIVISIONS[division]])] })}>Select all in division</button>
        <button className="btn btn-sm" type="button" onClick={() => set({ ...s, districts: [] })}>Clear all</button>
      </div>
      <div className="districts">
        {DIVISIONS[division].map((d) => <button key={d} type="button" className="district" aria-pressed={s.districts.includes(d)} onClick={() => set({ ...s, districts: toggled(s.districts, d) })}>{d}</button>)}
      </div>
      <div className="chosen-box"><b>Chosen:</b> {s.districts.length ? s.districts.join(", ") : "None yet: statewide GRs only"}</div>
    </>
  );
}

const BANDS = {
  1: ["Very focused", "Very focused. You will hear only about GRs close to your work."],
  2: ["Balanced", "Balanced. Each extra district adds about 2 alerts a week."],
  3: ["High volume", "High volume. Remove a role, topic or district to get fewer messages."],
} as const;

function Preview({ s }: { s: Choices }) {
  const e = estimate(s);
  const [band, note] = BANDS[e.band];
  const { sample } = s.roles.map((id) => ROLE_BY_ID[id]).find((r) => r !== undefined) ?? ROLES[0];
  return (
    <aside className="split-side" aria-labelledby="prev-h">
      <section className="panel estimate" aria-labelledby="est-h">
        <h2 id="est-h">Expected alerts</h2>
        <div className="est-figure"><b>{e.lo}–{e.hi}</b><span className="muted">a week</span></div>
        <div className="meter" role="img" aria-label={band}>{[1, 2, 3].map((i) => <span key={i} className={i <= e.band ? "on" : undefined} />)}</div>
        <div className="meter-labels"><span>Very focused</span><span>Balanced</span><span>High volume</span></div>
        <span className="small">{note}</span>
        <span className="tiny muted">An estimate from your choices, not a promise.</span>
      </section>
      <h2 id="prev-h" className="section-title"><Icon name="msg" size={18} />What an alert looks like</h2>
      <div className="wa-frame">
        <div className="wa-msg">
          <b>{s.skip ? "NEW GOVERNMENT RESOLUTION" : "NEW GOVERNMENT RESOLUTION (corrigendums included)"}</b>
          <span><b>Summary:</b> {sample.summary}</span>
          <span><b>Title / विषय:</b> <span lang="mr" style={{ fontStyle: "italic", fontWeight: 600 }}>{sample.title}</span></span>
          <span><b>Department:</b> {sample.dept}</span>
          <span><b>Date:</b> {sample.date}</span>
          <span className="wa-link">PDF: gr.maharashtra.gov.in/…/{sample.code}.pdf</span>
          <span className="wa-time">10:52 am</span>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>One message per matching GR, a few minutes after it is published. A corrigendum is marked “Corrigendum / शुद्धीपत्रक” at the top. Reply STOP to any message to stop alerts.</p>
    </aside>
  );
}
