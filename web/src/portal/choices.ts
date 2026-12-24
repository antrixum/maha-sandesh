import { DEPT_BY_CODE, DIVISION_OF, ROLE_BY_ID, TOPIC_IDS, TOPIC_NAME } from "../data/reference";
import type { PortalUser } from "./types";

/** What someone has picked on "Choose your alerts". */
export interface Choices {
  roles: string[];
  topics: string[];
  depts: number[];
  /** Action types per department; only for departments that were narrowed. */
  deptIntents: Record<number, string[]>;
  districts: string[];
  skip: boolean;
}

// Roles from before the redesign that have no card any more; kept if a profile has them.
const LEGACY_ROLES: Record<string, { audiences: string[]; beneficiaries: string[] } | undefined> = {
  POLITICAL_LEADERSHIP: { audiences: ["POLITICAL_LEADERSHIP", "CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS"], beneficiaries: [] },
};

const union = <T,>(a: readonly T[], b: readonly T[]): T[] => [...new Set([...a, ...b])];
export const toggled = <T,>(list: readonly T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

export function addRole(s: Choices, id: string): Choices {
  const r = ROLE_BY_ID[id];
  if (!r) return s;
  return { ...s, roles: union(s.roles, [id]), topics: union(s.topics, r.intents), depts: union(s.depts, r.departments) };
}

/** Takes away what only this role added; whatever another chosen role also has stays. */
export function removeRole(s: Choices, id: string): Choices {
  const roles = s.roles.filter((x) => x !== id);
  const r = ROLE_BY_ID[id];
  if (!r) return { ...s, roles };
  const others = roles.map((o) => ROLE_BY_ID[o]).filter((o) => o !== undefined);
  const keepDepts = new Set(others.flatMap((o) => o.departments));
  const keepTopics = new Set(others.flatMap((o) => o.intents));
  return {
    ...s,
    roles,
    depts: s.depts.filter((c) => !r.departments.includes(c) || keepDepts.has(c)),
    topics: s.topics.filter((t) => !r.intents.includes(t) || keepTopics.has(t)),
  };
}

export function freshChoices(role = "CITIZEN_PUBLIC"): Choices {
  return addRole({ roles: [], topics: [], depts: [], deptIntents: {}, districts: [], skip: true }, ROLE_BY_ID[role] ? role : "CITIZEN_PUBLIC");
}

export function choicesFromUser(u: PortalUser): Choices {
  const presets = u.selected_presets?.length ? u.selected_presets : [u.role_preset];
  const deptIntents: Record<number, string[]> = {};
  for (const [code, intents] of Object.entries(u.department_intents ?? {})) {
    if (Array.isArray(intents) && intents.length) deptIntents[Number(code)] = intents.filter((i) => TOPIC_NAME[i]);
  }
  return {
    roles: union(presets.filter((p): p is string => !!p && p !== "CUSTOM" && p !== "ALL_RESOLUTIONS"), []),
    topics: union((u.preferred_intents ?? []).filter((i) => TOPIC_NAME[i]), []),
    depts: (u.preferred_departments ?? []).map(Number).filter((c) => DEPT_BY_CODE[c]),
    deptIntents,
    districts: union(u.preferred_districts ?? [], []),
    skip: u.exclude_amendments !== false,
  };
}

/** Choices to start editing from: a profile with no departments gets its persona's. */
export function editableChoices(u: PortalUser): Choices {
  const s = choicesFromUser(u);
  return s.depts.length ? s : { ...freshChoices(s.roles[0]), roles: s.roles, districts: s.districts, skip: s.skip };
}

/** The choices with another persona (admins only): what the old one added goes, the person's own additions stay. */
export function withPersona(s: Choices, id: string): Choices {
  return { ...addRole(s.roles.reduce(removeRole, s), id), roles: [id] };
}

/** "Government official", or several for a profile from before admins set the persona. */
export function personaText(s: Choices): string {
  return s.roles.map((id) => ROLE_BY_ID[id]?.name).filter((n) => n !== undefined).join(", ") || "Custom selection";
}

/** The department's own list of action types, or null when it follows the topics. */
export function ownIntents(s: Choices, code: number): string[] | null {
  const own = s.deptIntents[code];
  return own?.length ? own : null;
}

/** Action types that apply to a department: its own list, else the topics, else all. */
export function effectiveIntents(s: Choices, code: number): readonly string[] {
  return ownIntents(s, code) ?? (s.topics.length ? s.topics : TOPIC_IDS);
}

/** Illustrative estimate (same formula as the design); not from real match counts yet. */
export function estimate(s: Choices): { lo: number; hi: number; band: 1 | 2 | 3 } {
  const deptBoost = Math.max(0, Math.round((s.depts.length - 6) / 4));
  const lo = Math.max(1, s.roles.length * 2 + Math.round(s.topics.length / 2) + s.districts.length * 2 + deptBoost - (s.skip ? 1 : 0));
  const hi = lo + 3 + s.roles.length;
  return { lo, hi, band: hi <= 8 ? 1 : hi <= 18 ? 2 : 3 };
}

/** Body of POST /api/preferences, and of the admin calls that set a persona. The first ignores the persona. */
export function toPreferences(s: Choices) {
  const roles = s.roles.map((id) => ROLE_BY_ID[id] ?? LEGACY_ROLES[id]).filter((r) => r !== undefined);
  const department_intents: Record<string, string[]> = {};
  for (const code of s.depts) {
    const own = ownIntents(s, code);
    if (own) department_intents[String(code)] = own;
  }
  return {
    role_preset: s.roles.length === 1 ? s.roles[0] : "CUSTOM",
    preferred_departments: s.depts,
    preferred_intents: s.topics,
    department_intents,
    preferred_audiences: union(roles.flatMap((r) => r.audiences), []),
    preferred_beneficiaries: union(roles.flatMap((r) => r.beneficiaries), []),
    preferred_districts: s.districts,
    preferred_divisions: union(s.districts.map((d) => DIVISION_OF[d]).filter((d) => d !== undefined), []),
    exclude_amendments: s.skip,
    interests: { selected_presets: s.roles, department_intents },
  };
}
