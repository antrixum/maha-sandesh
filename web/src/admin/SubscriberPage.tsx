import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Icon } from "../components/Icon";
import { DIVISION_OF, TOPICS } from "../data/reference";
import { digits10 } from "../lib/format";
import { useTitle } from "../lib/useTitle";
import { useConsole } from "./ConsoleContext";
import { deptName, fmtDate, fmtDateTime, fullPhone, maskPhone } from "./format";
import { Chip, EmptyState, ErrorState, Skeleton } from "./ui";
import { divisionText, topicName, type Subscriber } from "./users";

export function SubscriberPage() {
  const p10 = digits10(useParams().phone);
  const { users: { data: users, error }, ensureUsers, reloadUsers } = useConsole();
  useEffect(ensureUsers, [ensureUsers]);
  const u = users?.find((x) => x.p10 === p10);
  useTitle(`${u?.name ?? "Subscriber"} · MahaSandesh admin`);
  return (
    <main className="wrap page">
      <Link className="small back" to="/admin/subscribers"><Icon name="back" />All subscribers</Link>
      <div>
        {u ? <Detail key={p10} u={u} /> : (
          <section className="card flush">
            {users ? <EmptyState title="Subscriber not found" text="Nobody with this number is in the subscriber table. They may have deleted their profile." />
              : error ? <ErrorState title="This subscriber could not be loaded" text={error} onRetry={reloadUsers} />
              : <Skeleton label="Loading…" />}
          </section>
        )}
      </div>
    </main>
  );
}

function placesText(u: Subscriber): string {
  if (u.districts.length) {
    const byDivision = new Map<string, string[]>();
    for (const d of u.districts) {
      const div = DIVISION_OF[d] ?? "Other";
      byDivision.set(div, [...(byDivision.get(div) ?? []), d]);
    }
    return `${[...byDivision].map(([div, ds]) => `${ds.join(", ")} (${div}${div === "Other" ? "" : " division"})`).join("; ")}, plus statewide GRs`;
  }
  return u.divisions.length ? `${divisionText(u)}, plus statewide GRs` : "All districts";
}

function Detail({ u }: { u: Subscriber }) {
  const { setActive, setPro } = useConsole();
  const [showPhone, setShowPhone] = useState(false);
  const [busy, setBusy] = useState<"active" | "pro" | null>(null);
  const run = (what: "active" | "pro", action: Promise<void>) => {
    setBusy(what);
    void action.finally(() => setBusy(null));
  };
  return (
    <>
      <div className="user-head">
        <div>
          <div className="row-wrap gap-12"><h1>{u.name}</h1>
            {u.active ? <Chip tone="ok">Active</Chip> : <Chip tone="warn">Paused</Chip>}
            {u.pro && <Chip tone="navy">Pro</Chip>}
          </div>
          <p className="muted"><span className="num">{showPhone ? fullPhone(u.p10) : `+91 ${maskPhone(u.p10)}`}</span>
            <button type="button" className="btn btn-xs" onClick={() => setShowPhone(!showPhone)}>{showPhone ? "Hide number" : "Show full number"}</button>
            {u.createdAt && <span>· Joined {fmtDate(u.createdAt)}</span>}
          </p>
        </div>
        <div className="row-wrap gap-8">
          <a className="btn btn-primary" href={`https://wa.me/91${u.p10}`} target="_blank" rel="noopener"><Icon name="msg" />Open WhatsApp chat</a>
          <button type="button" className="btn" disabled={busy === "active"} aria-busy={busy === "active"} onClick={() => run("active", setActive(u, !u.active))}><Icon name={u.active ? "pauseBars" : "playPlain"} />{u.active ? "Pause alerts" : "Resume alerts"}</button>
        </div>
      </div>
      <div className="user-cols">
        <div className="user-main">
          <section className="card" aria-labelledby="pref-h">
            <h2 id="pref-h">Alert choices</h2>
            <dl className="facts">
              <dt>Roles</dt><dd>{u.roleText}</dd>
              <dt>Topics</dt><dd>{u.intents.length ? u.intents.map(topicName).join(", ") : "All topics"}</dd>
              <dt>Districts</dt><dd>{placesText(u)}</dd>
              <dt>Corrigendums</dt><dd>{u.skipAmendments ? "Skipped" : "Included"}</dd>
            </dl>
            <DepartmentTable u={u} />
          </section>
        </div>
        <aside className="user-side">
          <section className="card" aria-labelledby="plan-h">
            <h2 id="plan-h">Plan</h2>
            <label className="plan-row"><span><span style={{ fontWeight: 500 }}>Pro access</span><br /><span className="small muted">Full translations, GR assistant, API</span></span>
              <input type="checkbox" role="switch" className="switch" checked={u.pro} disabled={busy === "pro"} onChange={(e) => run("pro", setPro(u, e.target.checked))} />
            </label>
            <span className="tiny muted">Changes apply at once. The subscriber is not messaged.</span>
          </section>
          <section className="card small" aria-labelledby="acct-h">
            <h2 id="acct-h">Account</h2>
            <span><span className="muted">Sign-in:</span> code sent on WhatsApp</span>
            <span><span className="muted">Consent:</span> {u.consentAt ? `given ${fmtDateTime(u.consentAt, true)}, on the sign-up form` : "no time recorded (signed up before consent was stored)"}</span>
            {u.updatedAt && <span><span className="muted">Last changed:</span> {fmtDateTime(u.updatedAt, true)}</span>}
          </section>
          <DeleteCard u={u} />
        </aside>
      </div>
    </>
  );
}

