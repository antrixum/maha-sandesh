// The chat end to end (C.13 onwards): server.js against TEST_DATABASE_URL (its schema is
// DROPPED), with a stub knowledge service that streams answers like knowledge/server.py.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { addProfile, caller, freshSchema, skip, sql, startApi } from "./harness.mjs";

let api;
let spendOnCrash = false;
const asked = []; // bodies the stub knowledge service received
const call = caller(() => api.base);

function answerFor(question) {
  return {
    question, asked: question.startsWith("And") ? `Standalone: ${question}` : question, lang: "en", status: "answered",
    note: null, rewritten: false, dropped: [], searched: { lang: "en", gr_numbers: [] }, found_grs: ["202612161845497922", "202612181505055725"],
    claims: [{ text: "Rs 50 lakh is sanctioned for incinerators.", sources: [1] }],
    sources: [{ n: 1, passage_id: "11111111-1111-4111-8111-111111111111", doc_id: "22222222-2222-4222-8222-222222222222", doc_type: "gr",
      gr_number: "202612161845497922", title: "इन्सिनरेटर", title_en: "Incinerators", url: "https://gr.example/a.pdf",
      published_at: "2026-12-16", page_from: 2, page_to: 2, section: "निर्णय", para: "२", text: "Rs 50 lakh is sanctioned." }],
    text: "Rs 50 lakh is sanctioned for incinerators. [1]",
    usage: { cost_usd: 0.0123, calls: 5, input_tokens: 9000, output_tokens: 700, models: { "gemini-3.5-flash": 1, "gemini-3.1-flash-lite": 4 }, prompts: ["answer-1"] },
  };
}

const uploads = [];
const knowledge = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    if (req.headers["x-knowledge-key"] !== "kkey") { res.statusCode = 401; return res.end("{}"); }
    if (req.method === "GET" && req.url === "/documents/22222222-2222-4222-8222-222222222222/file") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="202612161845497922.pdf"');
      return res.end("%PDF-1.4 test");
    }
    if (req.method === "POST" && req.url.startsWith("/documents?")) {  // an upload (C.17)
      uploads.push({ query: Object.fromEntries(new URL(req.url, "http://x").searchParams), body, type: req.headers["content-type"] });
      if (body.length < 5) { res.statusCode = 400; return res.end(JSON.stringify({ detail: "The file is not a PDF." })); }
      return res.end(JSON.stringify({ id: "44444444-4444-4444-8444-444444444444", external_id: "WRD/2026/45", size: body.length }));
    }
    if (req.method === "POST" && /^\/documents\/[0-9a-f-]{36}\/remove$/.test(req.url)) return res.end(JSON.stringify({ removed: true, passages: 3 }));
    if (req.method === "GET" && req.url.startsWith("/documents?")) return res.end(JSON.stringify({ sources: [], documents: [], total: 0, url: req.url }));
    if (req.method === "GET") { res.statusCode = 404; return res.end("{}"); }
    const data = JSON.parse(body || "{}");
    asked.push(data);
    if (spendOnCrash) await sql("INSERT INTO ai_usage (service, purpose, model, cost_usd, ref) VALUES ('knowledge', 'answer', 'm', 0.02, $1)", [data.ref]);
    if (data.question.includes("crash")) { res.statusCode = 500; return res.end("{}"); }
    if (data.question.includes("slow")) await new Promise((r) => setTimeout(r, 400));
    res.setHeader("Content-Type", "application/x-ndjson");
    for (const step of ["search", "write", "check"]) {
      res.write(`${JSON.stringify({ type: "step", step })}\n`);
      await new Promise((r) => setTimeout(r, 20));
    }
    if (data.question.includes("fail")) {
      res.end(`${JSON.stringify({ type: "error", error: "RuntimeError: Qdrant down", usage: { cost_usd: 0.001, calls: 1, models: { "gemini-3.1-flash-lite": 1 }, prompts: [] } })}\n`);
    } else {
      res.end(`${JSON.stringify({ type: "answer", answer: answerFor(data.question) })}\n`);
    }
  });
});

