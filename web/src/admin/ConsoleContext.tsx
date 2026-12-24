import { createContext, useCallback, useContext, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ApiError, errorText, request } from "../lib/api";
import { grPublished } from "./format";
import { useSender, type Sender } from "./sender";
import { OFFLINE, SessionExpired, type AdminApi, type AdminSession } from "./session";
import type { Health } from "./health";
import { NO_SUBSCRIBER_FILTER, normalizeUser, type RawUser, type Subscriber, type SubscriberFilter } from "./users";
import { useResource, type Resource } from "./useResource";
import { ROLE_NAMES } from "../data/reference";
import { choicesFromUser, freshChoices, toPreferences, withPersona } from "../portal/choices";

export interface AdminGr {
  code: string;
  title: string;
  date: string | null;
  pdf: string | null;
  department: number | null;
  published: { date: Date | null; text: string };
}
export interface GrList { table: string | null; grs: AdminGr[] }
/** `dept` is "all", a department code, or "" for GRs without a department. */
export interface GrFilter { q: string; dept: string; limit: number }
export const GR_PAGE = 100;
export const NO_GR_FILTER: GrFilter = { q: "", dept: "all", limit: GR_PAGE };
export type JobName = "scrape";

interface ConsoleState {
  /** Calls the admin API with the session; ends the session on 401/403. */
  api: AdminApi;
  toast: (text: string) => void;
  sender: Sender;
  users: Resource<Subscriber[]>;
  ensureUsers: () => void;
  reloadUsers: () => void;
  subscriberFilter: SubscriberFilter;
  setSubscriberFilter: Dispatch<SetStateAction<SubscriberFilter>>;
  setActive: (u: Subscriber, active: boolean) => Promise<void>;
  setPro: (u: Subscriber, pro: boolean) => Promise<void>;
  /** Throws if it could not be added, for the form to show why. */
  addUser: (person: NewSubscriber) => Promise<void>;
  /** Replaces the persona, with its departments and topics. */
  setPersona: (u: Subscriber, role: string) => Promise<boolean>;
  /** True when the subscriber is gone. */
  deleteUser: (u: Subscriber) => Promise<boolean>;
  grs: Resource<GrList>;
  days: number;
  ensureGrs: () => void;
  /** Reloads the list, for another period if given. */
  reloadGrs: (days?: number) => void;
  grFilter: GrFilter;
  setGrFilter: Dispatch<SetStateAction<GrFilter>>;
  health: Resource<Health>;
  checkHealth: () => Promise<void>;
  /** True when the job was started. */
  startJob: (name: JobName) => Promise<boolean>;
}

export interface NewSubscriber { phone: string; first_name: string; last_name: string; role: string }

const ConsoleContext = createContext<ConsoleState | null>(null);

export function useConsole(): ConsoleState {
  const ctx = useContext(ConsoleContext);
  if (!ctx) throw new Error("useConsole must be used inside ConsoleProvider");
  return ctx;
}

const userPath = (u: Subscriber, rest = "") => `/api/admin/users/${encodeURIComponent(u.p10)}${rest}`;

