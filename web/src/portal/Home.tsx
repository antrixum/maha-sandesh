import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Icon } from "../components/Icon";
import { DEPARTMENTS } from "../data/reference";
import { ApiError, errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { FieldError, PasswordInput, passwordProblem, PhoneInput, Segmented } from "./fields";
import { deptName, grDate, mask, translatePath } from "./format";
import { usePortal } from "./PortalContext";
import type { CodeSent, Gr, Session } from "./types";

export function Home() {
  useTitle("MahaSandesh: Maharashtra GR alerts on WhatsApp");
  const { session } = usePortal();
  return (
    <div className="container">
      <section className="panel hero">
        <div className="hero-copy">
          <span className="tag"><Icon name="bell" size={14} />Free GR alerts for Maharashtra</span>
          <h1>Government Resolutions that concern you, on WhatsApp the day they are published</h1>
          <p className="hero-lead">Tell us your work, departments and district. When the Government of Maharashtra publishes a GR that matches, you get a short summary and the PDF link on WhatsApp.</p>
          <ul className="points">
            <li><span className="tile"><Icon name="shield" size={20} /></span><span>Free. Every GR comes straight from gr.maharashtra.gov.in, with the official PDF.</span></li>
            <li><span className="tile"><Icon name="filter" size={20} /></span><span>Only what matches your choices: no daily flood of every circular.</span></li>
            <li><span className="tile"><Icon name="pause" size={20} /></span><span>Pause or change your alerts any time. Reply STOP on WhatsApp to stop.</span></li>
          </ul>
        </div>
        {session ? <YourAlertsCard /> : <SignupCard />}
      </section>
      <LatestGrs />
      <section aria-labelledby="how-h" className="stack" style={{ gap: 16 }}>
        <div className="row-baseline"><h2 id="how-h" className="h2">How matching works</h2><Link className="small" to="/how" style={{ fontWeight: 500 }}>The five checks, with examples</Link></div>
        <div className="how-grid">
          <div className="panel how-card">
            <span className="tile tile-lg"><Icon name="scan" size={22} /></span>
            <h3>We read every new GR</h3>
            <p>Each GR on gr.maharashtra.gov.in is tagged by department, action, who it affects and where.</p>
          </div>
          <div className="panel how-card">
            <span className="tile tile-lg"><Icon name="target" size={22} /></span>
            <h3>We match it to your choices</h3>
            <p>Department is a strict filter. Your work, topics and district narrow it further.</p>
          </div>
          <div className="panel how-card">
            <span className="tile tile-lg"><Icon name="msg" size={22} /></span>
            <h3>You get one WhatsApp message</h3>
            <p>A short English summary, the Marathi title, the department, the date and the official PDF link.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Signed in: their own alerts, not a sign-up form. */
function YourAlertsCard() {
  const { session } = usePortal();
  const user = session?.user;
  const departments = user?.preferred_departments?.length ?? 0;
  const state = !user ? "" : user.is_active === false ? "Your alerts are paused."
    : user.phone_verified === false ? "Your number is not confirmed yet, so no alerts are sent. Confirm it on My alerts."
    : user.role_preset === "ALL_RESOLUTIONS" ? "You get every GR."
    : departments ? `You get GRs from ${departments} ${departments === 1 ? "department" : "departments"} that match your choices.`
    : "You get GRs that match your choices.";
  return (
    <section className="panel signup-card" aria-labelledby="yours-h">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="bell" size={22} /></span>
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Signed in{user?.first_name ? ` as ${user.first_name}` : ""}</span>
          <h2 id="yours-h">Your alert profile</h2>
        </div>
      </div>
      <p className="small">Alerts go to WhatsApp on {mask((user?.phone ?? "").slice(-10))}. {state}</p>
      <div className="stack" style={{ gap: 8 }}>
        <Link className="btn btn-primary btn-block" to="/my-alerts"><Icon name="bell" />Change my alerts</Link>
        <Link className="btn btn-block" to="/"><Icon name="msg" />Ask a question</Link>
      </div>
    </section>
  );
}

function SignupCard() {
  const navigate = useNavigate();
  const { pending, setPending, signupDraft, saveSession } = usePortal();
  const [method, setMethod] = useState<"code" | "password">("code");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState(pending?.phone ?? "");
  const [first, setFirst] = useState(pending?.first_name ?? "");
  const [last, setLast] = useState(pending?.last_name ?? "");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const first_name = first.trim();
    const last_name = last.trim();
    if (phone.length !== 10) return setError("Enter your 10-digit WhatsApp mobile number.");
    if (!first_name) return setError("Enter your first name.");
    if (method === "password" && passwordProblem(password)) return setError(passwordProblem(password));
    if (!consent) return setError("Tick the box to agree to receive alerts on WhatsApp and SMS.");
    setError(null);
    setBusy(true);
    const person = { phone, first_name, last_name };
    if (method === "password") {
      try {
        const data = await request<Session>("/api/auth/signup-password", { method: "POST", body: { ...person, password, messaging_consent: true } });
        signupDraft.current = null;
        setPending(null);
        saveSession({ token: data.token, user: data.user });
        navigate("/choose");
      } catch (err) {
        if (err instanceof ApiError && err.data.code === "exists") {
          setError(<>This number already has a profile. <Link to="/sign-in">Sign in</Link>, or use Forgot password there.</>);
        } else {
          setError(errorText(err));
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const data = await request<CodeSent>("/api/auth/request-code", { method: "POST", body: { ...person, purpose: "signup", messaging_consent: true } });
      signupDraft.current = null; // fresh choices for a new profile
      setPending({ ...person, sent_to: data.sent_to || mask(phone), sent_at: Date.now(), resend_in: data.resend_in || 60 });
      navigate("/choose");
    } catch (err) {
      const data = err instanceof ApiError ? err.data : {};
      if (data.code === "exists") {
        setError(<>This number already has an alert profile. <Link to="/sign-in">Sign in to change it</Link>.</>);
      } else if (data.code === "too_soon") {
        // A code was sent a moment ago: carry on to step 2 with it.
        setPending({ ...person, sent_to: mask(phone), sent_at: Date.now(), resend_in: data.resend_in || 60 });
        navigate("/choose");
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel signup-card" aria-labelledby="signup-h">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="bell" size={22} /></span>
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Step 1 of 2</span>
          <h2 id="signup-h">Create your alert profile</h2>
        </div>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="su-phone">WhatsApp mobile number</label>
          <PhoneInput id="su-phone" value={phone} onChange={setPhone} describedBy="su-phone-hint" />
          <span id="su-phone-hint" className="hint">{method === "code"
            ? "We send a 6-digit code on WhatsApp to confirm it is yours."
            : "Alerts start once you confirm this number with a WhatsApp code, from My alerts."}</span>
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="su-first">First name</label>
            <input id="su-first" className="input" type="text" autoComplete="given-name" required value={first} onChange={(e) => setFirst(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="su-last">Last name <span className="optional">Optional</span></label>
            <input id="su-last" className="input" type="text" autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <span className="field-label" id="su-method">Sign in with</span>
          <Segmented label="Sign in with" value={method} onChange={(m) => { setMethod(m); setError(null); }}
            options={[["code", "WhatsApp code"], ["password", "Password"]]} />
        </div>
        {method === "password" && (
          <div className="field">
            <label htmlFor="su-pass">Password</label>
            <PasswordInput id="su-pass" value={password} onChange={setPassword} autoComplete="new-password" describedBy="su-pass-hint" />
            <span id="su-pass-hint" className="hint">At least 8 characters, not only numbers.</span>
          </div>
        )}
        <label className="check">
          <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>I agree to receive Government Resolution alerts, account notifications and verification codes from MahaSandesh (Antrixum Systems Pvt Ltd) by SMS and WhatsApp at the number above. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. I agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span>
        </label>
        <FieldError>{error}</FieldError>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}>{method === "code" ? <><Icon name="msg" size={18} />Send code and choose alerts</> : <><Icon name="user" size={18} />Create profile and choose alerts</>}</button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>Already receiving alerts? <Link to="/sign-in">Sign in to change them</Link></p>
    </section>
  );
}

const PAGE = 20;
const MAX = 100;
const SORTED_DEPARTMENTS = [...DEPARTMENTS].sort((a, b) => a.name.localeCompare(b.name));

function LatestGrs() {
  const { pathname, key } = useLocation();
  const section = useRef<HTMLElement>(null);
  const [dept, setDept] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  const [grs, setGrs] = useState<Gr[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (pathname === "/latest") section.current?.scrollIntoView();
  }, [pathname, key]);

  useEffect(() => {
    let stale = false;
    const q = new URLSearchParams({ limit: String(limit) });
    if (dept) q.set("departments", dept);
    request<{ grs?: Gr[] }>(`/api/grs?${q}`).then(
      (data) => { if (!stale) { setGrs(data.grs ?? []); setFailed(false); } },
      () => { if (!stale) { setGrs(null); setFailed(true); } },
    );
    return () => { stale = true; };
  }, [dept, limit, attempt]);

  return (
    <section id="latest" ref={section} className="panel" aria-labelledby="latest-h" style={{ overflow: "hidden" }}>
      <div className="list-head">
        <h2 id="latest-h" className="h2"><Icon name="file" size={20} />Latest GRs</h2>
        <span className="small muted" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Icon name="clock" />New GRs are checked every 10 minutes.</span>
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
              : <MessageRow>No GRs found{dept ? " for this department yet" : ""}.</MessageRow>)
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
