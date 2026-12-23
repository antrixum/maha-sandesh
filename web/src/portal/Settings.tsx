import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { Icon } from "../components/Icon";
import { ROLE_BY_ID, TOPIC_NAME, TOPICS } from "../data/reference";
import { ApiError, errorText, request } from "../lib/api";
import { listText } from "../lib/format";
import { useTitle } from "../lib/useTitle";
import { Account } from "./Account";
import { choicesFromUser, estimate, ownIntents } from "./choices";
import { deptName, grDate, translatePath } from "./format";
import { WorkSelect, type Work } from "./departments";
import { usePortal } from "./PortalContext";
import type { Gr, PortalUser } from "./types";

/** Settings, from the account menu: the WhatsApp alerts and how they sign in. */
export function Settings() {
  const { session, exitTo } = usePortal();
  if (!session) return <Navigate to={exitTo("/sign-in")} replace />;
  return <Alerts user={session.user ?? {}} />;
}

function Alerts({ user }: { user: PortalUser }) {
  useTitle("Settings · MahaSandesh");
  const { authed, updateUser, refreshMe, signOut, toast, confirm } = usePortal();
  const [busy, setBusy] = useState(false);
  useEffect(() => { void refreshMe(); }, [refreshMe]);

  const s = choicesFromUser(user);
  const active = user.is_active !== false;
  const unconfirmed = user.phone_verified === false;
  const pro = Number(user.pro_sub) === 1;
  const e = estimate(s);

  async function togglePause() {
    if (active && !(await confirm("Pause your alerts?", "We stop sending GR alerts until you resume. Your choices are kept.", "Pause alerts"))) return;
    setBusy(true);
    try {
      const data = await authed<{ user: PortalUser }>("/api/preferences", { method: "POST", body: { is_active: !active } });
      updateUser(data.user);
      toast(active ? "Alerts paused." : "Alerts resumed.");
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteProfile() {
    if (!(await confirm("Delete your profile?", "This removes your number and all your choices. You will get no more alerts. This cannot be undone.", "Delete profile"))) return;
    try {
      await authed("/api/profile", { method: "DELETE" });
      signOut("/", "Your profile has been deleted.");
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(errorText(err));
    }
  }

  const roles = s.roles.map((id) => ROLE_BY_ID[id]?.name).filter((n) => n !== undefined);
  const depts = s.depts.map((c) => {
    const n = ownIntents(s, c)?.length ?? 0;
    return deptName(c) + (n && n < TOPICS.length ? ` (${n} of ${TOPICS.length} action types)` : "");
  });
  const choices: [string, string][] = [
    ["I am a", roles.length ? listText(roles) : "Custom selection"],
    ["Topics", s.topics.length ? s.topics.map((t) => TOPIC_NAME[t]).join(", ") : "All topics"],
    ["Departments", depts.length ? depts.join(", ") : "None chosen yet. Choose at least one to get alerts."],
    ["Place", s.districts.length ? `${listText(s.districts)}, plus all statewide GRs` : "All statewide GRs"],
    ["Corrigendums", s.skip ? "Skipped" : "Included"],
  ];

  return (
    <div className="container tight">
      <div className="title-row">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-lead">Your WhatsApp alerts, the latest GRs from your departments, and how you sign in.</p>
        </div>
        <span>{unconfirmed ? <span className="status status-warn"><Icon name="alert" />Number not confirmed</span>
          : active ? <span className="status status-ok"><Icon name="check" />Alerts on</span> : <span className="status status-warn"><Icon name="pause" />Alerts paused</span>}</span>
        <button className="btn" type="button" disabled={busy} aria-busy={busy} onClick={togglePause}>{active ? <><Icon name="pause" />Pause alerts</> : <><Icon name="play" />Resume alerts</>}</button>
      </div>
      <div className="stats">
        <Stat label="Plan" value={pro ? "Pro" : "Free"} />
        <Stat label="Departments" value={`${s.depts.length} chosen`} />
        <Stat label="Districts" value={s.districts.length ? `${s.districts.length} + statewide` : "Statewide"} />
        <Stat label="Expected" value={unconfirmed ? "None until confirmed" : active ? `${e.lo}–${e.hi} a week` : "None while paused"} />
      </div>
      <div className="two-col">
        <section className="panel" aria-labelledby="feed-h" style={{ overflow: "hidden" }}>
          <div className="list-head"><h2 id="feed-h" className="h2"><Icon name="file" size={20} />Latest GRs from your departments</h2></div>
          <Feed departments={(user.preferred_departments ?? []).map(Number).filter(Boolean).join(",")} />
          <div className="list-foot"><span className="muted">Only GRs that also pass your action types and districts are sent to you.</span></div>
        </section>
        <section className="panel panel-pad stack" style={{ gap: 16 }} aria-labelledby="pref-h">
          <div className="row-baseline" style={{ justifyContent: "space-between" }}>
            <h2 id="pref-h" className="h2">Your choices</h2>
            <Link className="btn btn-sm" to="/choose"><Icon name="edit" />Change</Link>
          </div>
          <dl className="choices">{choices.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <div className="pro">
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}><b>MahaSandesh Pro</b> <span>{pro ? <span className="status status-ok"><Icon name="check" />Active</span> : <span className="badge-free">Free plan</span>}</span></span>
            <span className="small">{pro
              ? "Pro is on for your number. We will contact you on WhatsApp as each Pro feature opens."
              : "You are on the free plan: WhatsApp alerts for your choices. Pro, coming soon, adds:"}</span>
            <ul className="small">
              <li><b>Full GR translation</b>: every page in English, with tables, as a PDF</li>
              <li><b>GR assistant</b>: ask questions in Marathi or English and get answers that cite the GR paragraph</li>
              <li><b>API and webhooks</b>: GRs as JSON for your own systems</li>
            </ul>
          </div>
          <div><button className="link-btn" type="button" style={{ color: "var(--bad-ink)" }} onClick={deleteProfile}>Delete my profile</button></div>
        </section>
      </div>
      <Workplace user={user} />
      <Account user={user} />
    </div>
  );
}

/** Where they work, so that Ask puts their department first when a question names none (M.10b). */
function Workplace({ user }: { user: PortalUser }) {
  const { authed, updateUser, toast } = usePortal();
  const [busy, setBusy] = useState(false);
  const on = user.personal_answers !== false;
  async function save(change: Work, done: string) {
    setBusy(true);
    try {
      updateUser((await authed<{ user: PortalUser }>("/api/me/work", { method: "POST", body: change })).user);
      toast(done);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel panel-pad stack workplace" aria-labelledby="work-h">
      <h2 id="work-h" className="h2"><Icon name="building" size={20} />Your work and Ask</h2>
      <label className="small" htmlFor="work-unit">Which department or office do you work in? (optional)</label>
      <WorkSelect id="work-unit" value={user.work_unit ?? null} disabled={busy} describedBy="work-note"
        onChange={(unit) => void save({ work_unit: unit }, unit ? "Saved. Ask uses it from your next question." : "Removed.")} />
      <p id="work-note" className="tiny muted">When a question names no department, Ask puts yours first among equally good matches. It hides nothing. Only the department is sent to the AI, never your name or number. Your alerts are not affected.</p>
      {user.work_unit && (
        <label className="small row-wrap gap-8"><input type="checkbox" checked={on} disabled={busy}
          onChange={(e) => void save({ personal_answers: e.target.checked }, e.target.checked ? "Ask will use where you work." : "Ask will answer you as it answers anyone.")} />Use this when I ask questions</label>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="panel stat"><span className="label">{label}</span><span className="value">{value}</span></div>;
}

/** `departments` is a comma-separated list, so the effect runs again only when it really changes. */
function Feed({ departments }: { departments: string }) {
  const [grs, setGrs] = useState<Gr[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!departments) return;
    let stale = false;
    setGrs(null);
    setFailed(false);
    request<{ grs?: Gr[] }>(`/api/grs?limit=8&departments=${departments}`).then(
      (data) => { if (!stale) setGrs(data.grs ?? []); },
      () => { if (!stale) setFailed(true); },
    );
    return () => { stale = true; };
  }, [departments, attempt]);

  const message = !departments ? <>Choose departments to see their latest GRs here. <Link to="/choose">Choose departments</Link></>
    : failed ? <>We couldn't load the GRs. <button type="button" className="link-btn" onClick={() => setAttempt(attempt + 1)}>Try again</button></>
    : grs && !grs.length ? "No GRs from your departments yet." : null;
  return (
    <ul className="feed">
      {message ? <li className="empty" style={{ display: "block" }}>{message}</li>
        : grs ? grs.map((g) => (
          <li key={g.code}>
            <span className="tile" style={{ background: "var(--navy-tint)" }}><Icon name="file" size={18} /></span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="t">{g.title}</div>
              <div className="m">{deptName(g.department)} · {grDate(g.date)} · GR {g.code}</div>
            </div>
            <div className="acts">{g.pdf && <a href={g.pdf} target="_blank" rel="noopener">PDF</a>}<Link to={translatePath(g.code)}>Read in English</Link></div>
          </li>
        ))
        : Array.from({ length: 4 }, (_, i) => <li key={i}><div style={{ flex: 1 }}><div className="skeleton" /><div className="skeleton" style={{ width: "50%", marginTop: 8 }} /></div></li>)}
    </ul>
  );
}
