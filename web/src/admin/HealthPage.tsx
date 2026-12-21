import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../components/Icon";
import { listText } from "../lib/format";
import { useTitle } from "../lib/useTitle";
import { useConsole, type JobName } from "./ConsoleContext";
import { describeCron, fmtDateTime, fmtDuration, plural } from "./format";
import { describeServices, SENDER, STATUS_TONE, workerOf, type Health, type Job, type Service, type WorkerStatus } from "./health";
import { Chip, Skeleton } from "./ui";

const STALE_MS = 60000;

export function HealthPage() {
  useTitle("System health · MahaSandesh admin");
  const { health: { data: h, at, error, loading }, checkHealth } = useConsole();
  // On arrival: check again unless the last check is recent or still running.
  const [checkOnArrival] = useState(() => !loading && (!at || Date.now() - at > STALE_MS));
  useEffect(() => { if (checkOnArrival) void checkHealth(); }, [checkOnArrival, checkHealth]);

  const services = h ? describeServices(h) : [];
  const checked = h && at ? `Last check ${fmtDateTime(at, true)}${loading ? " · checking again…" : ""}` : error ? "Could not check" : "Checking…";
  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>System health</h1>
          <p className="sub muted"><Icon name="clock" size={14} /><span>{checked}</span></p>
        </div>
        <button type="button" className="btn" disabled={loading} aria-busy={loading} onClick={() => void checkHealth()}><Icon name="refresh" />Check now</button>
      </div>
      <div>
        {h ? <Summary services={services} worker={workerOf(h)} />
          : error && <p className="alert alert-bad" role="alert"><Icon name="alertRound" size={18} /><span>{error}</span></p>}
      </div>
      <section aria-labelledby="svc-h" className="stack gap-12">
        <h2 id="svc-h">Services</h2>
        <div className="services">
          {h ? services.map((s) => <ServiceCard key={s.name} s={s} />) : !error && <p className="small muted">Checking each service…</p>}
        </div>
      </section>
      <section className="card flush" aria-labelledby="job-h">
        <div className="toolbar">
          <h2 id="job-h">Scheduled jobs</h2>
          <span className="tiny muted">Times are India Standard Time. Last runs are kept since the worker last started.</span>
        </div>
        {h ? <Jobs worker={workerOf(h)} /> : !error && <Skeleton label="Loading jobs…" />}
      </section>
      <section className="card" aria-labelledby="dpl-h">
        <h2 id="dpl-h" className="card-title">Deployment</h2>
        <dl className="facts">{h && <Deployment h={h} />}</dl>
      </section>
    </main>
  );
}

function Summary({ services, worker }: { services: Service[]; worker: WorkerStatus | null }) {
  const problems = services.filter((s) => s.status === "Down" || s.status === "Problem");
  if (problems.length) {
    const linkSender = problems.some((p) => p.name === SENDER) && worker?.senders?.codes.provider !== "twilio";
    return (
      <p className="alert alert-bad" role="status"><Icon name="alertRound" size={18} />
        <span><strong>{plural(problems.length, "problem")} {problems.length === 1 ? "needs" : "need"} you:</strong> {listText(problems.map((p) => `${p.name} (${p.detail.replace(/\.$/, "")})`))}.</span>
        {linkSender && <Link to="/admin/subscribers">Link the sender</Link>}
      </p>
    );
  }
  if (services.some((s) => s.status !== "Working")) {
    return <p className="alert alert-warn" role="status"><Icon name="clock" size={18} /><span>Nothing is down, but not every service could be confirmed. Check again in a minute.</span></p>;
  }
  return <p className="alert alert-ok" role="status"><Icon name="check" size={18} /><span>Everything is working.</span></p>;
}

function ServiceCard({ s }: { s: Service }) {
  return (
    <div className={`svc${s.status === "Down" ? " down" : ""}`}>
      <div className="svc-top"><Icon name={s.icon} size={20} /><Chip tone={STATUS_TONE[s.status]}>{s.status}</Chip></div>
      <span className="svc-name">{s.name}</span><span className="tiny muted">{s.what}</span>
      <span className="svc-detail">{s.detail}</span><span className="tiny muted">{s.meta}</span>
    </div>
  );
}

