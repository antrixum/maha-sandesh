import { readJson, writeJson } from "../lib/storage";

// Sign-in is paused for 15 minutes after 3 wrong codes (the API enforces it; this only remembers to say so).
const KEY = "ms_locked";

export function lockSignIn(untilIso?: string): Date {
  const until = untilIso ? new Date(untilIso) : new Date(Date.now() + 15 * 60 * 1000);
  writeJson(sessionStorage, KEY, { until: until.getTime() });
  return until;
}

export function signInLockedUntil(): Date | null {
  const until = readJson<{ until: number }>(sessionStorage, KEY)?.until ?? 0;
  return until > Date.now() ? new Date(until) : null;
}
