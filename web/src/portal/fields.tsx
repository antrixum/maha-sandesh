import { useEffect, useState, type ReactNode, type Ref } from "react";
import { Icon } from "../components/Icon";
import { onlyDigits } from "../lib/format";

export function PhoneInput({ id, value, onChange, describedBy, autoFocus }: {
  id: string; value: string; onChange: (v: string) => void; describedBy?: string; autoFocus?: boolean;
}) {
  return (
    <div className="phone-box">
      <span className="phone-prefix"><Icon name="phone" />+91</span>
      <input id={id} type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="10-digit number" maxLength={10} required
        aria-describedby={describedBy} autoFocus={autoFocus} value={value} onChange={(e) => onChange(onlyDigits(e.target.value).slice(0, 10))} />
    </div>
  );
}

/** 6-digit code, shown as "123 456". The value is digits only. */
export function CodeInput({ id, value, onChange, invalid, disabled, autoFocus, describedBy, onEnter, ref }: {
  id: string; value: string; onChange: (v: string) => void; invalid: boolean; disabled?: boolean; autoFocus?: boolean;
  describedBy: string; onEnter?: () => void; ref?: Ref<HTMLInputElement>;
}) {
  return (
    <input ref={ref} id={id} className="input input-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7}
      aria-describedby={describedBy} aria-invalid={invalid || undefined} disabled={disabled} autoFocus={autoFocus}
      value={value.length > 3 ? `${value.slice(0, 3)} ${value.slice(3)}` : value}
      onChange={(e) => onChange(onlyDigits(e.target.value).slice(0, 6))}
      onKeyDown={onEnter && ((e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } })} />
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  if (!children) return null;
  return <p id={id} className="field-error" role="alert" style={{ margin: 0 }}>{children}</p>;
}

/** "Send a new code", disabled with a countdown until `readyAt` (ms). */
export function ResendCode({ readyAt, disabled, onResend }: { readyAt: number; disabled?: boolean; onResend: () => Promise<void> }) {
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const left = Math.ceil((readyAt - now) / 1000);
  const waiting = left > 0 && !disabled;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [waiting]);
  return (
    <>
      No message?{" "}
      <button className="link-btn" type="button" disabled={disabled || waiting || busy}
        onClick={() => { setBusy(true); void onResend().finally(() => { setNow(Date.now()); setBusy(false); }); }}>Send a new code</button>{" "}
      <span>{waiting ? `in 0:${String(left).padStart(2, "0")}` : ""}</span>
    </>
  );
}

/** Password with a Show/Hide button. `autoComplete` is "current-password" or "new-password". */
export function PasswordInput({ id, value, onChange, autoComplete, describedBy, invalid, autoFocus }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: "current-password" | "new-password";
  describedBy?: string; invalid?: boolean; autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="pass-box">
      <input id={id} className="input" type={shown ? "text" : "password"} autoComplete={autoComplete} maxLength={128} required
        aria-describedby={describedBy} aria-invalid={invalid || undefined} autoFocus={autoFocus}
        value={value} onChange={(e) => onChange(e.target.value)} />
      <button className="link-btn" type="button" aria-controls={id} aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
    </div>
  );
}

/** Two-way choice shown as joined buttons. */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

/** Same rule as passwordProblem in api/auth.js, checked before sending. */
export function passwordProblem(password: string): string {
  if (password.length < 8) return "Use at least 8 characters for your password.";
  if (/^\d+$/.test(password)) return "Use letters as well as numbers in your password.";
  return "";
}