before(async () => {
  if (skip) return;
  await freshSchema();
  await new Promise((r) => knowledge.listen(0, "127.0.0.1", r));
  api = await startApi({ KNOWLEDGE_URL: `http://127.0.0.1:${knowledge.address().port}`, KNOWLEDGE_API_KEY: "kkey", WORKER_URL: "",
    ADMIN_USER: "admin", ADMIN_PASS: "admin-test-pass" });
});

after(() => {
  if (process.env.SHOW_API_LOG) console.log(api?.log());
  api?.stop();
  knowledge.close();
});

let n = 0;
async function newUser() {
  const phone = `98${String(76500000 + ++n).padStart(8, "0")}`;
  await addProfile(phone, "chat-test-pass-1");
  const r = await call("POST", "/api/auth/login-password", { body: { phone, password: "chat-test-pass-1" }, ip: `10.9.${n}.1` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { phone, token: r.data.token };
}

test("a question, then a follow-up, is saved and can be reopened", { skip }, async () => {
  const { token } = await newUser();
  const first = await call("POST", "/api/chat/ask", { token, body: { question: "How much for hostel incinerators?" } });
  assert.equal(first.status, 200);
  assert.deepEqual(first.events.map((e) => e.type), ["start", "step", "step", "step", "answer"]);
  const conversation = first.events[0].conversation;
  assert.equal(conversation.title, "How much for hostel incinerators?");
  assert.equal(first.events[4].message.answer.claims[0].sources[0], 1);
  assert.equal(first.events[4].message.answer.sources[0].text, "Rs 50 lakh is sanctioned.");
  assert.equal(asked.at(-1).history.length, 0);
  assert.match(asked.at(-1).ref, /^chat:[0-9a-f-]{36}$/);

  const second = await call("POST", "/api/chat/ask", { token, body: { question: "And until when?", conversation_id: conversation.id } });
  assert.equal(second.events.at(-1).type, "answer");
  assert.deepEqual(asked.at(-1).history, [{ question: "How much for hostel incinerators?", answer: "Rs 50 lakh is sanctioned for incinerators. [1]" }]);

  const list = await call("GET", "/api/chat/conversations", { token });
  assert.deepEqual(list.data.conversations.map((c) => c.id), [conversation.id]);
  const open = await call("GET", `/api/chat/conversations/${conversation.id}`, { token });
  assert.deepEqual(open.data.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(open.data.messages[1].answer.sources[0].page_from, 2);
});

test("a question can be limited to a department, and the conversation keeps it (M.10)", { skip }, async () => {
  const { token } = await newUser();
  const r = await call("POST", "/api/chat/ask", { token, body: { question: "How long for a new connection?", scope: "pmc/water" } });
  assert.equal(asked.at(-1).scope, "pmc/water");
  const id = r.events[0].conversation.id;
  assert.equal((await call("GET", `/api/chat/conversations/${id}`, { token })).data.conversation.scope, "pmc/water");
  await call("POST", "/api/chat/ask", { token, body: { question: "And elsewhere?", conversation_id: id, scope: null } });
  assert.equal(asked.at(-1).scope, null);
  assert.equal((await call("POST", "/api/chat/ask", { token, body: { question: "Bad scope", scope: "../x" } })).status, 400);
});

test("where someone works is sent only when given and left on, and never with who they are (M.10b)", { skip }, async () => {
  const { phone, token } = await newUser();
  const ask = async (body = {}) => { await call("POST", "/api/chat/ask", { token, body: { question: "Latest orders?", ...body } }); return asked.at(-1); };
  assert.equal((await ask()).profile, null);
  assert.equal((await call("POST", "/api/me/work", { token, body: { work_unit: "nonsense" } })).status, 400);
  const saved = await call("POST", "/api/me/work", { token, body: { work_unit: "pmc/water" } });
  assert.equal(saved.data.user.work_unit, "pmc/water");
  const sent = await ask();
  assert.deepEqual(sent.profile, { unit: "pmc/water", districts: [] });
  assert.ok(!JSON.stringify(sent).includes(phone));
  assert.equal((await ask({ everyone: true })).profile, null, "Search all departments");
  await call("POST", "/api/me/work", { token, body: { personal_answers: false } });
  assert.equal((await ask()).profile, null, "switched off");
});

test("every answer is traced to its passages, models, time and cost", { skip }, async () => {
  const { phone, token } = await newUser();
  const r = await call("POST", "/api/chat/ask", { token, body: { question: "And the scheme's end date?" } });
  const answerId = r.events.at(-1).message.id;
  const [audit] = await sql("SELECT * FROM chat_audit WHERE answer_id = $1", [answerId]);
  assert.equal(audit.phone, `91${phone}`);
  assert.equal(audit.status, "answered");
  assert.equal(audit.asked, "Standalone: And the scheme's end date?");
  assert.deepEqual(audit.passage_ids, ["11111111-1111-4111-8111-111111111111"]);
  assert.deepEqual(audit.cited_grs, ["202612161845497922"]);
  assert.deepEqual(audit.found_grs, ["202612161845497922", "202612181505055725"]);
  assert.equal(Number(audit.cost_usd), 0.0123);
  assert.deepEqual(audit.models, { "gemini-3.5-flash": 1, "gemini-3.1-flash-lite": 4 });
  assert.ok(audit.latency_ms >= 0);
});

test("a failed answer leaves no half conversation, and is logged", { skip }, async () => {
  const { phone, token } = await newUser();
  for (const question of ["this will fail", "this will crash"]) {
    const r = await call("POST", "/api/chat/ask", { token, body: { question } });
    assert.equal(r.events.at(-1).type, "error");
    assert.equal(r.events.at(-1).conversation_deleted, true);
  }
  assert.equal((await call("GET", "/api/chat/conversations", { token })).data.conversations.length, 0);
  const rows = await sql("SELECT status, error, cost_usd FROM chat_audit WHERE phone = $1 ORDER BY id", [`91${phone}`]);
  assert.deepEqual(rows.map((x) => x.status), ["error", "error"]);
  assert.match(rows[0].error, /Qdrant down/);
  assert.equal(Number(rows[0].cost_usd), 0.001);
});

test("people see and delete only their own conversations; deleting keeps the audit without their words", { skip }, async () => {
  const a = await newUser();
  const b = await newUser();
  const r = await call("POST", "/api/chat/ask", { token: a.token, body: { question: "Pension for widows?" } });
  const id = r.events[0].conversation.id;
  assert.equal((await call("GET", `/api/chat/conversations/${id}`, { token: b.token })).status, 404);
  assert.equal((await call("POST", "/api/chat/ask", { token: b.token, body: { question: "And?", conversation_id: id } })).status, 404);
  assert.equal((await call("DELETE", `/api/chat/conversations/${id}`, { token: b.token })).status, 404);
  assert.equal((await call("DELETE", `/api/chat/conversations/${id}`, { token: a.token })).status, 200);
  assert.equal((await call("GET", `/api/chat/conversations/${id}`, { token: a.token })).status, 404);
  const [audit] = await sql("SELECT asked, searched, answer_id, cost_usd FROM chat_audit WHERE phone = $1", [`91${a.phone}`]);
  assert.deepEqual([audit.asked, audit.searched, audit.answer_id], [null, null, null]);
  assert.equal(Number(audit.cost_usd), 0.0123);
});

test("the chat needs sign-in and a real question", { skip }, async () => {
  assert.equal((await call("POST", "/api/chat/ask", { body: { question: "Pension?" } })).status, 401);
  assert.equal((await call("GET", "/api/chat/conversations")).status, 401);
  const { token } = await newUser();
  assert.equal((await call("POST", "/api/chat/ask", { token, body: { question: " " } })).status, 400);
  assert.equal((await call("POST", "/api/chat/ask", { token, body: { question: "x".repeat(1001) } })).status, 400);
});

// ---- access and limits (C.15) ----

async function setting(key, value) {
  await sql("UPDATE app_settings SET value = $2 WHERE key = $1", [key, JSON.stringify(value)]);
}

test("a person over the daily limit is told so, and no AI call is made", { skip }, async () => {
  const { token } = await newUser();
  await setting("chat.daily_questions", 2);
  try {
    let status = await call("GET", "/api/chat/status", { token });
    assert.deepEqual([status.data.available, status.data.used, status.data.left, status.data.limit], [true, 0, 2, 2]);
    const first = await call("POST", "/api/chat/ask", { token, body: { question: "Pension one?" } });
    assert.equal(first.events[0].left, 1);
    await call("POST", "/api/chat/ask", { token, body: { question: "this will fail" } }); // a failure does not count
    await call("POST", "/api/chat/ask", { token, body: { question: "Pension two?" } });
    const calls = asked.length;
    const over = await call("POST", "/api/chat/ask", { token, body: { question: "Pension three?" } });
    assert.equal(over.status, 429);
    assert.equal(over.data.code, "daily_limit");
    assert.match(over.data.error, /2 questions today/);
    assert.equal(asked.length, calls);
    status = await call("GET", "/api/chat/status", { token });
    assert.deepEqual([status.data.available, status.data.code, status.data.left], [false, "daily_limit", 0]);
    assert.ok(Date.parse(status.data.resets_at) > Date.now());
  } finally {
    await setting("chat.daily_questions", 20);
  }
});

test("the daily spend limit stops everyone, and switching the chat off too", { skip }, async () => {
  const { token } = await newUser();
  const calls = asked.length;
  await setting("chat.daily_spend_usd", 0.0001);
  try {
    const r = await call("POST", "/api/chat/ask", { token, body: { question: "Pension?" } });
    assert.equal(r.status, 429);
    assert.equal(r.data.code, "spend_limit");
  } finally {
    await setting("chat.daily_spend_usd", 5);
  }
  await setting("chat.enabled", false);
  try {
    const r = await call("POST", "/api/chat/ask", { token, body: { question: "Pension?" } });
    assert.equal(r.status, 503);
    assert.equal(r.data.code, "chat_off");
  } finally {
    await setting("chat.enabled", true);
  }
  assert.equal(asked.length, calls);
});

test("one question at a time per person", { skip }, async () => {
  const { token } = await newUser();
  const [a, b] = await Promise.all([
    call("POST", "/api/chat/ask", { token, body: { question: "slow question?" } }),
    new Promise((r) => setTimeout(r, 100)).then(() => call("POST", "/api/chat/ask", { token, body: { question: "Second?" } })),
  ]);
  assert.equal(a.events.at(-1).type, "answer");
  assert.equal(b.status, 409);
  assert.equal(b.data.code, "busy");
});

test("admins see today's use and change the limits", { skip }, async () => {
  const login = await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } });
  const admin = login.data.token;
  assert.equal((await call("GET", "/api/admin/chat")).status, 401);
  const view = await call("GET", "/api/admin/chat", { token: admin });
  assert.deepEqual(view.data.settings, { enabled: true, daily_questions: 20, daily_spend_usd: 5 });
  assert.ok(view.data.today.questions >= 1);
  assert.ok(view.data.today.spent > 0);
  assert.equal(view.data.days.length, 1);
  assert.equal((await call("POST", "/api/admin/chat/settings", { token: admin, body: { daily_questions: -1 } })).status, 400);
  const changed = await call("POST", "/api/admin/chat/settings", { token: admin, body: { daily_questions: 30, daily_spend_usd: 2.5 } });
  assert.deepEqual(changed.data.settings, { enabled: true, daily_questions: 30, daily_spend_usd: 2.5 });
  await call("POST", "/api/admin/chat/settings", { token: admin, body: { daily_questions: 20, daily_spend_usd: 5 } });
});

