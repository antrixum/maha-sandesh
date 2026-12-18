import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { CodeInput, FieldError, PhoneInput, ResendCode } from "./fields";
import { clock, mask } from "./format";
import { lockSignIn, signInLockedUntil } from "./lock";
import { usePortal } from "./PortalContext";
import type { CodeSent, Session } from "./types";

interface Sent { phone: string; to: string; readyAt: number }

export function SignIn() {
  useTitle("Sign in · MahaSandesh");
  const { session } = usePortal();
  const [lockedUntil, setLockedUntil] = useState(signInLockedUntil);
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [changing, setChanging] = useState(false);
  if (session) return <Navigate to="/my-alerts" replace />;
  const onLocked = (until?: string) => setLockedUntil(lockSignIn(until));
  return (
    <div className="auth-wrap">
      {lockedUntil ? <Locked until={lockedUntil} />
        : sent ? <CodeStep sent={sent} setSent={setSent} onLocked={onLocked} onChangeNumber={() => { setChanging(true); setSent(null); }} />
        : <PhoneStep phone={phone} setPhone={setPhone} autoFocus={changing} onSent={setSent} onLocked={onLocked} />}
    </div>
  );
}

const requestCode = (phone: string) => request<CodeSent>("/api/auth/request-code", { method: "POST", body: { phone, purpose: "login" } });
const readyIn = (seconds?: number) => Date.now() + (seconds || 60) * 1000;

function PhoneStep({ phone, setPhone, autoFocus, onSent, onLocked }: {
  phone: string; setPhone: (v: string) => void; autoFocus: boolean; onSent: (s: Sent) => void; onLocked: (until?: string) => void;
}) {
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (phone.length !== 10) return setError("Enter your 10-digit WhatsApp mobile number.");
    setBusy(true);
    try {
      const data = await requestCode(phone);
      onSent({ phone, to: data.sent_to || mask(phone), readyAt: readyIn(data.resend_in) });
    } catch (err) {
      const data = err instanceof ApiError ? err.data : {};
      if (data.code === "locked") onLocked(data.locked_until);
      else if (data.code === "too_soon") onSent({ phone, to: mask(phone), readyAt: readyIn(data.resend_in) });
      else if (data.code === "not_found") setError(<>No alert profile uses this number. <Link to="/">Create one</Link>.</>);
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel auth-card" aria-labelledby="si-h1">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="login" size={22} /></span>
        <div><h1 id="si-h1">Sign in</h1><p className="muted" style={{ margin: "2px 0 0" }}>to change or pause your GR alerts</p></div>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="si-phone">WhatsApp mobile number</label>
          <PhoneInput id="si-phone" value={phone} onChange={setPhone} autoFocus={autoFocus} />
        </div>
        <FieldError>{error}</FieldError>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}><Icon name="msg" size={18} />Send code on WhatsApp</button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>Not registered yet? <Link to="/">Create an alert profile</Link></p>
    </section>
  );
}

function CodeStep({ sent, setSent, onLocked, onChangeNumber }: {
  sent: Sent; setSent: (s: Sent) => void; onLocked: (until?: string) => void; onChangeNumber: () => void;
}) {
  const { saveSession, toast } = usePortal();
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function fail(err: unknown) {
    if (err instanceof ApiError && err.data.code === "locked") onLocked(err.data.locked_until);
    else setError(errorText(err));
  }
  async function verify(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6) {
      setInvalid(true);
      setError("Enter the 6-digit code from WhatsApp.");
      return;
    }
    setBusy(true);
    try {
      const data = await request<Session>("/api/auth/verify-code", { method: "POST", body: { phone: sent.phone, code } });
      saveSession({ token: data.token, user: data.user }); // SignIn then goes to My alerts
    } catch (err) {
      setInvalid(true);
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  async function resend() {
    try {
      const data = await requestCode(sent.phone);
      setSent({ ...sent, to: data.sent_to || sent.to, readyAt: readyIn(data.resend_in) });
      setCode("");
      setInvalid(false);
      setError("");
      toast("A new code is on its way on WhatsApp.");
    } catch (err) {
      fail(err);
    }
  }
  return (
    <section className="panel auth-card" aria-labelledby="si-h2">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="shield" size={22} /></span>
        <div><h2 id="si-h2">Enter your code</h2><p className="muted small" style={{ margin: "2px 0 0" }}>Sent on WhatsApp to {sent.to}. <button className="link-btn" type="button" onClick={onChangeNumber}>Change number</button></p></div>
      </div>
      <form className="form" noValidate onSubmit={verify}>
        <div className="field">
          <label htmlFor="si-code">6-digit code</label>
          <CodeInput id="si-code" describedBy="si-code-msg" autoFocus value={code} onChange={(v) => { setCode(v); setInvalid(false); }} invalid={invalid} />
          <FieldError id="si-code-msg">{error}</FieldError>
        </div>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}>Sign in</button>
      </form>
      <p className="small muted" style={{ margin: 0 }}><ResendCode readyAt={sent.readyAt} onResend={resend} /></p>
    </section>
  );
}

function Locked({ until }: { until: Date }) {
  return (
    <section className="panel auth-card" aria-labelledby="si-h3">
      <div className="card-head">
        <span className="tile tile-lg" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}><Icon name="lock" size={22} /></span>
        <div><h2 id="si-h3">Try again in 15 minutes</h2><p className="muted small" style={{ margin: "2px 0 0" }}>After 3 wrong codes we pause sign-in for this number, to keep your alerts safe.</p></div>
      </div>
      <div className="notice notice-warn"><Icon name="clock" /><span>Sign-in paused until {clock(until)}. Your alerts keep arriving as usual.</span></div>
      <Link className="btn btn-lg" to="/">Back to home</Link>
      <p className="small muted" style={{ margin: 0 }}>To stop alerts right away, reply STOP to any MahaSandesh message.</p>
    </section>
  );
}
