// Passwords and sign-in attempt limits (C.28). No database here, so the tests
// (api/test/auth.test.mjs) need nothing running.
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb);

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

// scrypt N=2^15, r=8, p=1: about 50 ms and 32 MB per check.
const N = 32768, R = 8, P = 1, KEYLEN = 32;
const MAXMEM = 64 * 1024 * 1024;

/** Why a new password is not accepted, or "" if it is. */
export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    return `Use at least ${PASSWORD_MIN} characters for your password.`;
  }
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters for your password.`;
  if (/^\d+$/.test(password)) return "Use letters as well as numbers in your password.";
  return "";
}

/** "scrypt$N$r$p$salt$hash", salt and hash in base64url. */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(String(password).normalize("NFC"), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

// Checked against when the number has no password, so a wrong number takes as
// long to answer as a wrong password.
let dummyHash = null;

/** True if the password matches the stored hash. A missing hash never matches. */
export async function verifyPassword(password, stored) {
  if (!stored) {
    dummyHash ??= await hashPassword(randomBytes(12).toString("hex"));
    await verifyPassword(String(password), dummyHash);
    return false;
  }
  const parts = String(stored).split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  const actual = await scrypt(String(password).normalize("NFC"), salt, expected.length, { N: n, r, p, maxmem: MAXMEM });
  return timingSafeEqual(actual, expected);
}

/**
 * Counts failures per key (a phone number or an address). After `max` failures
 * within `windowMs` the key is locked for `lockMs`. In memory: the API runs as
 * one container, and a restart only lifts the locks early.
 */
export class AttemptLimiter {
  constructor({ max, windowMs, lockMs, now = Date.now }) {
    Object.assign(this, { max, windowMs, lockMs, now });
    this.failures = new Map(); // key -> [times]
    this.locks = new Map(); // key -> locked until (ms)
  }

  /** Locked-until time in ms, or 0. */
  lockedUntil(key) {
    const until = this.locks.get(key) || 0;
    if (until && until <= this.now()) {
      this.succeed(key);
      return 0;
    }
    return until;
  }

  /**
   * Records a failure; returns the locked-until time if this one locks the key, else 0.
   * Call it before a check that takes time, and refund() or succeed() if the check passes:
   * counting afterwards lets a burst of parallel guesses all through.
   */
  fail(key) {
    const t = this.now();
    const recent = (this.failures.get(key) || []).filter((x) => t - x < this.windowMs);
    recent.push(t);
    if (recent.length >= this.max) {
      this.failures.set(key, recent); // kept, so refund() can take one back
      const until = t + this.lockMs;
      this.locks.set(key, until);
      return until;
    }
    this.failures.set(key, recent);
    if (this.failures.size > 50000) this.prune();
    return 0;
  }

  /** Failures still left before a lock. */
  left(key) {
    const t = this.now();
    return this.max - (this.failures.get(key) || []).filter((x) => t - x < this.windowMs).length;
  }

  /** Forgets this key's failures, and its lock. */
  succeed(key) {
    this.failures.delete(key);
    this.locks.delete(key);
  }

  /** Takes back one counted attempt (it turned out right), and the lock it may have caused. */
  refund(key) {
    const recent = this.failures.get(key) || [];
    recent.pop();
    if (!recent.length) this.failures.delete(key);
    if (recent.length < this.max) this.locks.delete(key);
  }

  prune() {
    const t = this.now();
    for (const [k, times] of this.failures) if (!times.some((x) => t - x < this.windowMs)) this.failures.delete(k);
    for (const [k, until] of this.locks) if (until <= t) this.locks.delete(k);
  }
}
