// Translating a GR by its number: who may start a new (paid) translation and how many, with a
// stub translator. server.js against TEST_DATABASE_URL (its schema is DROPPED).
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { addProfile, caller, freshSchema, skip, sql, startApi } from "./harness.mjs";

const KNOWN = "202612071153183116";
const CACHED = "202612041048238320";
let api, fail = null;
const paid = [], bodies = []; // GRs the translator was told to translate; everything it was sent
const call = caller(() => api.base);
const translator = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
  bodies.push(body);
  const json = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  const done = { success: true, gr_code: body.gr_code, translated_pdf: `translated_${body.gr_code}.pdf` };
  if (body.cached_only) return body.gr_code === CACHED ? json(200, done) : json(404, { error: "Not translated yet." });
  paid.push(body.gr_code);
  if (fail) return json(fail.status, { error: fail.error });
  json(200, done);
});
const code = (n) => String(202600000000000000n + BigInt(n));
const ask = (gr_code, options = {}) => call("POST", "/api/translation/process", { ...options, body: { gr_code, ...options.body } });

before(async () => {
  if (skip) return;
  await freshSchema();
  await new Promise((r) => translator.listen(0, "127.0.0.1", r));
  api = await startApi({ TRANSLATOR_URL: `http://127.0.0.1:${translator.address().port}`, KNOWLEDGE_URL: "", WORKER_URL: "" });
  await sql("INSERT INTO grs (ref_id, title) VALUES ($1, 'A GR')", [KNOWN]);
});
after(() => { api?.stop(); translator.close(); });

test("signed out: finished translations and GRs we know, nothing else", { skip }, async () => {
  for (const bad of ["123", `${KNOWN}1`, `x${KNOWN}`, "", null]) assert.equal((await ask(bad)).status, 400);
  assert.equal(bodies.length, 0);

  assert.equal((await ask(CACHED)).status, 200);
  assert.deepEqual(paid, [], "a finished translation costs nothing");
  assert.equal((await sql("SELECT * FROM daily_counts")).length, 0);

  const made_up = await ask(code(1));
  assert.equal(made_up.status, 401);
  assert.equal(made_up.data.code, "signin_required");
  assert.deepEqual(paid, []);

  const r = await ask(KNOWN);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.translated_pdf_url, `/translations/translated_${KNOWN}.pdf`);
  assert.deepEqual(paid, [KNOWN]);

  assert.equal((await call("POST", "/api/translation/run", { body: { run_live: true } })).status, 404, "the open re-run route is gone");
});

test("a phone number tells nobody whether it is registered", { skip }, async () => {
  await addProfile("9876500011", "translate-pass-1");
  const r = await ask(KNOWN, { body: { phone: "9876500011", user_id: "11111111-1111-4111-8111-111111111111" } });
  assert.equal(r.status, 200);
  assert.equal("user_id" in r.data, false);
  assert.deepEqual(Object.keys(bodies.at(-1)), ["gr_code"], "neither is passed on");
});

test("limits: 20 a day each, and one number for the whole site that a burst cannot pass", { skip }, async () => {
  const { data: { token } } = await call("POST", "/api/auth/login-password", { body: { phone: "9876500011", password: "translate-pass-1" } });
  paid.length = 0;
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => ask(code(100 + i), { token })));
  assert.equal(burst.filter((r) => r.status === 200).length, 20);
  assert.equal(burst.filter((r) => r.status === 429 && r.data.code === "daily_limit").length, 10);
  assert.equal(paid.length, 20);
  assert.equal((await ask(CACHED, { token })).status, 200, "finished ones still open");

  await sql("DELETE FROM daily_counts");
  await sql("INSERT INTO app_settings (key, value) VALUES ('translate.daily_new', '3')");
  paid.length = 0;
  const all = await Promise.all(Array.from({ length: 12 }, () => ask(KNOWN))); // each from another address
  assert.equal(all.filter((r) => r.status === 200).length, 3);
  assert.equal(paid.length, 3);
  await sql("UPDATE app_settings SET value = '0' WHERE key = 'translate.daily_new'");
  await sql("DELETE FROM daily_counts");
  assert.equal((await ask(KNOWN)).status, 429, "0 stops new translations");
  await sql("DELETE FROM app_settings WHERE key = 'translate.daily_new'");
});

test("what went wrong is said, the translator's own problems are not", { skip }, async () => {
  for (const [status, error, out] of [[404, "No GR with this number.", 404], [429, "Many translations are running.", 429], [503, "The site is not answering.", 503]]) {
    fail = { status, error };
    const r = await ask(KNOWN);
    assert.deepEqual([r.status, r.data.error], [out, error]);
  }
  for (const status of [401, 500]) {
    fail = { status, error: "secret detail" };
    const r = await ask(KNOWN);
    assert.equal(r.status, 502);
    assert.doesNotMatch(r.data.error, /secret/);
  }
  fail = null;
});
