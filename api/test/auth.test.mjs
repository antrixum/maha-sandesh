// Passwords and the wrong-password lock (api/auth.js). No database needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AttemptLimiter, hashPassword, passwordProblem, verifyPassword } from "../auth.js";

test("a password is stored salted and checks only against itself", async () => {
  const a = await hashPassword("correct horse");
  const b = await hashPassword("correct horse");
  assert.match(a, /^scrypt\$32768\$8\$1\$[\w-]+\$[\w-]+$/);
  assert.notEqual(a, b, "same password, different salt");
  assert.equal(await verifyPassword("correct horse", a), true);
  assert.equal(await verifyPassword("correct horsE", a), false);
  assert.equal(await verifyPassword("correct horse", null), false, "no password set never matches");
  assert.equal(await verifyPassword("x", "plain-text"), false, "a malformed hash never matches");
});

test("weak passwords are refused", () => {
  assert.ok(passwordProblem("short1"));
  assert.ok(passwordProblem("12345678"), "digits only");
  assert.ok(passwordProblem("x".repeat(129)));
  assert.ok(passwordProblem(undefined));
  assert.equal(passwordProblem("gr alerts 2026"), "");
});

test("five wrong passwords lock the number for 15 minutes", () => {
  let now = 1_000_000;
  const limiter = new AttemptLimiter({ max: 5, windowMs: 15 * 60e3, lockMs: 15 * 60e3, now: () => now });
  for (let i = 1; i <= 4; i++) {
    assert.equal(limiter.fail("91x"), 0, `failure ${i} does not lock`);
    assert.equal(limiter.left("91x"), 5 - i);
  }
  const until = limiter.fail("91x");
  assert.equal(until, now + 15 * 60e3, "the fifth locks");
  assert.equal(limiter.lockedUntil("91x"), until);
  assert.equal(limiter.lockedUntil("91y"), 0, "other numbers are not locked");
  now += 15 * 60e3 - 1;
  assert.ok(limiter.lockedUntil("91x"), "still locked a moment before the end");
  now += 1;
  assert.equal(limiter.lockedUntil("91x"), 0, "unlocked after 15 minutes");
  assert.equal(limiter.left("91x"), 5, "and starts counting again");
});

test("old failures fall out of the window, and a success clears them", () => {
  let now = 0;
  const limiter = new AttemptLimiter({ max: 3, windowMs: 1000, lockMs: 5000, now: () => now });
  limiter.fail("k");
  limiter.fail("k");
  now = 1500;
  assert.equal(limiter.fail("k"), 0, "the first two are too old to count");
  limiter.succeed("k");
  limiter.fail("k");
  assert.equal(limiter.fail("k"), 0, "success reset the count");
  assert.ok(limiter.fail("k"));
});