function DepartmentTable({ u }: { u: Subscriber }) {
  const narrowedCodes = Object.keys(u.deptIntents).map(Number);
  const listed = u.followsAll ? narrowedCodes : u.depts;
  return (
    <div className="inner-table">
      <table className="data">
        <thead><tr><th scope="col">Department</th><th scope="col">Action types</th></tr></thead>
        <tbody>
          {u.followsAll ? <tr><td colSpan={2}>All departments{narrowedCodes.length ? ", some narrowed below" : ""}</td></tr>
            : !listed.length && <tr><td colSpan={2} className="muted">No departments chosen.</td></tr>}
          {listed.map((code) => {
            const own = u.deptIntents[code];
            return (
              <tr key={code}>
                <td className="gr-title">{deptName(code)}</td>
                <td>{own?.length ? <>{own.map(topicName).join(", ")} <span className="muted">({own.length} of {TOPICS.length})</span></>
                  : u.intents.length ? "Same as topics" : "All action types"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DeleteCard({ u }: { u: Subscriber }) {
  const navigate = useNavigate();
  const { deleteUser } = useConsole();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !confirming) openButton.current?.focus(); // after "Keep"
    wasOpen.current = confirming;
  }, [confirming]);

  async function remove() {
    setBusy(true);
    if (await deleteUser(u)) navigate("/admin/subscribers");
    else setBusy(false);
  }
  return (
    <section className="card" aria-labelledby="danger-h">
      <h2 id="danger-h">Delete subscriber</h2>
      <span className="small muted">Removes the number, name and all choices. This cannot be undone.</span>
      {confirming ? (
        <div className="confirm-box" role="alertdialog" aria-labelledby="cf-h"><span id="cf-h" style={{ fontWeight: 600 }}>Delete {u.name} for good?</span>
          <div className="row-wrap gap-8">
            <button type="button" className="btn btn-danger" disabled={busy} aria-busy={busy} onClick={remove}>Delete</button>
            <button type="button" className="btn" autoFocus onClick={() => setConfirming(false)}>Keep</button>
          </div>
        </div>
      ) : <button ref={openButton} type="button" className="btn btn-danger-line" style={{ alignSelf: "flex-start" }} onClick={() => setConfirming(true)}>Delete subscriber…</button>}
    </section>
  );
}
