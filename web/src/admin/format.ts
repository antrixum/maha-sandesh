import { DEPT_BY_CODE } from "../data/reference";

const IST = "Asia/Kolkata";

export const deptName = (code: number | null): string =>
  code == null ? "Department not identified" : DEPT_BY_CODE[code]?.name ?? `Department ${code}`;

export const maskPhone = (p10: string): string => (p10.length === 10 ? `${p10.slice(0, 2)}XXX XX${p10.slice(-3)}` : p10);
export const fullPhone = (p10: string): string => (p10.length === 10 ? `+91 ${p10.slice(0, 5)} ${p10.slice(5)}` : p10);
export const count = (n: number): string => n.toLocaleString("en-IN");
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

type When = string | number | Date | null | undefined;

function toDate(v: When): Date | null {
  if (v == null || v === "") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDate(v: When): string {
  return toDate(v)?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST }) ?? "";
}

export function fmtTime(v: When, seconds = false): string {
  return toDate(v)?.toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: true, timeZone: IST,
  }).toLowerCase() ?? "";
}

export function fmtDateTime(v: When, withYear = false): string {
  const d = toDate(v);
  if (!d) return "";
  const day = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: IST });
  return `${day}, ${fmtTime(d)}`;
}

export function fmtDuration(seconds: number | undefined): string {
  const s = Math.max(0, Math.round(seconds || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${plural(d, "day")} ${plural(h, "hour")}`;
  if (h) return `${plural(h, "hour")} ${plural(m, "minute")}`;
  return plural(Math.max(m, 1), "minute");
}

/** When a GR was published. Its number is YYYYMMDDhhmmss + 4 digits, in India time. */
export function grPublished(code: string, ddmmyyyy: string | null): { date: Date | null; text: string } {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(code);
  const exact = m && toDate(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`);
  if (exact) return { date: exact, text: fmtDateTime(exact) };
  const g = /^(\d{2})-(\d{2})-(\d{4})$/.exec(ddmmyyyy ?? "");
  const day = g && toDate(`${g[3]}-${g[2]}-${g[1]}T00:00:00+05:30`);
  if (day) return { date: day, text: fmtDate(day) };
  return { date: null, text: ddmmyyyy ?? "" };
}

// Minutes ahead of UTC, for the time zones the worker runs in.
const TZ_OFFSET_MIN: Record<string, number | undefined> = { UTC: 0, "Etc/UTC": 0, GMT: 0, "Asia/Kolkata": 330, "Asia/Calcutta": 330 };

/** A cron expression in words and its next run, for the two shapes the worker uses. */
export function describeCron(expr: string, timeZone: string): { words: string; next: Date | null } {
  const parts = expr.trim().split(/\s+/);
  const offset = TZ_OFFSET_MIN[timeZone];
  const [minute = "", hour = ""] = parts;
  const rest = (from: number) => parts.length === 5 && parts.slice(from).every((p) => p === "*");
  const now = Date.now();
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step && rest(1)) {
    const n = Number(step[1]);
    let next: Date | null = null;
    if (offset != null) {
      const localMin = Math.floor((now + offset * 60000) / 60000);
      const nextLocal = Math.floor(localMin / 60) * 60 + (Math.floor((localMin % 60) / n) + 1) * n;
      next = new Date((nextLocal - offset) * 60000);
    }
    return { words: `Every ${plural(n, "minute")}`, next };
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && rest(2)) {
    const m = Number(minute);
    const h = Number(hour);
    if (offset == null) return { words: `Daily at ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} (${timeZone || "server time"})`, next: null };
    const local = new Date(now + offset * 60000);
    let runLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m);
    if (runLocal <= now + offset * 60000) runLocal += 86400000;
    const next = new Date(runLocal - offset * 60000);
    return { words: `Daily at ${fmtTime(next)}`, next };
  }
  return { words: `Cron ${expr}`, next: null };
}
