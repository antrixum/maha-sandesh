// Sign-in flows end to end (C.28): starts server.js against TEST_DATABASE_URL, a
// throwaway Postgres (this test DROPS its public schema), with a stub worker that
// catches the WhatsApp codes. Skipped without TEST_DATABASE_URL.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { addProfile } from "./harness.mjs";

const DB = process.env.TEST_DATABASE_URL;
const here = path.dirname(fileURLToPath(import.meta.url));
const skip = DB ? false : "set TEST_DATABASE_URL to a throwaway Postgres to run";

let api, worker, base;
const codes = new Map(); // phone -> last code sent

before(async () => {
  if (!DB) return;
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await client.end();

  worker = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { phone, code } = JSON.parse(body || "{}");
      codes.set(phone, code);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ sent: true }));
    });
  });
  await new Promise((r) => worker.listen(0, "127.0.0.1", r));

  const port = 30000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  api = spawn(process.execPath, [path.join(here, "..", "server.js")], {
    env: {
      ...process.env, PORT: String(port), DATABASE_URL: DB, SERVE_FRONTENDS: "false",
      WORKER_URL: `http://127.0.0.1:${worker.address().port}`, WORKER_API_KEY: "test", USER_SESSION_SECRET: "test-secret",
      ADMIN_USER: "admin", ADMIN_PASS: "admin-test-pass",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  api.stderr.on("data", (d) => (log += d));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`API did not start:\n${log}`)), 30000);
    api.stdout.on("data", (d) => {
      if (String(d).includes("Running on")) { clearTimeout(timer); resolve(); }
    });
    api.on("exit", (c) => reject(new Error(`API exited ${c}:\n${log}`)));
  });
});

after(() => {
  api?.kill();
  worker?.close();
});