function Jobs({ worker: w }: { worker: WorkerStatus | null }) {
  if (!w) return <div className="state"><span className="muted">Job times come from the worker, which did not answer.</span></div>;
  const keepDays = w.jobs.cleanup.retentionDays ?? 0; // 0 = nothing is ever deleted
  return (
    <div className="table-scroll">
      <table className="data" style={{ minWidth: 860 }}>
        <thead><tr><th scope="col">Job</th><th scope="col">Runs</th><th scope="col">Last run</th><th scope="col">Result</th><th scope="col">Next run</th><th scope="col" className="right">Run it</th></tr></thead>
        <tbody>
          <JobRow id="scrape" name="Check for new GRs" what={`Reads the GR site, stores new GRs, tags them and sends WhatsApp alerts to matching subscribers. Also reads deeper for GRs listed late: ${(w.jobs.scrape.sweeps ?? []).map((s) => `${s.name}, ${s.pages} pages`).join("; ") || "off"}`} job={w.jobs.scrape} timeZone={w.timeZone} />
          <JobRow id="cleanup" name="Clean up old GRs" what={keepDays ? `Removes GRs older than ${plural(keepDays, "day")}` : "Off: every GR is kept"} off={!keepDays} job={w.jobs.cleanup} timeZone={w.timeZone} />
        </tbody>
      </table>
    </div>
  );
}

function JobRow({ id, name, what, job, timeZone, off = false }: { id: JobName; name: string; what: string; job: Job; timeZone: string; off?: boolean }) {
  const { startJob, checkHealth } = useConsole();
  const [starting, setStarting] = useState(false);
  const cron = describeCron(job.schedule, timeZone);
  const { last, running } = job;

  async function start() {
    setStarting(true);
    if (await startJob(id)) window.setTimeout(() => void checkHealth(), 3000);
    setStarting(false);
  }
  return (
    <tr>
      <td><div className="gr-title">{name}</div><div className="tiny muted">{what}</div></td>
      <td className="nowrap">{off ? "—" : cron.words}</td>
      <td className="num nowrap">{last ? <>{fmtDateTime(last.startedAt)}{last.source === "manual" && <div className="tiny muted">started by hand</div>}</> : "—"}</td>
      <td>
        {running ? <Chip tone="neutral">Running</Chip>
          : !last ? <span className="tiny muted">Not run since the worker started</span>
          : last.ok === false ? <><Chip tone="bad">Failed</Chip><div className="tiny muted">{last.error}</div></>
          : <><Chip tone="ok">OK</Chip><div className="tiny muted">{last.summary}</div></>}
      </td>
      <td className="num nowrap">{!off && cron.next ? fmtDateTime(cron.next) : "—"}</td>
      <td className="right"><button type="button" className="btn btn-xs" disabled={off || running || starting} aria-busy={starting} onClick={start}><Icon name="playPlain" size={14} />Run now</button></td>
    </tr>
  );
}

function Deployment({ h }: { h: Health }) {
  const w = workerOf(h);
  const facts: [string, string][] = [
    ["Version", h.api.version ? `${h.api.version} (API image)` : "Not recorded (GIT_SHA is set by CI builds)"],
    ["API", `Up ${fmtDuration(h.api.uptime)} · Node ${h.api.node}`],
    ["Worker", w ? `Up ${fmtDuration(w.uptime)} · ${w.environment} · times in ${w.timeZone}` : "Not reachable"],
    ["GR table", w?.tables?.resolutions || (h.database.ok ? h.database.grTable : "Unknown")],
    ["Users table", w?.tables?.users || (h.database.ok ? h.database.usersTable : "Unknown")],
  ];
  return facts.map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}-value`}>{v}</dd>]);
}
