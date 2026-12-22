import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { FieldError, PasswordInput, passwordProblem, PhoneInput, Segmented } from "./fields";
import { ROLE_BY_ID } from "../data/reference";
import { freshChoices } from "./choices";
import { mask } from "./format";
import { usePortal } from "./PortalContext";
import type { CodeSent, Session } from "./types";

/** WhatsApp alerts: what they are and the sign-up. Someone signed in already has a profile:
 *  their alerts are under Settings, in the account menu. */
export function Alerts() {
  useTitle("WhatsApp alerts · MahaSandesh");
  const { session } = usePortal();
  if (session) return <Navigate to="/settings" replace />;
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
          <Link className="small" to="/latest" style={{ fontWeight: 500 }}>See the latest GRs <Icon name="arrow" size={14} /></Link>
        </div>
        <SignupCard />
      </section>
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

function SignupCard() {
  const navigate = useNavigate();
  // ?role=<id> (the landing page's "who it's for"): their alerts start from that role's choices.
  const role = ROLE_BY_ID[useSearchParams()[0].get("role") ?? ""];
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
        signupDraft.current = role ? freshChoices(role.id) : null;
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
      signupDraft.current = role ? freshChoices(role.id) : null; // fresh choices for a new profile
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
      {role && <p className="notice notice-info"><Icon name="user" /><span>Your alerts start with what matters to a <strong>{role.name.toLowerCase()}</strong>. You choose the details next.</span></p>}
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="su-phone">WhatsApp mobile number</label>
          <PhoneInput id="su-phone" value={phone} onChange={setPhone} describedBy="su-phone-hint" />
          <span id="su-phone-hint" className="hint">{method === "code"
            ? "We send a 6-digit code on WhatsApp to confirm it is yours."
            : "Alerts start once you confirm this number with a WhatsApp code, from Settings."}</span>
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
