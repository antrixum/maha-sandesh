import type { RequestOptions } from "../lib/api";
import { readJson, writeJson } from "../lib/storage";

export interface AdminSession { token: string; admin?: unknown }

/** Calls the API with the admin session. Throws SessionExpired after a 401 or 403. */
export type AdminApi = <T>(path: string, options?: RequestOptions) => Promise<T>;

export class SessionExpired extends Error {}

export const OFFLINE = "The server could not be reached.";

const KEY = "mahasandesh_admin_session";
const OLD_KEYS = ["mahagrinfo_admin_session", "mahasanket_admin_session"];

export function loadAdminSession(): AdminSession | null {
  for (const key of [KEY, ...OLD_KEYS]) {
    const session = readJson<AdminSession>(localStorage, key);
    if (session?.token) {
      if (key !== KEY) storeAdminSession(session);
      return session;
    }
  }
  return null;
}

export function storeAdminSession(session: AdminSession | null): void {
  writeJson(localStorage, KEY, session);
  OLD_KEYS.forEach((k) => localStorage.removeItem(k));
}
