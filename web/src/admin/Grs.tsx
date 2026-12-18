import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import { useTitle } from "../lib/useTitle";
import { GR_PAGE, NO_GR_FILTER, useConsole, type AdminGr, type GrFilter } from "./ConsoleContext";
import { count, deptName, fmtTime, plural } from "./format";
import { Bars, EmptyState, ErrorState, Kpi, SearchBox, Skeleton } from "./ui";
import { followersOf } from "./users";

const PERIODS = [7, 14, 30, 90];

interface DeptCount { key: string; code: number | null; name: string; n: number }

/** GRs per department, the busiest first. The key "" is for GRs without a department. */
function countByDept(grs: readonly AdminGr[]): DeptCount[] {
  const counts = new Map<number | null, number>();
  for (const g of grs) counts.set(g.department, (counts.get(g.department) ?? 0) + 1);
  return [...counts].map(([code, n]) => ({ key: String(code ?? ""), code, name: deptName(code), n })).sort((a, b) => b.n - a.n || (a.code ?? Infinity) - (b.code ?? Infinity));
}

export function Grs() {
  useTitle("GRs · MahaSandesh admin");
  const { grs: { data, at, error }, days, ensureGrs, reloadGrs, users, ensureUsers, grFilter: f, setGrFilter, startJob } = useConsole();
  const [starting, setStarting] = useState(false);
  useEffect(ensureGrs, [ensureGrs]);
  useEffect(ensureUsers, [ensureUsers]);

  const grs = data?.grs;
  const depts = useMemo(() => countByDept(grs ?? []), [grs]);
  const followers = useMemo(() => {
    const list = users.data;
    return list && new Map(depts.map((d) => [d.code, followersOf(list, d.code)]));
  }, [users.data, depts]);

  // A department chosen for another period may have no GRs in this one: show all then.
  const dept = depts.some((d) => d.key === f.dept) ? f.dept : "all";
  const q = f.q.trim().toLowerCase();
  const rows = (grs ?? []).filter((g) =>
    (dept === "all" || String(g.department ?? "") === dept) && (!q || g.code.includes(q) || (g.title || "").toLowerCase().includes(q)));
  const shown = rows.slice(0, f.limit);
  const change = (part: Partial<GrFilter>) => setGrFilter({ ...f, limit: GR_PAGE, ...part });

  return (
    <main className="wrap page">
      <div className="page-head">
        <div>
          <h1>GRs</h1>
          <p className="sub muted"><Icon name="scan" size={14} /><span>From gr.maharashtra.gov.in{data?.table ? ` · table ${data.table}` : ""} · the worker checks on its schedule (see System health)</span></p>
        </div>
        <button type="button" className="btn btn-primary" disabled={starting} aria-busy={starting} onClick={() => { setStarting(true); void startJob("scrape").finally(() => setStarting(false)); }}><Icon name="refresh" />Check for new GRs now</button>
      </div>

      <div className="kpis kpis-4">{grs && <Kpis grs={grs} days={days} depts={depts} followers={followers} />}</div>

      <section className="card flush" aria-labelledby="grs-h">
        <div className="toolbar">
          <h2 id="grs-h">Published GRs</h2>
          <SearchBox label="Search GRs" placeholder="GR number or subject" value={f.q} onChange={(v) => change({ q: v })} />
          <select className="select" aria-label="Department" value={dept} onChange={(e) => change({ dept: e.target.value })}>
            <option value="all">All departments</option>
            {[...depts].sort((a, b) => a.name.localeCompare(b.name)).map((d) => <option key={d.key} value={d.key}>{d.name} ({d.n})</option>)}
          </select>
          <select className="select" aria-label="Period" value={days} onChange={(e) => { change({}); reloadGrs(Number(e.target.value)); }}>
            {PERIODS.map((n) => <option key={n} value={n}>Last {n} days</option>)}
          </select>
          <span className="tiny muted push">{at ? `Updated ${fmtTime(at)}` : ""}</span>
          <button type="button" className="btn btn-sm" onClick={() => reloadGrs()}><Icon name="refresh" />Refresh</button>
        </div>
        {grs
          ? rows.length ? <Table rows={shown} followers={followers} />
            : grs.length ? <EmptyState title="No GRs match" text="Try another department or search." onClear={() => setGrFilter(NO_GR_FILTER)} />
            : <EmptyState title={`No GRs in the last ${days} days`} text="The table is empty for this period. Older GRs are removed by the clean-up job." />
          : error ? <ErrorState title="GRs could not be loaded" text={error} onRetry={() => reloadGrs()} />
          : <Skeleton label="Loading GRs…" />}
        <div className="table-foot tiny muted row-wrap gap-12">
          <span>{grs && rows.length > 0 && `Showing ${shown.length} of ${plural(rows.length, "GR")}${rows.length !== grs.length ? ` (${grs.length} in the last ${days} days)` : ` from the last ${days} days`}`}</span>
          {rows.length > shown.length && <button type="button" className="btn btn-sm" onClick={() => change({ limit: f.limit + 200 })}>Show more</button>}
        </div>
      </section>

      <section className="card" aria-labelledby="grd-h">
        <h2 id="grd-h" className="card-title"><Icon name="chart" size={20} />GRs by department</h2>
        <p className="tiny muted">{grs && `${plural(grs.length, "GR")} published in the last ${days} days, by the department that issued them.`}</p>
        <Bars wide empty="No GRs in this period." rows={grs
          ? depts.map(({ name, n }) => ({ name, n, label: `${n} · ${Math.round((n / grs.length) * 100)}%` }))
          : error ? "Not available." : "Loading…"} />
      </section>
    </main>
  );
}