test("a citation's document opens from our copy", { skip }, async () => {
  const res = await fetch(`${api.base}/api/kb/documents/22222222-2222-4222-8222-222222222222/file`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition"), /inline/);
  assert.equal(await res.text(), "%PDF-1.4 test");
  assert.equal((await fetch(`${api.base}/api/kb/documents/33333333-3333-4333-8333-333333333333/file`)).status, 404);
  assert.equal((await fetch(`${api.base}/api/kb/documents/..%2Fetc/file`)).status, 404);
});

test("admins upload a PDF, list documents and remove one, through the knowledge service (C.17)", { skip }, async () => {
  const admin = (await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } })).data.token;
  const upload = (token, body = "%PDF-1.7 circular", query = "title=Desilting&doc_type=circular&licence=public&external_id=WRD/2026/45&bogus=x") =>
    fetch(`${api.base}/api/admin/knowledge/upload?${query}`, {
      method: "POST", body, headers: { "Content-Type": "application/pdf", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  assert.equal((await upload(null)).status, 401);
  const ok = await upload(admin);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).external_id, "WRD/2026/45");
  const sent = uploads.at(-1);
  assert.equal(sent.body, "%PDF-1.7 circular");
  assert.equal(sent.type, "application/pdf");
  assert.deepEqual(sent.query, { title: "Desilting", doc_type: "circular", licence: "public", external_id: "WRD/2026/45" });
  const refused = await upload(admin, "%PD");
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, "The file is not a PDF.");
  assert.equal((await upload(admin, "")).status, 400);

  const list = await call("GET", "/api/admin/knowledge?status=failed&source=admin-upload&q=tank", { token: admin });
  assert.equal(list.status, 200);
  assert.match(list.data.url, /status=failed/);
  assert.match(list.data.url, /source=admin-upload/);
  const removed = await call("POST", "/api/admin/knowledge/documents/44444444-4444-4444-8444-444444444444/remove", { token: admin, body: {} });
  assert.deepEqual(removed.data, { removed: true, passages: 3 });
  assert.equal((await call("POST", "/api/admin/knowledge/documents/44444444-4444-4444-8444-444444444444/remove", { body: {} })).status, 401);
});

