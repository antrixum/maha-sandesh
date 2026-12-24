import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Icon } from "../components/Icon";
import { DIVISIONS, ROLE_NAMES, ROLES } from "../data/reference";
import { useTitle } from "../lib/useTitle";
import { errorText } from "../lib/api";
import { onlyDigits } from "../lib/format";
import { useConsole } from "./ConsoleContext";
import { SessionExpired } from "./session";
import { count, deptName, fmtDate, fmtDateTime, fmtTime, maskPhone } from "./format";
import { senderView, type SenderView } from "./sender";
import { Bars, Chip, EmptyState, ErrorState, Kpi, SearchBox, Skeleton, type Bar } from "./ui";
import { deptText, districtText, downloadCsv, filterUsers, hasStatus, NO_SUBSCRIBER_FILTER, STATUSES, type Subscriber, type SubscriberFilter } from "./users";

const PROFILE_FILTERS = [...ROLES.map((r) => r.id), "CUSTOM"];

export function Subscribers() {
  useTitle("Subscribers · MahaSandesh admin");
  const { users: { data: users, at, error }, ensureUsers, reloadUsers, subscriberFilter: f, setSubscriberFilter, toast } = useConsole();
  useEffect(ensureUsers, [ensureUsers]);
  const rows = users ? filterUsers(users, f) : [];
  const [adding, setAdding] = useState(false);
  const change = (part: Partial<SubscriberFilter>) => setSubscriberFilter({ ...f, ...part });

  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>Subscribers</h1>
          <p className="sub muted"><Icon name="database" size={14} /><span>{at ? `Updated ${fmtDateTime(at, true)}` : error ? "Could not load" : "Loading…"}</span></p>
        </div>
        {!adding && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" />Add subscriber</button>}
      </div>
      {adding && <AddSubscriber onClose={() => setAdding(false)} />}
      <SenderCard />
      <AlertsSwitchCard />
      <div className="kpis kpis-5">{users && <Kpis users={users} />}</div>

      <section className="card flush" aria-labelledby="tbl-h">
        <div className="toolbar">
          <h2 id="tbl-h">All subscribers</h2>
          <SearchBox label="Search subscribers" placeholder="Name or phone" value={f.q} onChange={(q) => change({ q })} />
          <div className="seg" role="group" aria-label="Status">
            {STATUSES.map((s) => <button key={s} type="button" aria-pressed={f.status === s} onClick={() => change({ status: s })}>{s} <span className="count">{users?.filter((u) => hasStatus(u, s)).length}</span></button>)}
          </div>
          <select className="select" aria-label="Persona" value={f.profile} onChange={(e) => change({ profile: e.target.value })}>
            <option value="">All personas</option>
            {PROFILE_FILTERS.map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
          </select>
          <select className="select" aria-label="Division" value={f.division} onChange={(e) => change({ division: e.target.value })}>
            <option value="">All divisions</option>
            {Object.keys(DIVISIONS).map((d) => <option key={d}>{d}</option>)}
          </select>
          <span className="tiny muted push">{at ? `Updated ${fmtTime(at)}` : ""}</span>
          <button type="button" className="btn btn-sm" onClick={reloadUsers}><Icon name="refresh" />Refresh</button>
          <button type="button" className="btn btn-sm" onClick={() => (rows.length ? downloadCsv(rows) : toast("Nothing to export with these filters."))}><Icon name="download" />Export CSV</button>
        </div>
        {users
          ? rows.length ? <Table rows={rows} />
            : users.length ? <EmptyState title="No subscribers match" text={describeFilter(f)} onClear={() => setSubscriberFilter(NO_SUBSCRIBER_FILTER)} />
            : <EmptyState title="No subscribers yet" text="Add the first one with Add subscriber. People cannot sign up themselves." />
          : error ? <ErrorState title="Subscribers could not be loaded" text={`${error} Nothing was changed.`} onRetry={reloadUsers} />
          : <Skeleton label="Loading subscribers…" />}
        <div className="table-foot tiny muted">{users && `Showing ${rows.length} of ${users.length}`}</div>
      </section>

      <Charts users={users} failed={!!error} />
    </main>
  );
}

/** The only way in: there is no sign-up on the portal. */
function AddSubscriber({ onClose }: { onClose: () => void }) {
  const { addUser } = useConsole();
  const [p, setP] = useState({ phone: "", first_name: "", last_name: "", role: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(p.phone)) return setError("Enter a 10-digit mobile number.");
    if (!p.first_name.trim()) return setError("Enter the first name.");
    if (!p.role) return setError("Choose a persona.");
    setBusy(true);
    setError("");
    try {
      await addUser({ ...p, first_name: p.first_name.trim(), last_name: p.last_name.trim() });
      onClose();
    } catch (err) {
      if (err instanceof SessionExpired) return;
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <section className="card" aria-labelledby="add-h">
      <h2 id="add-h">Add subscriber</h2>
      <form className="stack gap-14" noValidate onSubmit={submit}>
        <div className="add-grid">
          <label className="field"><span>WhatsApp mobile number</span>
            <input className="input" type="tel" inputMode="numeric" placeholder="10-digit number" maxLength={10} autoComplete="off" autoFocus value={p.phone} onChange={(e) => setP({ ...p, phone: onlyDigits(e.target.value).slice(0, 10) })} /></label>
          <label className="field"><span>First name</span>
            <input className="input" type="text" maxLength={80} autoComplete="off" value={p.first_name} onChange={(e) => setP({ ...p, first_name: e.target.value })} /></label>
          <label className="field"><span>Last name (optional)</span>
            <input className="input" type="text" maxLength={80} autoComplete="off" value={p.last_name} onChange={(e) => setP({ ...p, last_name: e.target.value })} /></label>
          <label className="field"><span>Persona</span>
            <select className="input" value={p.role} onChange={(e) => setP({ ...p, role: e.target.value })}>
              <option value="">Choose…</option>
              {ROLES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></label>
        </div>
        <p className="small muted">The persona sets the starting departments and topics. Nothing is sent now: tell them to sign in at the portal with this number. Their first WhatsApp code confirms it, and alerts start then.</p>
        {error && <p className="alert alert-bad" role="alert">{error}</p>}
        <div className="row-wrap gap-8">
          <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}>Add subscriber</button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

function describeFilter(f: SubscriberFilter): string {
  const bits: string[] = [];
  if (f.status !== "All") bits.push(f.status === "Pro" ? "on Pro" : f.status);
  if (f.division) bits.push(`in ${f.division} division`);
  if (f.profile) bits.push(`with the persona ${ROLE_NAMES[f.profile]}`);
  if (f.q) bits.push(`matching “${f.q}”`);
  return `Nobody is ${bits.join(" ") || "listed"}.`;
}

function Kpis({ users }: { users: Subscriber[] }) {
  const active = users.filter((u) => u.active && u.confirmed).length;
  const paused = users.filter((u) => !u.active).length;
  const weekAgo = Date.now() - 7 * 86400000;
  const joined = users.filter((u) => u.createdAt && new Date(u.createdAt).getTime() >= weekAgo).length;
  const statewide = users.filter((u) => !u.districts.length && !u.divisions.length).length;
  return (
    <>
      <Kpi label="Subscribers" value={count(users.length)} note={`${joined} added in the last 7 days`} icon="users" />
      <Kpi label="Receiving alerts" value={count(active)} note={`${paused} paused · ${users.length - active - paused} not signed in yet`} icon="bell" />
      <Kpi label="Pro" value={count(users.filter((u) => u.pro).length)} note="set here, not from the portal" icon="star" />
      <Kpi label="Districts chosen" value={count(new Set(users.flatMap((u) => u.districts)).size)} note={`of 36 · ${statewide} ${statewide === 1 ? "follows" : "follow"} all districts`} icon="pin" />
      <Kpi label="Follow every department" value={count(users.filter((u) => u.followsAll).length)} note="no department filter" icon="building" />
    </>
  );
}

function Table({ rows }: { rows: Subscriber[] }) {
  return (
    <div className="table-scroll">
      <table className="data subs-table">
        <thead><tr>
          <th scope="col">Name</th><th scope="col">Phone</th><th scope="col">Persona</th><th scope="col">Districts</th>
          <th scope="col">Departments</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col" className="right">Actions</th>
        </tr></thead>
        <tbody>{rows.map((u) => <Row key={u.p10} u={u} />)}</tbody>
      </table>
    </div>
  );
}

function Row({ u }: { u: Subscriber }) {
  const { setActive } = useConsole();
  const [busy, setBusy] = useState(false);
  const path = `/admin/subscribers/${u.p10}`;
  return (
    <tr>
      <td><Link className="name" to={path}>{u.name}</Link>{u.pro && <span className="chip chip-navy chip-pro"><Icon name="star" size={12} />Pro</span>}</td>
      <td className="num nowrap">{maskPhone(u.p10)}</td>
      <td><Chip tone="neutral">{u.roleText}</Chip></td>
      <td>{districtText(u)}</td>
      <td className="muted">{deptText(u)}</td>
      <td>{u.active && !u.confirmed ? <Chip tone="neutral"><Icon name="clock" size={12} />Not signed in yet</Chip> : u.active ? <Chip tone="ok"><Icon name="check" size={12} />Active</Chip> : <Chip tone="warn"><Icon name="pauseBars" size={12} />Paused</Chip>}</td>
      <td className="muted num nowrap">{fmtDate(u.createdAt)}</td>
      <td className="right nowrap">
        <button type="button" className="btn btn-xs" disabled={busy} aria-busy={busy} onClick={() => { setBusy(true); void setActive(u, !u.active).finally(() => setBusy(false)); }}><Icon name={u.active ? "pauseBars" : "playPlain"} size={14} />{u.active ? "Pause" : "Resume"}</button>{" "}
        <Link className="btn btn-xs" to={path} aria-label={`Open ${u.name}`}>Open</Link>
      </td>
    </tr>
  );
}

function tally(keys: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts];
}

function Charts({ users, failed }: { users: Subscriber[] | null; failed: boolean }) {
  let depts: Bar[] | string = failed ? "Not available." : "Loading…";
  let roles: Bar[] | string = depts;
  if (users) {
    const active = users.filter((u) => u.active);
    depts = tally(active.filter((u) => !u.followsAll).flatMap((u) => u.depts.map(String)))
      .map(([code, n]) => ({ name: deptName(Number(code)), n }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 10);
    roles = tally(active.flatMap((u) => u.presets)).map(([r, n]) => ({ name: ROLE_NAMES[r] ?? r, n })).sort((a, b) => b.n - a.n);
  }
  return (
    <div className="two-col">
      <section className="card" aria-labelledby="dep-h">
        <h2 id="dep-h" className="card-title"><Icon name="chart" size={20} />Departments subscribers follow</h2>
        <p className="tiny muted">Active subscribers who chose each department. People who chose all departments are not counted here.</p>
        <Bars rows={depts} empty="No active subscriber has narrowed their departments yet." />
      </section>
      <section className="card" aria-labelledby="role-h">
        <h2 id="role-h" className="card-title"><Icon name="users" size={20} />Personas</h2>
        <p className="tiny muted">Active subscribers by persona. Someone with several, from before admins set it, counts once for each.</p>
        <Bars rows={roles} empty="No active subscribers." />
      </section>
    </div>
  );
}

/** The alerts.gr_whatsapp feature flag: GR alerts on WhatsApp, on or off. */
function AlertsSwitchCard() {
  const { api, toast, sender: { status, error, refresh } } = useConsole();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const envOff = status?.alertsEnvEnabled === false;
  const on = status ? (status.alertsSwitchedOn ?? status.alertsEnabled !== false) : null;
  const change = async (enabled: boolean) => {
    setAsking(false);
    setBusy(true);
    try {
      await api("/api/admin/whatsapp/alerts", { method: "POST", body: { enabled } });
      toast(enabled ? "GR alerts are on. They go out from the next check for new GRs." : "GR alerts are off.");
      refresh();
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not change that: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  const note = envOff ? "Turned off in the worker's env file (GR_ALERTS_ENABLED=false), which this switch can't override."
    : error || on === null ? "The worker has not reported the switch yet."
    : on ? "New GRs are sent to every matching subscriber within minutes of appearing on the GR site."
    : "Off: new GRs are saved, and sign-in codes still go out, but nobody is alerted. GRs that arrive while it is off are never alerted later.";
  const live = !envOff && on === true;
  return (
    <section className="card auto-card" aria-labelledby="alerts-h">
      <label className="auto-row">
        <input type="checkbox" className="switch" role="switch" checked={live} disabled={busy || envOff || on === null} aria-busy={busy}
          onChange={(e) => (e.target.checked ? void change(true) : setAsking(true))} />
        <span className="stack">
          <strong id="alerts-h">GR alerts on WhatsApp</strong>
          <span className="small muted">{note}</span>
        </span>
        <span className={`chip ${live ? "chip-ok" : "chip-neutral"} push`}>{on === null && !envOff ? "Unknown" : live ? "On" : "Off"}</span>
      </label>
      {asking && (
        <div className="row-wrap gap-12 alerts-confirm" role="group" aria-label="Turn GR alerts off?">
          <span className="small">Turn GR alerts off? Nobody is alerted about GRs that arrive while they are off, not even later.</span>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => void change(false)}>Turn off</button>
          <button type="button" className="btn btn-sm" onClick={() => setAsking(false)}>Keep on</button>
        </div>
      )}
    </section>
  );
}

function SenderCard() {
  const { sender: { status, error, checkedAt, refresh } } = useConsole();
  const view: Pick<SenderView, "pill" | "tone" | "text"> = error ? { pill: "Unknown", tone: "warn", text: error }
    : status ? senderView(status)
    : { pill: "Checking", tone: "neutral", text: "Checking the sender…" };
  const qr = !error && status?.qrSvg;
  return (
    <section className="card wa-card" aria-labelledby="wa-h">
      <span className={`wa-tile tile-${view.tone}`}><Icon name="phone" size={22} /></span>
      <div className="wa-body">
        <div className="row-wrap gap-12"><h2 id="wa-h">WhatsApp sender</h2><Chip tone={view.tone}>{view.pill}</Chip></div>
        <p className="muted">{view.text}</p>
        {qr && (
          <ol className="wa-steps small">
            <li>On the sender phone, open WhatsApp › Settings › Linked devices.</li>
            <li>Tap Link a device and scan this code.</li>
            <li>The code changes about every 20 seconds; this card updates by itself.</li>
          </ol>
        )}
      </div>
      <div className="wa-side">
        {/* As an <img> data URL, so the SVG cannot run anything in this page. */}
        {qr && <img className="wa-qr" alt="WhatsApp link code" width={148} height={148} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} />}
        <div className="stack gap-8 tiny muted">
          <span>{qr && status?.qrIssuedAt ? `Code issued ${fmtTime(status.qrIssuedAt, true)}` : checkedAt ? `Checked ${fmtTime(checkedAt)}` : ""}</span>
          <button type="button" className="btn btn-sm" onClick={refresh}><Icon name="refresh" size={14} />Refresh now</button>
        </div>
      </div>
    </section>
  );
}