type Followers = Map<number | null, number> | null;

function Kpis({ grs, days, depts, followers }: { grs: AdminGr[]; days: number; depts: DeptCount[]; followers: Followers }) {
  const now = Date.now();
  const todayIst = new Date(now + 330 * 60000).toISOString().slice(0, 10).replace(/-/g, "");
  const today = grs.filter((g) => g.code.startsWith(todayIst)).length;
  const week = grs.filter((g) => g.published.date && now - g.published.date.getTime() <= 7 * 86400000).length;
  const top = depts.at(0);
  const reach = followers && grs.filter((g) => (followers.get(g.department) ?? 0) > 0).length;
  return (
    <>
      <Kpi label={`GRs, last ${days} days`} value={count(grs.length)} note={`${today} today · ${week} in the last 7 days`} icon="file" />
      <Kpi label="Departments publishing" value={String(depts.length)} note={`in the last ${days} days`} icon="building" />
      <Kpi label="Busiest department" value={top?.name ?? "None"} text note={top ? plural(top.n, "GR") : ""} icon="chart" />
      <Kpi label="From followed departments" value={reach == null ? "…" : count(reach)} note="GRs from a department at least one active subscriber follows" icon="users" />
    </>
  );
}

function Table({ rows, followers }: { rows: AdminGr[]; followers: Followers }) {
  return (
    <div className="table-scroll">
      <table className="data grs-table">
        <thead><tr>
          <th scope="col">Published</th><th scope="col">Department</th><th scope="col">Subject and GR number</th>
          <th scope="col" className="right">Active subscribers following the department</th>
        </tr></thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.code}>
              <td className="muted num nowrap">{g.published.text}</td>
              <td><span className="chip chip-neutral" style={{ whiteSpace: "normal" }}>{deptName(g.department)}</span></td>
              <td><div className="gr-title" lang="mr">{g.title}</div><div className="gr-meta num">GR {g.code}{g.pdf && <> · <a href={g.pdf} target="_blank" rel="noopener">PDF</a></>}</div></td>
              <td className="right num">{followers?.get(g.department) ?? "…"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