test("only admins switch or check an outside source, with a plain true or false (M.08b)", { skip }, async () => {
  const admin = (await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } })).data.token;
  assert.equal((await call("POST", "/api/admin/knowledge/sources/pmc-law", { body: { enabled: true } })).status, 401);
  assert.equal((await call("POST", "/api/admin/knowledge/sources/pmc-law/check", { body: {} })).status, 401);
  assert.equal((await call("POST", "/api/admin/knowledge/sources/pmc-law", { token: admin, body: { enabled: "yes" } })).status, 400);
});

test("admins switch GR WhatsApp alerts off and on (migration 010)", { skip }, async () => {
  const admin = (await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } })).data.token;
  const flag = async () => (await sql("SELECT value FROM app_settings WHERE key = 'alerts.gr_whatsapp'"))[0].value;
  assert.equal(await flag(), true, "on by default");
  assert.equal((await call("POST", "/api/admin/whatsapp/alerts", { body: { enabled: false } })).status, 401);
  assert.equal((await call("POST", "/api/admin/whatsapp/alerts", { token: admin, body: { enabled: "no" } })).status, 400);
  assert.deepEqual((await call("POST", "/api/admin/whatsapp/alerts", { token: admin, body: { enabled: false } })).data, { success: true, enabled: false });
  assert.equal(await flag(), false);
  await call("POST", "/api/admin/whatsapp/alerts", { token: admin, body: { enabled: true } });
  assert.equal(await flag(), true);
});

