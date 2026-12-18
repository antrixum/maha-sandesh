import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon, type IconName } from "../components/Icon";
import type { Tone } from "./sender";

export function Chip({ tone, children }: { tone: Tone | "navy"; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export function Skeleton({ label }: { label: string }) {
  return (
    <div className="skeleton" role="status" aria-live="polite">
      <span className="small muted">{label}</span>
      {[90, 70, 85, 60, 75].map((w) => <div key={w} className="skeleton-row"><span style={{ width: `${w}%` }} /><span style={{ width: "80%" }} /><span style={{ width: "80%" }} /></div>)}
    </div>
  );
}

export function ErrorState({ title, text, onRetry }: { title: string; text: string; onRetry: () => void }) {
  return (
    <div className="state" role="alert">
      <span className="state-tile bad"><Icon name="alertRound" size={20} /></span>
      <span className="state-title">{title}</span>
      <span className="muted">{text}</span>
      <div className="row-wrap gap-8"><button type="button" className="btn btn-primary" onClick={onRetry}>Try again</button><Link className="btn" to="/admin/health">System health</Link></div>
    </div>
  );
}

export function EmptyState({ title, text, onClear }: { title: string; text: string; onClear?: () => void }) {
  return (
    <div className="state">
      <span className="state-tile"><Icon name="empty" size={20} /></span>
      <span className="state-title">{title}</span>
      <span className="muted">{text}</span>
      {onClear && <button type="button" className="btn" onClick={onClear}>Clear filters</button>}
    </div>
  );
}

export function Kpi({ label, value, note, icon, text }: { label: string; value: string; note: string; icon: IconName; text?: boolean }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}<span className="kpi-tile"><Icon name={icon} /></span></div>
      <div className={`kpi-value${text ? " text" : ""}`}>{value}</div>
      <div className="kpi-note">{note}</div>
    </div>
  );
}

export interface Bar { name: string; n: number; label?: string }

export function Bars({ rows, empty, wide }: { rows: Bar[] | string; empty: string; wide?: boolean }) {
  const message = typeof rows === "string" ? rows : rows.length ? null : empty;
  const max = typeof rows === "string" ? 1 : Math.max(...rows.map((r) => r.n), 1);
  return (
    <div className={`bars${wide ? " bars-wide" : ""}`}>
      {message !== null || typeof rows === "string" ? <p className="small muted">{message}</p> : rows.map((r) => (
        <div key={r.name} className="bar-row">
          <span>{r.name}</span>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(1, Math.round((r.n / max) * 100))}%` }} /></div>
          <span className="bar-n">{r.label ?? r.n}</span>
        </div>
      ))}
    </div>
  );
}

export function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="search"><Icon name="search" /><span className="sr-only">{label}</span>
      <input type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
