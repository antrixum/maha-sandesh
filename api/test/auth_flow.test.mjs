// Sign-in flows end to end (C.28): starts server.js against TEST_DATABASE_URL, a
// throwaway Postgres (this test DROPS its public schema), with a stub worker that
// catches the WhatsApp codes. Skipped without TEST_DATABASE_URL.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { addProfile, freshSchema, skip, sql, startApi } from "./harness.mjs";

let api, worker, base;
const codes = new Map(); // phone -> last code sent
let sent = 0; // WhatsApp messages the worker was asked for
let workerDelay = 0; // ms the worker takes to send

before(async () => {
  if (skip) return;
  await freshSchema();

  worker = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { phone, code } = JSON.parse(body || "{}");
      codes.set(phone, code);
      sent += 1;
      res.setHeader("Content-Type", "application/json");
      setTimeout(() => res.end(JSON.stringify({ sent: true })), workerDelay);
    });
  });
  await new Promise((r) => worker.listen(0, "127.0.0.1", r));

  api = await startApi({
    WORKER_URL: `http://127.0.0.1:${worker.address().port}`, WORKER_API_KEY: "test",
    ADMIN_USER: "admin", ADMIN_PASS: "admin-test-pass",
  });
  base = api.base;
});

after(() => {
  api?.stop();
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

test("a burst of code requests sends one message", { skip }, async () => {
  const phone = "9000000020";
  await addProfile(phone, "some pass 1");
  const before = sent;
  workerDelay = 300; // the others arrive while the first is being sent
  const all = await Promise.all(Array.from({ length: 20 }, () => call("POST", "/api/auth/request-code", { body: { phone } })));
  workerDelay = 0;
  assert.equal(sent - before, 1);
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(all.filter((r) => r.data.code === "too_soon").length, 19);
  const v = await call("POST", "/api/auth/verify-code", { body: { phone, code: codes.get(`91${phone}`) } });
  assert.equal(v.status, 200, "and the code works");
});

test("one address can't ask for codes without end", { skip }, async () => {
  const ip = "10.9.0.1";
  for (let i = 0; i < 30; i++) {
    const r = await call("POST", "/api/auth/request-code", { ip, body: { phone: `80000000${String(i).padStart(2, "0")}` } });
    assert.equal(r.status, 404);
  }
  const r = await call("POST", "/api/auth/request-code", { ip, body: { phone: "8000000099" } });
  assert.equal(r.status, 429);
  assert.equal((await call("POST", "/api/auth/request-code", { body: { phone: "8000000099" } })).status, 404, "others are not affected");
});

test("a burst of password guesses checks no more than five", { skip }, async () => {
  const phone = "9000000021";
  await signup(phone, "right pass 1");
  const guesses = await Promise.all(Array.from({ length: 30 }, (_, i) => login(phone, i === 29 ? "right pass 1" : `guess ${i} x`)));
  assert.equal(guesses.filter((r) => r.status === 200).length, 0, "the right one came after the lock");
  assert.equal(guesses.filter((r) => r.status === 401).length, 4);
  assert.equal(guesses.filter((r) => r.status === 429).length, 26);
});

test("the right password on the last try still signs in, and many can share an address", { skip }, async () => {
  const phone = "9000000022";
  await signup(phone, "right pass 1");
  for (let i = 0; i < 4; i++) assert.equal((await login(phone, "wrong one")).status, 401);
  assert.equal((await login(phone, "right pass 1")).status, 200);
  for (let i = 0; i < 32; i++) assert.equal((await login(phone, "right pass 1", "10.9.0.2")).status, 200, `sign-in ${i + 1}`);
});

test("ten wrong admin passwords lock the address, not the admin", { skip }, async () => {
  const attempt = (password, ip) => call("POST", "/api/admin/login", { ip, body: { username: "admin", password } });
  const burst = await Promise.all(Array.from({ length: 25 }, (_, i) => attempt(`guess ${i}`, "10.9.0.3")));
  assert.equal(burst.filter((r) => r.status === 401).length, 10);
  assert.equal(burst.filter((r) => r.status === 429).length, 15);
  assert.equal((await attempt("admin-test-pass", "10.9.0.3")).status, 429);
  assert.equal((await attempt("admin-test-pass", "10.9.0.4")).status, 200, "from another address");
});

test("guesses from many addresses slow admin sign-in down, and never lock it", { skip }, async () => {
  const attempt = (password, ip) => call("POST", "/api/admin/login", { ip, body: { username: "admin", password } });
  await Promise.all(Array.from({ length: 60 }, (_, i) => attempt("guess", `10.8.0.${i}`)));
  const start = Date.now();
  assert.equal((await attempt("admin-test-pass", "10.8.1.1")).status, 200);
  assert.ok(Date.now() - start >= 1900, "it waited");
});

test("the admin console never receives a password hash, and hears when a number is unknown", { skip }, async () => {
  const phone = "9000000023";
  await signup(phone, "some pass 1");
  for (const [url, body] of [["status", { is_active: false }], ["pro", { pro_sub: 1 }]]) {
    const r = await admin("PATCH", `/api/admin/users/${phone}/${url}`, body);
    assert.equal(r.status, 200);
    assert.doesNotMatch(JSON.stringify(r.data), /scrypt|password|sessions/);
    assert.equal((await admin("PATCH", `/api/admin/users/9111111111/${url}`, body)).status, 404);
  }
  assert.doesNotMatch(JSON.stringify((await admin("GET", "/api/admin/users")).data), /scrypt/);
  assert.equal((await admin("DELETE", "/api/admin/users/9111111111")).status, 404);
});

test("a number that is removed and added again does not bring old sessions back", { skip }, async () => {
  const phone = "9000000024";
  await admin("POST", "/api/admin/users", { phone, first_name: "Old", ...OFFICIAL });
  const { data: { token } } = await call("POST", "/api/auth/verify-code", { body: { phone, code: await codeFor(phone) } });
  assert.equal((await admin("DELETE", `/api/admin/users/${phone}`)).status, 200);
  assert.equal((await admin("POST", "/api/admin/users", { phone, first_name: "New", ...OFFICIAL })).status, 201);
  assert.equal((await me(token)).status, 401);
});

test("deleting a profile clears the person's questions and keeps the spend", { skip }, async () => {
  for (const [phone, remove] of [
    ["9000000025", (token) => call("DELETE", "/api/profile", { token })],
    ["9000000026", () => admin("DELETE", "/api/admin/users/9000000026")],
  ]) {
    const { data: { token } } = await signup(phone, "some pass 1");
    const [{ id }] = await sql(`INSERT INTO chat_audit (phone, status, asked, searched, cost_usd)
      VALUES ($1, 'answered', 'My suspension?', '{"lang":"en"}', 0.01) RETURNING id`, [`91${phone}`]);
    assert.equal((await remove(token)).status, 200);
    const [row] = await sql("SELECT phone, asked, searched, cost_usd::float AS cost FROM chat_audit WHERE id = $1", [id]);
    assert.deepEqual(row, { phone: null, asked: null, searched: null, cost: 0.01 });
  }
});

test("the health check asks the database", { skip }, async () => {
  const r = await call("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.data.databaseConnected, true);
});