test("the landing page's figures are public and count GRs", { skip }, async () => {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  await sql("INSERT INTO grs (ref_id, title, department_name) VALUES ($1, 'Stats test', 7) ON CONFLICT DO NOTHING", [`${today}999999999`]);
  const r = await call("GET", "/api/stats");
  assert.equal(r.status, 200);
  for (const key of ["grs", "grs_this_week", "departments", "documents_cited"]) assert.equal(typeof r.data[key], "number", key);
  assert.ok(r.data.grs >= 1 && r.data.grs_this_week >= 1 && r.data.departments >= 1);
});

test("the GR list finds a GR by number and by words in its title", { skip }, async () => {
  await sql("INSERT INTO grs (ref_id, title, title_mr, department_name) VALUES ('202612111602518447', 'Soft Loan Scheme 2026 for sugar factories', 'सॉफ्ट लोन योजना', 2) ON CONFLICT DO NOTHING");
  const byNumber = await call("GET", "/api/grs?q=" + encodeURIComponent("GR 2026 1211 1602 5184 47"));
  assert.deepEqual(byNumber.data.grs.map((g) => g.code), ["202612111602518447"]);
  assert.ok((await call("GET", "/api/grs?q=soft%20loan")).data.grs.some((g) => g.code === "202612111602518447"));
  assert.ok((await call("GET", "/api/grs?q=" + encodeURIComponent("सॉफ्ट"))).data.grs.some((g) => g.code === "202612111602518447"));
  assert.equal((await call("GET", "/api/grs?q=100%25_nothing")).data.grs.length, 0, "% and _ are plain characters");
});

