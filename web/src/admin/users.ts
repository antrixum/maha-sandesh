import { DIVISION_OF, ROLE_NAMES, TOPIC_NAME } from "../data/reference";
import { digits10 } from "../lib/format";
import { deptName, fmtDate } from "./format";

const ALL_DEPTS_THRESHOLD = 45; // the worker treats 45+ chosen departments as "all"

/** A row of GET /api/admin/users. */
export interface RawUser {
  phone: string;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  role_preset?: string | null;
  selected_presets?: string[] | null;
  interests?: unknown;
  department_name?: number | string | null;
  department_intents?: Record<string, string[]> | null;
  preferred_departments?: (number | string)[] | null;
  preferred_intents?: string[] | null;
  preferred_districts?: string[] | null;
  preferred_divisions?: string[] | null;
  exclude_amendments?: boolean | null;
  is_active?: boolean | null;
  pro_sub?: number | string | null;
  created_at?: string | null;
  updated_at?: string | null;
  messaging_consent_at?: string | null;
  phone_verified_at?: string | null;
}

export interface Subscriber {
  p10: string;
  name: string;
  hasName: boolean;
  presets: string[];
  roleText: string;
  active: boolean;
  /** Has signed in by WhatsApp code at least once; no alerts go out before that. */
  confirmed: boolean;
  pro: boolean;
  depts: number[];
  followsAll: boolean;
  deptIntents: Record<string, string[]>;
  intents: string[];
  districts: string[];
  divisions: string[];
  /** Divisions chosen directly or through one of their districts. */
  divisionSet: Set<string>;
  skipAmendments: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  consentAt: string | null;
}

/** Departments of a v1 profile: "5|12|" in `interests`, or a single `department_name`. */
function legacyDepartments(u: RawUser): number[] {
  if (u.role_preset) return [];
  if (typeof u.interests === "string" && /^\d{1,2}(\|\d{1,2})*\|?$/.test(u.interests.trim())) {
    return u.interests.split("|").map(Number).filter(Boolean);
  }
  return u.department_name != null ? [Number(u.department_name)] : [];
}

export function normalizeUser(u: RawUser): Subscriber {
  const name = (u.full_name || [u.first_name, u.last_name].filter(Boolean).join(" ")).trim();
  const presets = u.selected_presets?.length ? u.selected_presets : [u.role_preset || "CUSTOM"];
  const depts = (u.preferred_departments ?? []).map(Number).filter(Number.isFinite);
  const legacy = legacyDepartments(u);
  const districts = u.preferred_districts ?? [];
  const divisions = u.preferred_divisions ?? [];
  return {
    p10: digits10(u.phone),
    name: name || "No name given",
    hasName: Boolean(name),
    presets,
    roleText: presets.map((r) => ROLE_NAMES[r] ?? r).join(", "),
    active: u.is_active !== false,
    confirmed: Boolean(u.phone_verified_at),
    pro: Number(u.pro_sub) === 1,
    depts: legacy.length ? legacy : depts,
    followsAll: u.role_preset === "ALL_RESOLUTIONS" || (!legacy.length && (depts.length === 0 || depts.length >= ALL_DEPTS_THRESHOLD)),
    deptIntents: u.department_intents ?? {},
    intents: u.preferred_intents ?? [],
    districts,
    divisions,
    divisionSet: new Set([...divisions, ...districts.map((d) => DIVISION_OF[d]).filter((d) => d !== undefined)]),
    skipAmendments: u.exclude_amendments !== false,
    createdAt: u.created_at ?? null,
    updatedAt: u.updated_at ?? null,
    consentAt: u.messaging_consent_at ?? null,
  };
}

export const topicName = (id: string): string => TOPIC_NAME[id] ?? id;

/** Active subscribers who could get a GR from this department. */
export function followersOf(users: readonly Subscriber[], dept: number | null): number {
  return users.filter((u) => u.active && (u.followsAll || (dept != null && u.depts.includes(dept)))).length;
}

export function districtText(u: Subscriber): string {
  if (u.districts.length) return u.districts.length > 2 ? `${u.districts.slice(0, 2).join(", ")} +${u.districts.length - 2}` : u.districts.join(", ");
  if (u.divisions.length) return divisionText(u);
  return "All districts";
}

export const divisionText = (u: Subscriber): string => `${u.divisions.join(", ")} division${u.divisions.length > 1 ? "s" : ""}`;

export function deptText(u: Subscriber): string {
  return (u.followsAll ? "All" : String(u.depts.length)) + (Object.keys(u.deptIntents).length ? " · custom actions" : "");
}

export const STATUSES = ["All", "Active", "Paused", "Pro"] as const;
export type Status = (typeof STATUSES)[number];
export interface SubscriberFilter { q: string; status: Status; profile: string; division: string }
export const NO_SUBSCRIBER_FILTER: SubscriberFilter = { q: "", status: "All", profile: "", division: "" };

export function hasStatus(u: Subscriber, status: Status): boolean {
  return status === "All" || (status === "Pro" ? u.pro : u.active === (status === "Active"));
}

export function filterUsers(users: readonly Subscriber[], f: SubscriberFilter): Subscriber[] {
  const q = f.q.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  return users.filter((u) =>
    hasStatus(u, f.status) &&
    (!f.profile || u.presets.includes(f.profile)) &&
    (!f.division || u.divisionSet.has(f.division)) &&
    (!q || u.name.toLowerCase().includes(q) || (qDigits !== "" && u.p10.includes(qDigits))));
}

export function downloadCsv(rows: readonly Subscriber[]): void {
  const cell = (v: string) => {
    const s = /^[=+\-@]/.test(v) ? `'${v}` : v; // keep spreadsheets from running it as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Name", "Phone", "Profile", "Departments", "Topics", "Districts", "Divisions", "Skip corrigendums", "Status", "Pro", "Joined"];
  const lines = rows.map((u) => [
    u.hasName ? u.name : "", `+91${u.p10}`, u.roleText,
    u.followsAll ? "All" : u.depts.map(deptName).join("; "),
    u.intents.length ? u.intents.map(topicName).join("; ") : "All",
    u.districts.join("; "), u.divisions.join("; "), u.skipAmendments ? "Yes" : "No",
    u.active ? "Active" : "Paused", u.pro ? "Yes" : "No", fmtDate(u.createdAt),
  ].map(cell).join(","));
  const url = URL.createObjectURL(new Blob([`\ufeff${[head.join(","), ...lines].join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `mahasandesh-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
