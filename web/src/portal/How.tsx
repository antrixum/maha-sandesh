import { Link } from "react-router";
import { Icon } from "../components/Icon";
import { useTitle } from "../lib/useTitle";
import { usePortal } from "./PortalContext";

const STEPS: readonly (readonly [title: string, what: string, example: string])[] = [
  ["Your alerts are on", "Your profile is active and not paused. If you chose to skip corrigendums, typo fixes and date extensions stop here.", "An original GR, not a corrigendum, so it carries on."],
  ["Department", "A strict filter. A GR from a department you did not choose never reaches you, whatever else matches.", "Only people who chose Industry, Energy and Labour carry on."],
  ["Action type", "The kind of decision: funds, welfare, tenders, transfers and so on. If you narrowed a department to some action types, only those pass; otherwise your topics apply.", "Welfare and subsidies. People who chose only transfers for this department stop here."],
  ["Who it is for", "Public schemes go to citizens; service rules and postings go to officials. Your role decides which you get.", "For citizens and workers, so officials-only profiles stop here."],
  ["Place", "Statewide GRs reach everyone. A GR for one district or division reaches only people who chose it.", "Pune district only, so it reaches people who chose Pune."],
];

const CASES: readonly (readonly [result: string, tone: string, who: string, chose: string, why: string])[] = [
  ["Sent", "ok", "Mine worker in Pune", "Industry, Energy and Labour; welfare and subsidies; Pune", "Passes all five checks."],
  ["Not sent: stopped at check 2", "neutral", "Contractor in Nashik", "Public Works, tenders", "The GR is from Industry, Energy and Labour, a department this person did not choose."],
  ["Not sent: stopped at check 3", "neutral", "Official in the mining directorate", "Industry, Energy and Labour, transfers only", "Right department, but this person asked for transfers and postings only."],
];

export function How() {
  const { session } = usePortal();
  useTitle("How matching works · MahaSandesh");
  return (
    <div className="container tight narrow">
      <div>
        <h1 className="page-title">How a GR reaches the right people</h1>
        <p className="page-lead">Every new GR is read and tagged: its department, the kind of decision it makes, who it is for and where it applies. Then it passes five checks against each subscriber. A message goes out only if all five pass.</p>
      </div>
      <section className="panel panel-pad example stack" style={{ gap: 12 }} aria-labelledby="ex-h">
        <h2 id="ex-h" className="section-title"><Icon name="file" size={18} />Example: a new GR is published</h2>
        <span style={{ fontWeight: 600, fontSize: 16 }}>Financial aid for mine workers in Pune district</span>
        <dl>
          <div><dt>Department</dt><dd>Industry, Energy and Labour</dd></div>
          <div><dt>Action type</dt><dd>Welfare and subsidies</dd></div>
          <div><dt>Who it is for</dt><dd>Citizens and workers</dd></div>
          <div><dt>Where</dt><dd>Pune district only</dd></div>
        </dl>
      </section>
      <section className="panel" aria-labelledby="steps-h" style={{ overflow: "hidden" }}>
        <div className="list-head"><h2 id="steps-h" className="h2">The five checks</h2></div>
        <ol className="steps">
          {STEPS.map(([title, what, example], i) => (
            <li key={title}>
              <span className="step-n">{i + 1}</span>
              <div><div className="step-t">{title}</div><div className="muted">{what}</div></div>
              <div className="step-ex"><b>In the example:</b> {example}</div>
            </li>
          ))}
        </ol>
      </section>
      <section className="stack" style={{ gap: 12 }} aria-labelledby="cases-h">
        <h2 id="cases-h" className="h2">Who gets it</h2>
        <div className="cases">
          {CASES.map(([result, tone, who, chose, why]) => (
            <div key={who} className="panel case">
              <span className={`status status-${tone}`} style={{ alignSelf: "flex-start" }}>{result}</span>
              <b>{who}</b>
              <span className="small">Chose: {chose}</span>
              <span className="small muted">{why}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="panel panel-pad stack" style={{ gap: 12 }} aria-labelledby="q-h">
        <h2 id="q-h" className="h2">Getting too many or too few?</h2>
        <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>Too many: remove a department, narrow its action types, or remove a district.</li>
          <li>Too few: add a department or choose all its action types. Statewide GRs always come through.</li>
          <li>Corrigendums are skipped unless you turn that off.</li>
        </ul>
        <div className="actions">
          {session ? <Link className="btn btn-primary" to="/my-alerts">Change my alerts</Link>
            : <><Link className="btn btn-primary" to="/alerts">Create an alert profile</Link><Link className="btn" to="/sign-in">Sign in to change yours</Link></>}
        </div>
      </section>
    </div>
  );
}