// ---- answer feedback (C.16) ----

test("a Wrong answer appears in admin with its question and sources, and can be added to the test set", { skip }, async () => {
  const a = await newUser();
  const b = await newUser();
  const r = await call("POST", "/api/chat/ask", { token: a.token, body: { question: "Which fund is for hostel incinerators?" } });
  const answerId = r.events.at(-1).message.id;
  const questionId = r.events[0].question.id;
  assert.equal(r.events.at(-1).message.feedback, null);

  assert.equal((await call("POST", `/api/chat/messages/${answerId}/feedback`, { token: b.token, body: { rating: "wrong" } })).status, 404);
  assert.equal((await call("POST", `/api/chat/messages/${questionId}/feedback`, { token: a.token, body: { rating: "wrong" } })).status, 404);
  assert.equal((await call("POST", `/api/chat/messages/${answerId}/feedback`, { token: a.token, body: { rating: "bad" } })).status, 400);
  const saved = await call("POST", `/api/chat/messages/${answerId}/feedback`, { token: a.token, body: { rating: "wrong", comment: "The amount is 60 lakh." } });
  assert.deepEqual(saved.data.feedback, { rating: "wrong", comment: "The amount is 60 lakh." });
  const reopened = await call("GET", `/api/chat/conversations/${r.events[0].conversation.id}`, { token: a.token });
  assert.deepEqual(reopened.data.messages[1].feedback, { rating: "wrong", comment: "The amount is 60 lakh." });

  const admin = (await call("POST", "/api/admin/login", { body: { username: "admin", password: "admin-test-pass" } })).data.token;
  const list = await call("GET", "/api/admin/chat/feedback?rating=wrong&open=1", { token: admin });
  const item = list.data.feedback.find((f) => f.message_id === answerId);
  assert.equal(item.question, "Which fund is for hostel incinerators?");
  assert.equal(item.comment, "The amount is 60 lakh.");
  assert.equal(item.answer.sources[0].gr_number, "202612161845497922");
  assert.deepEqual(item.found_grs, ["202612161845497922", "202612181505055725"]);
  assert.equal(item.test_id, null);
  assert.ok(list.data.counts.some((c) => c.rating === "wrong" && c.n >= 1));

  assert.equal((await call("POST", `/api/admin/chat/feedback/${answerId}/test-set`, { token: admin, body: { question: "x?", lang: "en", gr: "123" } })).status, 400);
  const added = await call("POST", `/api/admin/chat/feedback/${answerId}/test-set`, {
    token: admin, body: { question: item.question, lang: "en", gr: "202612161845497922", facts: ["60", " "], note: "reported wrong" },
  });
  assert.equal(added.status, 200);
  const [row] = await sql("SELECT question, lang, gr, facts, from_message FROM kb_eval_questions WHERE id = $1", [added.data.test_id]);
  assert.deepEqual(row, { question: "Which fund is for hostel incinerators?", lang: "en", gr: "202612161845497922", facts: ["60"], from_message: answerId });
  const after = await call("GET", "/api/admin/chat/feedback?rating=wrong", { token: admin });
  const done = after.data.feedback.find((f) => f.message_id === answerId);
  assert.equal(done.test_id, added.data.test_id);
  assert.ok(done.reviewed_at);
  assert.equal((await call("GET", "/api/admin/chat/feedback?rating=wrong&open=1", { token: admin })).data.feedback.some((f) => f.message_id === answerId), false);
  assert.equal((await call("GET", "/api/admin/chat/test-set", { token: admin })).data.questions[0].id, added.data.test_id);

  // A new rating opens it again; rating null removes it.
  await call("POST", `/api/chat/messages/${answerId}/feedback`, { token: a.token, body: { rating: "missing" } });
  assert.equal((await sql("SELECT reviewed_at FROM chat_feedback WHERE message_id = $1", [answerId]))[0].reviewed_at, null);
  await call("POST", `/api/chat/messages/${answerId}/feedback`, { token: a.token, body: { rating: null } });
  assert.equal((await sql("SELECT count(*)::int AS n FROM chat_feedback WHERE message_id = $1", [answerId]))[0].n, 0);
});

