import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { Icon } from "../components/Icon";
import { DEPARTMENTS } from "../data/reference";
import { request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { deptName, grDate, translatePath } from "./format";
import { usePortal } from "./PortalContext";
import type { Gr } from "./types";

/** Every GR as it is published, for anyone. */
export function Latest() {
  useTitle("Latest GRs · MahaSandesh");
  const { session } = usePortal();
  return (
    <div className="container">
      <div className="title-row">
        <div>
          <h1 id="latest-h" className="page-title">Latest GRs</h1>
          <p className="page-lead">Government Resolutions from gr.maharashtra.gov.in, newest first, with the official PDF and an English reading. New GRs are checked every 10 minutes.</p>
        </div>
      </div>
      {!session && (
        <section className="panel alerts-promo" aria-labelledby="promo-h">
          <span className="tile"><Icon name="bell" size={20} /></span>
          <div className="stack" style={{ gap: 2 }}>
            <strong id="promo-h">Get only the GRs that concern you, on WhatsApp</strong>
            <span className="small muted">Free. Choose your work, departments and district; we send each matching GR the day it is published.</span>
          </div>
          <Link className="btn btn-primary" to="/alerts">Get free alerts</Link>
        </section>
      )}
      <LatestGrs />
    </div>
  );
}

const PAGE = 20;
const MAX = 100;
const SORTED_DEPARTMENTS = [...DEPARTMENTS].sort((a, b) => a.name.localeCompare(b.name));

function LatestGrs() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? ""; // a GR number or words from the title (the landing page sends GR numbers here)
  const [typed, setTyped] = useState(q);
  const [dept, setDept] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  const [grs, setGrs] = useState<Gr[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => setTyped(q), [q]);
  useEffect(() => { // the address follows the box, a moment after typing stops
    if (typed.trim() === q) return undefined;
    const timer = window.setTimeout(() => { setParams(typed.trim() ? { q: typed.trim() } : {}, { replace: true }); setLimit(PAGE); }, 350);
    return () => window.clearTimeout(timer);
  }, [typed, q, setParams]);

  useEffect(() => {
    let stale = false;
    const query = new URLSearchParams({ limit: String(limit) });
    if (dept) query.set("departments", dept);
    if (q) query.set("q", q);
    request<{ grs?: Gr[] }>(`/api/grs?${query}`).then(
      (data) => { if (!stale) { setGrs(data.grs ?? []); setFailed(false); } },
      () => { if (!stale) { setGrs(null); setFailed(true); } },
    );
    return () => { stale = true; };
  }, [dept, limit, attempt, q]);

  return (
    <section className="panel" aria-labelledby="latest-h" style={{ overflow: "hidden" }}>
      <div className="list-head">
        <label className="gr-search">
          <Icon name="search" />
          <span className="sr-only">Search GRs</span>
          <input type="search" className="input" placeholder="GR number or words from the subject" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <label className="list-tools"><Icon name="filter" />Department
          <select className="select" value={dept} onChange={(e) => { setDept(e.target.value); setLimit(PAGE); }}>
            <option value="">All departments</option>
            {SORTED_DEPARTMENTS.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </select>
        </label>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th scope="col">Date</th><th scope="col">Department</th><th scope="col">Subject</th><th scope="col">Read</th></tr></thead>
          <tbody>
            {grs ? (grs.length ? grs.map((g) => <GrRow key={g.code} gr={g} />)
              : <MessageRow>{q ? <>No GR matches “{q}”{dept ? " in this department" : ""}. Older GRs are still being added.</> : <>No GRs found{dept ? " for this department yet" : ""}.</>}</MessageRow>)
              : failed ? <MessageRow>We couldn't load the latest GRs. <button type="button" className="link-btn" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button></MessageRow>
              : Array.from({ length: 6 }, (_, i) => <SkeletonRow key={i} />)}
          </tbody>
        </table>
      </div>
      <div className="list-foot">
        {grs && grs.length >= limit && limit < MAX && <button className="link-btn" type="button" onClick={() => setLimit(Math.min(MAX, limit + PAGE))}>Show more GRs</button>}
      </div>
    </section>
  );
}

function MessageRow({ children }: { children: ReactNode }) {
  return <tr><td colSpan={4} className="empty" style={{ textAlign: "center" }}>{children}</td></tr>;
}

function SkeletonRow() {
  return (
    <tr>
      <td className="date"><div className="skeleton" style={{ width: 80 }} /></td>
      <td className="dept"><div className="skeleton" style={{ width: 140 }} /></td>
      <td className="subject"><div className="skeleton" /><div className="skeleton" style={{ width: "60%", marginTop: 8 }} /></td>
      <td className="read"><div className="skeleton" style={{ width: 100, marginLeft: "auto" }} /></td>
    </tr>
  );
}

function GrRow({ gr }: { gr: Gr }) {
  return (
    <tr>
      <td className="date">{grDate(gr.date)}</td>
      <td className="dept"><span className="chip">{deptName(gr.department)}</span></td>
      <td className="subject">{gr.title}<div className="gr-code">GR {gr.code}</div></td>
      <td className="read">
        {gr.pdf && <a href={gr.pdf} target="_blank" rel="noopener"><Icon name="download" />PDF</a>}
        <Link to={translatePath(gr.code)}><Icon name="translate" />English</Link>
      </td>
    </tr>
  );
}