let ipCounter = 0;
async function call(method, url, { body, token, ip } = {}) {
  const headers = { "Content-Type": "application/json", "X-Forwarded-For": ip || `10.0.0.${++ipCounter % 250}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
// A profile with an unconfirmed number and a password, signed in.
async function signup(phone, password) {
  await addProfile(phone, password);
  return login(phone, password);
}
let adminToken;
async function admin(method, url, body) {
  adminToken ??= (await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } })).data.token;
  return call(method, url, { body, token: adminToken });
}
const OFFICIAL = { role_preset: "BUREAUCRACY_OFFICIALS", preferred_departments: [7, 5], preferred_intents: ["TRANSFER_AND_POSTING"],
  preferred_audiences: ["BUREAUCRACY_OFFICIALS"], preferred_beneficiaries: ["GOVT_EMPLOYEES"], department_intents: {} };
const VENDOR = { role_preset: "COMMERCIAL_VENDOR", preferred_departments: [18], preferred_intents: ["TENDER_AND_PROCUREMENT"],
  preferred_audiences: ["COMMERCIAL_VENDOR"], preferred_beneficiaries: [], department_intents: {} };
const login = (phone, password, ip) => call("POST", "/api/auth/login-password", { body: { phone, password }, ip });
const me = (token) => call("GET", "/api/me", { token });
async function codeFor(phone) {
  const r = await call("POST", "/api/auth/request-code", { body: { phone } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return codes.get(`91${phone}`);
}

test("nobody can sign up: only an admin adds people", { skip }, async () => {
  const person = { phone: "9000000001", first_name: "Asha", last_name: "Patil" };
  assert.equal((await call("POST", "/api/auth/signup-password", { body: { ...person, password: "first pass 1", messaging_consent: true } })).status, 404);
  const code = await call("POST", "/api/auth/request-code", { body: { ...person, purpose: "signup", messaging_consent: true } });
  assert.equal(code.status, 404);
  assert.equal(code.data.code, "not_found");
  assert.equal(codes.has("919000000001"), false, "no code was sent");
  assert.equal((await call("POST", "/api/admin/users", { body: { ...person, ...OFFICIAL } })).status, 401, "needs an admin");

  assert.equal((await admin("POST", "/api/admin/users", { ...person, ...OFFICIAL, role_preset: "SUPERUSER" })).status, 400);
  assert.equal((await admin("POST", "/api/admin/users", { ...person, ...OFFICIAL, phone: "12345" })).status, 400);
  assert.equal((await admin("POST", "/api/admin/users", { ...person, ...OFFICIAL })).status, 201);
  assert.equal((await admin("POST", "/api/admin/users", { ...person, ...OFFICIAL })).status, 409);
  assert.equal(codes.has("919000000001"), false, "adding someone sends them nothing");

  const v = await call("POST", "/api/auth/verify-code", { body: { phone: person.phone, code: await codeFor(person.phone) } });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal(v.data.user.role_preset, "BUREAUCRACY_OFFICIALS");
  assert.equal(v.data.user.phone_verified, true);
  assert.ok(v.data.user.messaging_consent_at, "consent is recorded at the first sign-in");
});

test("a subscriber can change departments but not the persona; an admin can", { skip }, async () => {
  const phone = "9000000002";
  await admin("POST", "/api/admin/users", { phone, first_name: "Ravi", ...OFFICIAL });
  const { data: { token } } = await call("POST", "/api/auth/verify-code", { body: { phone, code: await codeFor(phone) } });
  const saved = await call("POST", "/api/preferences", { token, body: { ...VENDOR, pro_sub: 1, interests: { selected_presets: ["COMMERCIAL_VENDOR"], pro_sub: 1 } } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.user.preferred_departments, [18]);
  assert.equal(saved.data.user.role_preset, "BUREAUCRACY_OFFICIALS");
  assert.deepEqual(saved.data.user.selected_presets, ["BUREAUCRACY_OFFICIALS"]);
  assert.deepEqual(saved.data.user.preferred_audiences, ["BUREAUCRACY_OFFICIALS"]);
  assert.deepEqual(saved.data.user.preferred_beneficiaries, ["GOVT_EMPLOYEES"]);
  assert.equal(saved.data.user.pro_sub, null);

  assert.equal((await call("PATCH", `/api/admin/users/${phone}/persona`, { token, body: VENDOR })).status, 403, "not with a subscriber's session");
  assert.equal((await admin("PATCH", `/api/admin/users/${phone}/persona`, VENDOR)).status, 200);
  const after = (await me(token)).data.user;
  assert.equal(after.role_preset, "COMMERCIAL_VENDOR");
  assert.deepEqual(after.selected_presets, ["COMMERCIAL_VENDOR"]);
  assert.deepEqual(after.preferred_audiences, ["COMMERCIAL_VENDOR"]);
  assert.equal(after.first_name, "Ravi");
});

test("removing a subscriber ends their access, and their session can't bring them back", { skip }, async () => {
  const phone = "9000000010";
  await admin("POST", "/api/admin/users", { phone, first_name: "Meera", ...OFFICIAL });
  const { data: { token } } = await call("POST", "/api/auth/verify-code", { body: { phone, code: await codeFor(phone) } });
  assert.equal((await me(token)).status, 200);
  assert.equal((await admin("DELETE", `/api/admin/users/${phone}`)).status, 200);
  assert.equal((await me(token)).status, 401);
  assert.equal((await call("POST", "/api/preferences", { token, body: { is_active: true } })).status, 401);
  assert.equal((await call("POST", "/api/auth/request-code", { body: { phone } })).status, 404);
});

test("five wrong passwords lock the number, registered or not, and say nothing more", { skip }, async () => {
  await signup("9000000003", "right pass 1");
  for (const phone of ["9000000003", "9000000004"]) {
    for (let i = 1; i <= 4; i++) {
      const r = await login(phone, `wrong ${i}`, `10.1.0.${i}`);
      assert.equal(r.status, 401);
      assert.equal(r.data.error, "The number or password is wrong.");
    }
    const fifth = await login(phone, "wrong 5");
    assert.equal(fifth.status, 429);
    assert.equal(fifth.data.code, "password_locked");
  }
  const right = await login("9000000003", "right pass 1");
  assert.equal(right.status, 429, "locked even with the right password");
  // A WhatsApp code still works while the password is locked.
  const code = await codeFor("9000000003");
  assert.equal((await call("POST", "/api/auth/verify-code", { body: { phone: "9000000003", code } })).status, 200);
});

test("the owner confirming by code ends a stranger's password and sessions", { skip }, async () => {
  const stranger = await signup("9000000005", "stranger pass");
  assert.equal(stranger.status, 200);
  const code = await codeFor("9000000005");
  const owner = await call("POST", "/api/auth/verify-code", { body: { phone: "9000000005", code } });
  assert.equal(owner.status, 200);
  assert.equal(owner.data.user.phone_verified, true);
  assert.equal(owner.data.user.has_password, false, "the stranger's password is gone");
  assert.equal((await me(stranger.data.token)).status, 401, "the stranger is signed out");
  assert.equal((await me(owner.data.token)).status, 200);
  assert.equal((await login("9000000005", "stranger pass")).status, 401);
});

test("confirming one's own number while signed in keeps the password", { skip }, async () => {
  const s = await signup("9000000006", "my own pass");
  const code = await codeFor("9000000006");
  const v = await call("POST", "/api/auth/verify-code", { token: s.data.token, body: { phone: "9000000006", code } });
  assert.equal(v.status, 200);
  assert.equal(v.data.user.phone_verified, true);
  assert.equal(v.data.user.has_password, true);
  assert.equal((await me(s.data.token)).status, 200);
});

test("forgot password: a code sets a new one and ends old sessions", { skip }, async () => {
  const s = await signup("9000000007", "old pass 12");
  const code = await codeFor("9000000007");
  const weak = await call("POST", "/api/auth/verify-code", { body: { phone: "9000000007", code, new_password: "123" } });
  assert.equal(weak.status, 400, "a weak password is refused before the code is used");
  const v = await call("POST", "/api/auth/verify-code", { body: { phone: "9000000007", code, new_password: "new pass 12" } });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal((await me(s.data.token)).status, 401);
  assert.equal((await me(v.data.token)).status, 200);
  assert.equal((await login("9000000007", "old pass 12")).status, 401);
  assert.equal((await login("9000000007", "new pass 12")).status, 200);
});

test("changing a password needs the current one", { skip }, async () => {
  const s = await signup("9000000008", "current 123");
  const wrong = await call("POST", "/api/me/password", { token: s.data.token, body: { current_password: "nope", password: "next pass 1" } });
  assert.equal(wrong.status, 400, "not 401: that would sign the person out");
  const ok = await call("POST", "/api/me/password", { token: s.data.token, body: { current_password: "current 123", password: "next pass 1" } });
  assert.equal(ok.status, 200);
  assert.equal((await me(s.data.token)).status, 401, "other sessions end");
  assert.equal((await me(ok.data.token)).status, 200);
});

test("after taking a number back, the owner can add a password", { skip }, async () => {
  const s = await signup("9000000009", "a pass 1234");
  const code = await codeFor("9000000009");
  // The owner takes it back (no session): the password is cleared, the number confirmed.
  const v = await call("POST", "/api/auth/verify-code", { body: { phone: "9000000009", code } });
  const p = await call("POST", "/api/me/password", { token: v.data.token, body: { password: "owner 12345" } });
  assert.equal(p.status, 200, "confirmed now, so a first password is allowed");
  assert.equal((await me(s.data.token)).status, 401);
});