/** Holds everything loaded for one admin session; signing out unmounts it, which drops the data. */
export function ConsoleProvider({ session, onExpired, toast, children }: {
  session: AdminSession; onExpired: () => void; toast: (text: string) => void; children: ReactNode;
}) {
  const { token } = session;
  const api = useCallback<AdminApi>(async (path, options) => {
    try {
      return await request(path, { cache: "no-store", offlineText: OFFLINE, ...options, token });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        onExpired();
        throw new SessionExpired("session expired");
      }
      throw err;
    }
  }, [token, onExpired]);

  const sender = useSender(api);

  const users = useResource<Subscriber[]>();
  const [subscriberFilter, setSubscriberFilter] = useState(NO_SUBSCRIBER_FILTER);
  const { load: loadUsers, ensure: ensureUsersLoaded, patch: patchUsers } = users;
  const fetchUsers = useCallback(async () => ((await api<{ users?: RawUser[] }>("/api/admin/users")).users ?? []).map(normalizeUser), [api]);
  const ensureUsers = useCallback(() => ensureUsersLoaded(fetchUsers), [ensureUsersLoaded, fetchUsers]);
  const reloadUsers = useCallback(() => void loadUsers(fetchUsers), [loadUsers, fetchUsers]);

  /** Runs a change; on failure says what could not be done. */
  const attempt = useCallback(async (failure: string, action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`${failure}: ${errorText(err)}`);
      return false;
    }
  }, [toast]);

  const setActive = useCallback(async (u: Subscriber, active: boolean) => {
    if (!(await attempt("Could not change the status", () => api(userPath(u, "/status"), { method: "PATCH", body: { is_active: active } })))) return;
    patchUsers((list) => list.map((x) => (x.p10 === u.p10 ? { ...x, active } : x)));
    toast(active ? `Alerts resumed for ${u.name}.` : `Alerts paused for ${u.name}.`);
  }, [api, attempt, patchUsers, toast]);

  const setPro = useCallback(async (u: Subscriber, pro: boolean) => {
    if (!(await attempt("Could not change the plan", () => api(userPath(u, "/pro"), { method: "PATCH", body: { pro_sub: pro ? 1 : null } })))) return;
    patchUsers((list) => list.map((x) => (x.p10 === u.p10 ? { ...x, pro } : x)));
    toast(pro ? `${u.name} now has Pro.` : `${u.name} is back on the free plan.`);
  }, [api, attempt, patchUsers, toast]);

  const addUser = useCallback(async ({ role, ...person }: NewSubscriber) => {
    await api("/api/admin/users", { method: "POST", body: { ...toPreferences(freshChoices(role)), ...person } });
    toast(`${person.first_name} was added. Alerts start after their first sign-in.`);
    reloadUsers();
  }, [api, reloadUsers, toast]);

  const setPersona = useCallback(async (u: Subscriber, role: string) => {
    const now = choicesFromUser({
      phone: u.p10, selected_presets: u.presets, preferred_departments: u.depts, preferred_intents: u.intents,
      preferred_districts: u.districts, department_intents: u.deptIntents, exclude_amendments: u.skipAmendments,
    });
    if (!(await attempt("Could not change the persona", () => api(userPath(u, "/persona"), { method: "PATCH", body: toPreferences(withPersona(now, role)) })))) return false;
    toast(`${u.name} is now: ${ROLE_NAMES[role] ?? role}.`);
    reloadUsers();
    return true;
  }, [api, attempt, reloadUsers, toast]);

  const deleteUser = useCallback(async (u: Subscriber) => {
    if (!(await attempt("Could not delete", () => api(userPath(u), { method: "DELETE" })))) return false;
    patchUsers((list) => list.filter((x) => x.p10 !== u.p10));
    toast(`${u.name} was deleted.`);
    return true;
  }, [api, attempt, patchUsers, toast]);

  const grs = useResource<GrList>();
  const [days, setDays] = useState(14);
  const [grFilter, setGrFilter] = useState(NO_GR_FILTER);
  const { load: loadGrs, ensure: ensureGrsLoaded } = grs;
  const fetchGrs = useCallback(async (period: number): Promise<GrList> => {
    const data = await api<{ table?: string; grs?: Omit<AdminGr, "published">[] }>(`/api/admin/grs?days=${period}`);
    return {
      table: data.table ?? null,
      grs: (data.grs ?? []).map((g) => ({
        ...g, code: String(g.code), department: g.department == null ? null : Number(g.department), published: grPublished(String(g.code), g.date),
      })),
    };
  }, [api]);
  const ensureGrs = useCallback(() => ensureGrsLoaded(() => fetchGrs(days)), [ensureGrsLoaded, fetchGrs, days]);
  const reloadGrs = useCallback((period = days) => {
    setDays(period);
    void loadGrs(() => fetchGrs(period));
  }, [loadGrs, fetchGrs, days]);

  const health = useResource<Health>();
  const { load: loadHealth } = health;
  const checkHealth = useCallback(() => loadHealth(() => api<Health>("/api/admin/health"), true), [loadHealth, api]);

  const startJob = useCallback(async (name: JobName) => {
    try {
      await api(`/api/admin/jobs/${name}`, { method: "POST" });
      toast("Checking for new GRs. This takes a few minutes; refresh the list afterwards.");
      return true;
    } catch (err) {
      if (!(err instanceof SessionExpired)) {
        toast(err instanceof ApiError && err.status === 409 ? "That job is already running." : `Could not start it: ${errorText(err)}`);
      }
      return false;
    }
  }, [api, toast]);

  const value = useMemo<ConsoleState>(() => ({
    api, toast, sender, users, ensureUsers, reloadUsers, subscriberFilter, setSubscriberFilter, setActive, setPro, addUser, setPersona, deleteUser,
    grs, days, ensureGrs, reloadGrs, grFilter, setGrFilter, health, checkHealth, startJob,
  }), [api, toast, sender, users, ensureUsers, reloadUsers, subscriberFilter, setActive, setPro, addUser, setPersona, deleteUser,
    grs, days, ensureGrs, reloadGrs, grFilter, health, checkHealth, startJob]);

  return <ConsoleContext value={value}>{children}</ConsoleContext>;
}