test("an answer that ends without its cost is charged what ai_usage says", { skip }, async () => {
  const { phone, token } = await newUser();
  spendOnCrash = true;
  await call("POST", "/api/chat/ask", { token, body: { question: "this will crash" } });
  spendOnCrash = false;
  const [row] = await sql("SELECT cost_usd::float AS cost FROM chat_audit WHERE phone = $1", [`91${phone}`]);
  assert.equal(row.cost, 0.02);
});

test("a burst of questions is answered once", { skip }, async () => {
  const { phone, token } = await newUser();
  const all = await Promise.all(Array.from({ length: 8 }, () => call("POST", "/api/chat/ask", { token, body: { question: "slow burst?" } })));
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(all.filter((r) => r.data?.code === "busy").length, 7);
  assert.equal((await sql("SELECT 1 FROM chat_audit WHERE phone = $1", [`91${phone}`])).length, 1);
});

test("deleting the conversation while its answer is written still counts the answer, without the words", { skip }, async () => {
  const { phone, token } = await newUser();
  const asking = call("POST", "/api/chat/ask", { token, body: { question: "slow private question?" } });
  let row;
  for (let i = 0; i < 50 && !row; i++) {
    await new Promise((r) => setTimeout(r, 20));
    [row] = await sql("SELECT id FROM chat_conversations WHERE phone = $1", [`91${phone}`]);
  }
  assert.equal((await call("DELETE", `/api/chat/conversations/${row.id}`, { token })).status, 200);
  const r = await asking;
  assert.equal(r.events.at(-1).code, "deleted");
  const [audit] = await sql("SELECT status, asked, searched, answer_id, cost_usd::float AS cost FROM chat_audit WHERE phone = $1", [`91${phone}`]);
  assert.deepEqual(audit, { status: "answered", asked: null, searched: null, answer_id: null, cost: 0.0123 });
  assert.equal((await call("GET", "/api/chat/status", { token })).data.used, 1, "it counts toward the daily limit");
});

test("after a refused question the next one is not called busy", { skip }, async () => {
  const { token } = await newUser();
  await sql("UPDATE app_settings SET value = 'false' WHERE key = 'chat.enabled'");
  assert.equal((await call("POST", "/api/chat/ask", { token, body: { question: "Pension?" } })).status, 503);
  await sql("UPDATE app_settings SET value = 'true' WHERE key = 'chat.enabled'");
  assert.equal((await call("POST", "/api/chat/ask", { token, body: { question: "Pension?" } })).events.at(-1).type, "answer");
});
