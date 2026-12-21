import { useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { ApiError, errorText, request } from "../lib/api";
import { CodeInput, FieldError, PasswordInput, passwordProblem, ResendCode } from "./fields";
import { clock, mask } from "./format";
import { usePortal } from "./PortalContext";
import type { CodeSent, PortalUser, Session } from "./types";

/** My alerts: confirming the number by code (needed for alerts), and the password. */
export function Account({ user }: { user: PortalUser }) {
  return (
    <section className="panel panel-pad stack" style={{ gap: 16 }} aria-labelledby="acct-h">
      <h2 id="acct-h" className="h2">Sign-in</h2>
      {user.phone_verified === false && <ConfirmNumber phone={user.phone} />}
      <Password hasPassword={Boolean(user.has_password)} confirmed={user.phone_verified !== false} />
    </section>
  );
}

// These calls use `request` with the token, not `authed`: a wrong code or a wrong
// current password is a 401/400 that must not sign the person out.
function ConfirmNumber({ phone }: { phone: string }) {
  const { session, saveSession, toast } = usePortal();
  const token = session?.token;
  const last10 = phone.slice(-10);
  const [readyAt, setReadyAt] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  function fail(err: unknown) {
    const data = err instanceof ApiError ? err.data : {};
    if (data.code === "locked") setError(`Too many wrong codes. Try again after ${clock(new Date(data.locked_until || Date.now() + 15 * 60e3))}.`);
    else if (data.code === "too_soon") setReadyAt(Date.now() + (data.resend_in || 60) * 1000);
    else setError(errorText(err));
  }
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const data = await request<CodeSent>("/api/auth/request-code", { method: "POST", body: { phone: last10, purpose: "login" } });
      setReadyAt(Date.now() + (data.resend_in || 60) * 1000);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  async function verify(e?: FormEvent) {
    e?.preventDefault();
    if (code.length !== 6) {
      setInvalid(true);
      return setError("Enter the 6-digit code from WhatsApp.");
    }
    setBusy(true);
    try {
      // Sent with this session, so the password stays.
      const data = await request<Session>("/api/auth/verify-code", { method: "POST", body: { phone: last10, code }, token });
      saveSession({ token: data.token, user: data.user });
      toast("Number confirmed. Your alerts start with the next matching GR.");
    } catch (err) {
      setInvalid(true);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="notice notice-warn"><Icon name="alert" /><span>Your number is not confirmed yet, so we send no alerts. Confirm it with a code on WhatsApp.</span></div>
      {readyAt === null ? (
        <div><button className="btn" type="button" disabled={busy} aria-busy={busy} onClick={send}><Icon name="msg" />Send code to {mask(last10)}</button></div>
      ) : (
        <form className="stack" style={{ gap: 6 }} noValidate onSubmit={verify}>
          <label htmlFor="acct-code" className="field-label">6-digit code from WhatsApp</label>
          <div className="actions" style={{ gap: 8 }}>
            <CodeInput id="acct-code" describedBy="acct-code-msg" autoFocus value={code} invalid={invalid} onEnter={() => void verify()}
              onChange={(v) => { setCode(v); setInvalid(false); }} />
            <button className="btn btn-primary" type="submit" disabled={busy} aria-busy={busy}>Confirm</button>
          </div>
          <span className="small muted"><ResendCode readyAt={readyAt} onResend={send} /></span>
        </form>
      )}
      <FieldError id="acct-code-msg">{error}</FieldError>
    </div>
  );
}

function Password({ hasPassword, confirmed }: { hasPassword: boolean; confirmed: boolean }) {
  const { authed, saveSession, toast } = usePortal(); // the server answers a wrong current password with 400
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (hasPassword && !current) return setError("Enter your current password.");
    const problem = passwordProblem(next);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const body = hasPassword ? { current_password: current, password: next } : { password: next };
      const data = await authed<Session>("/api/me/password", { method: "POST", body });
      saveSession({ token: data.token, user: data.user });
      toast(hasPassword ? "Password changed. You are signed out on other devices." : "Password set. You can now sign in with it.");
      setOpen(false);
      setCurrent("");
      setNext("");
      setError("");
    } catch (err) {
      const data = err instanceof ApiError ? err.data : {};
      if (data.code === "password_locked") setError(`Too many wrong passwords. Try again after ${clock(new Date(data.locked_until || Date.now() + 15 * 60e3))}.`);
      else if (!(err instanceof ApiError && err.status === 401)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="row-baseline" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span className="small muted">{hasPassword
          ? "You can sign in with your number and password, or with a WhatsApp code."
          : "Add a password to sign in without waiting for a WhatsApp code."}</span>
        {(hasPassword || confirmed) && (
          <button className="btn btn-sm" type="button" onClick={() => setOpen(true)}><Icon name="lock" />{hasPassword ? "Change password" : "Add a password"}</button>
        )}
      </div>
    );
  }
  return (
    <form className="form" noValidate onSubmit={save}>
      {hasPassword && (
        <div className="field">
          <label htmlFor="acct-cur">Current password</label>
          <PasswordInput id="acct-cur" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
        </div>
      )}
      <div className="field">
        <label htmlFor="acct-new">{hasPassword ? "New password" : "Password"}</label>
        <PasswordInput id="acct-new" value={next} onChange={setNext} autoComplete="new-password" autoFocus={!hasPassword} describedBy="acct-new-hint" />
        <span id="acct-new-hint" className="hint">At least 8 characters, not only numbers.</span>
      </div>
      <FieldError>{error}</FieldError>
      <div className="actions" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={busy} aria-busy={busy}>Save password</button>
        <button className="btn" type="button" onClick={() => { setOpen(false); setError(""); }}>Cancel</button>
      </div>
    </form>
  );
}
