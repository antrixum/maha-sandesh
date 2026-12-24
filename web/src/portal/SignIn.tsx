import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { CodeInput, FieldError, PasswordInput, passwordProblem, PhoneInput, ResendCode, Segmented } from "./fields";
import { clock, mask } from "./format";
import { lockSignIn, signInLockedUntil } from "./lock";
import { usePortal } from "./PortalContext";
import type { CodeSent, Session } from "./types";

interface Sent { phone: string; to: string; readyAt: number }
type Mode = "code" | "password" | "reset";

/** There is no sign-up. */
const NOT_REGISTERED = "Not registered yet? Ask your administrator to add your number.";

/** Pages that sign-in may return to. */
export const SIGN_IN_RETURN = /^\/(chat(\/[0-9a-f-]{36})?|latest|translate(\?(doc=(new|[0-9a-f-]{36})|code=[0-9]{18}))?|how|settings)?$/;

export function SignIn() {
  useTitle("Sign in · MahaSandesh");
  const { session } = usePortal();
  const [lockedUntil, setLockedUntil] = useState(signInLockedUntil);
  const [mode, setMode] = useState<Mode>("code");
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [changing, setChanging] = useState(false);
  const [params] = useSearchParams();
  // Only our own pages (SIGN_IN_RETURN): ?next=/ (Ask), /chat/<id> or another page comes back there after signing in.
  const next = SIGN_IN_RETURN.test(params.get("next") ?? "") ? params.get("next")! : "/settings";
  if (session) return <Navigate to={next} replace />;
  const onLocked = (until?: string) => setLockedUntil(lockSignIn(until));
  return (
    <div className="auth-wrap">
      {mode === "password" ? <PasswordStep phone={phone} setPhone={setPhone} onMode={setMode} />
        : lockedUntil ? <Locked until={lockedUntil} />
        : sent ? <CodeStep sent={sent} reset={mode === "reset"} setSent={setSent} onLocked={onLocked} onChangeNumber={() => { setChanging(true); setSent(null); }} />
        : <PhoneStep phone={phone} setPhone={setPhone} reset={mode === "reset"} autoFocus={changing} onSent={setSent} onLocked={onLocked} onMode={setMode} />}
    </div>
  );
}

function MethodChoice({ mode, onMode }: { mode: Mode; onMode: (m: Mode) => void }) {
  return <Segmented label="Sign in with" value={mode === "password" ? "password" : "code"} onChange={onMode}
    options={[["code", "WhatsApp code"], ["password", "Password"]]} />;
}

function PasswordStep({ phone, setPhone, onMode }: { phone: string; setPhone: (v: string) => void; onMode: (m: Mode) => void }) {
  const { saveSession } = usePortal();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (phone.length !== 10) return setError("Enter your 10-digit mobile number.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      const data = await request<Session>("/api/auth/login-password", { method: "POST", body: { phone, password } });
      saveSession({ token: data.token, user: data.user }); // SignIn then goes to next, or Settings
    } catch (err) {
      const data = err instanceof ApiError ? err.data : {};
      if (data.code === "password_locked") {
        setError(<>Too many wrong passwords. Try again after {clock(new Date(data.locked_until || Date.now() + 15 * 60e3))}, or <button className="link-btn" type="button" onClick={() => onMode("code")}>sign in with a WhatsApp code</button>.</>);
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel auth-card" aria-labelledby="si-hp">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="login" size={22} /></span>
        <div><h1 id="si-hp">Sign in</h1><p className="muted" style={{ margin: "2px 0 0" }}>to your alerts and the GR assistant</p></div>
      </div>
      <MethodChoice mode="password" onMode={onMode} />
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="si-phone">Mobile number</label>
          <PhoneInput id="si-phone" value={phone} onChange={setPhone} />
        </div>
        <div className="field">
          <label htmlFor="si-pass">Password</label>
          <PasswordInput id="si-pass" value={password} onChange={setPassword} autoComplete="current-password" />
        </div>
        <FieldError>{error}</FieldError>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}>Sign in</button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>
        <button className="link-btn" type="button" onClick={() => onMode("reset")}>Forgot password?</button>{" · "}
        {NOT_REGISTERED}
      </p>
    </section>
  );
}

const requestCode = (phone: string) => request<CodeSent>("/api/auth/request-code", { method: "POST", body: { phone, purpose: "login" } });
const readyIn = (seconds?: number) => Date.now() + (seconds || 60) * 1000;

function PhoneStep({ phone, setPhone, reset, autoFocus, onSent, onLocked, onMode }: {
  phone: string; setPhone: (v: string) => void; reset: boolean; autoFocus: boolean; onSent: (s: Sent) => void;
  onLocked: (until?: string) => void; onMode: (m: Mode) => void;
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
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel auth-card" aria-labelledby="si-h1">
      <div className="card-head">
        <span className="tile tile-solid"><Icon name="login" size={22} /></span>
        {reset
          ? <div><h1 id="si-h1">Reset your password</h1><p className="muted" style={{ margin: "2px 0 0" }}>We send a code on WhatsApp; then choose a new password.</p></div>
          : <div><h1 id="si-h1">Sign in</h1><p className="muted" style={{ margin: "2px 0 0" }}>to your alerts and the GR assistant</p></div>}
      </div>
      {!reset && <MethodChoice mode="code" onMode={onMode} />}
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="si-phone">WhatsApp mobile number</label>
          <PhoneInput id="si-phone" value={phone} onChange={setPhone} autoFocus={autoFocus} />
        </div>
        <FieldError>{error}</FieldError>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}><Icon name="msg" size={18} />Send code on WhatsApp</button>
      </form>
      <p className="small muted" style={{ margin: 0 }}>{reset
        ? <button className="link-btn" type="button" onClick={() => onMode("password")}>Back to sign in with password</button>
        : NOT_REGISTERED}</p>
      <p className="tiny muted" style={{ margin: 0 }}>By signing in you agree to our <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>, and to receive Government Resolution alerts, account notifications and verification codes from MahaSandesh by SMS and WhatsApp at this number. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.</p>
    </section>
  );
}

function CodeStep({ sent, reset, setSent, onLocked, onChangeNumber }: {
  sent: Sent; reset: boolean; setSent: (s: Sent) => void; onLocked: (until?: string) => void; onChangeNumber: () => void;
}) {
  const { saveSession, toast } = usePortal();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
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
    if (reset && passwordProblem(password)) return setError(passwordProblem(password));
    setBusy(true);
    try {
      const body = reset ? { phone: sent.phone, code, new_password: password } : { phone: sent.phone, code };
      const data = await request<Session>("/api/auth/verify-code", { method: "POST", body });
      if (reset) toast("Your new password is set.");
      saveSession({ token: data.token, user: data.user }); // SignIn then goes to next, or Settings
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
          {!reset && <FieldError id="si-code-msg">{error}</FieldError>}
        </div>
        {reset && (
          <div className="field">
            <label htmlFor="si-newpass">New password</label>
            <PasswordInput id="si-newpass" value={password} onChange={setPassword} autoComplete="new-password" describedBy="si-code-msg" />
            <span className="hint">At least 8 characters, not only numbers. You are signed out everywhere else.</span>
            <FieldError id="si-code-msg">{error}</FieldError>
          </div>
        )}
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} aria-busy={busy}>{reset ? "Set password and sign in" : "Sign in"}</button>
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
