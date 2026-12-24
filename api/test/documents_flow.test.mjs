// Translating an uploaded document: server.js against TEST_DATABASE_URL (its schema is DROPPED),
// with a stub translator that answers like translator/server.py.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { addProfile, caller, freshSchema, skip, sql, startApi } from "./harness.mjs";

const ID = "55555555-5555-4555-8555-555555555555";
let api, answer;
const seen = [];
const call = caller(() => api.base);
const translator = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
  if (req.url.endsWith(".pdf")) {
    res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" });
    return res.end("%PDF-1.4 english");
  }
  res.writeHead(answer.status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(answer.body));
});

before(async () => {
  if (skip) return;
  await freshSchema();
  await new Promise((r) => translator.listen(0, "127.0.0.1", r));
  api = await startApi({ TRANSLATOR_URL: `http://127.0.0.1:${translator.address().port}`, TRANSLATOR_API_KEY: "tkey", KNOWLEDGE_URL: "", WORKER_URL: "" });
});
after(() => { api?.stop(); translator.close(); });

test("a document goes to the translator as the signed-in person's own", { skip }, async () => {
  const phone = "9876500001";
  const file = Buffer.from("%PDF-1.4 \xff\x00 marathi", "latin1");
  const upload = (token, raw = file, headers = {}) => call("POST", "/api/translation/documents", { token, raw, headers: { "Content-Type": "application/octet-stream", ...headers } });

  assert.equal((await upload()).status, 401);
  assert.equal((await call("GET", `/api/translation/documents/${ID}`)).status, 401);
  assert.equal((await call("GET", `/api/translation/documents/${ID}/translated.pdf`)).status, 401);
  assert.equal(seen.length, 0, "nothing reaches the translator without a session");

  await addProfile(phone, "documents-pass-1");
  const { data: { token } } = await call("POST", "/api/auth/login-password", { body: { phone, password: "documents-pass-1" } });
  const [{ id }] = await sql("SELECT id FROM users WHERE phone = $1", [`91${phone}`]);

  answer = { status: 202, body: { id: ID, status: "working" } };
  const r = await upload(token, file, { "X-File-Name": encodeURIComponent("नोटीस (1).pdf"), "X-Owner": "someone-else" });
  assert.equal(r.status, 202, JSON.stringify(r.data));
  assert.equal(r.data.id, ID);
  const sent = seen.at(-1);
  assert.deepEqual(sent.body, file, "the file arrives unchanged");
  assert.equal(sent.headers["x-owner"], String(id), "the owner comes from the session, never from the request");
  assert.equal(sent.headers["x-translator-key"], "tkey");
  assert.equal(decodeURIComponent(sent.headers["x-file-name"]), "नोटीस (1).pdf");

  const res = await fetch(`${api.base}/api/translation/documents/${ID}/translated.pdf`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(await res.text(), "%PDF-1.4 english");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(seen.at(-1).headers["x-owner"], String(id));
  assert.equal((await call("GET", `/api/translation/documents/${ID}/meta.json`, { token })).status, 404);

  // Problems the person can act on are passed on; the translator's own are not, and never as a 401 (that signs people out).
  answer = { status: 429, body: { error: "Your previous document is still being translated." } };
  assert.deepEqual((await upload(token)).data, answer.body);
  answer = { status: 401, body: { error: "Invalid translator API key." } };
  assert.equal((await upload(token)).status, 502);

  const before = seen.length;
  assert.equal((await upload(token, Buffer.alloc(0))).status, 400);
  const big = await upload(token, Buffer.alloc(21 * 1024 * 1024));
  assert.equal(big.status, 413);
  assert.match(big.data.error, /20 MB/);
  assert.equal(seen.length, before);
});
