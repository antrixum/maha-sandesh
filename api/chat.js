import { Readable } from "node:stream";

// The cited chat (C.13): conversations, questions and answers, and the audit log.
// Answers come from the knowledge service's POST /chat (knowledge/server.py), which
// streams its steps as lines of JSON; they are passed on to the browser the same way.
// Tables: db/migrations/007_chat.sql.

const HISTORY_TURNS = 3; // earlier questions and answers sent with a follow-up
const QUESTION_MAX = 1000;
const ANSWER_TIMEOUT_MS = 240_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCOPE = /^[a-z0-9-]{1,30}(\/[a-z0-9-]{1,50})?$/; // an organisation or one of its departments, as in kg_nodes
const DEPARTMENTS_CACHE_MS = 10 * 60_000;

const STATUSES = new Set(["answered", "partial", "no_evidence"]);
const RATINGS = new Set(["helpful", "wrong", "missing"]);
const COMMENT_MAX = 2000;
// Access and limits (C.15): every signed-in user (decision D2), a number of questions a day
// each and a cap on what all answers together may cost a day, both per IST day and both
// changed on the admin Chat page (app_settings, migration 007). Checked before any AI call.
export const DEFAULT_SETTINGS = { enabled: true, daily_questions: 20, daily_spend_usd: 5 };
const SETTING_KEYS = { enabled: "chat.enabled", daily_questions: "chat.daily_questions", daily_spend_usd: "chat.daily_spend_usd" };
const IST_TODAY = "date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
const FAILED = "The answer could not be written just now. Please ask again in a minute.";

/** What a stored answer keeps: its claims and a copy of each cited passage. */
export function storedAnswer(out) {
  return {
    status: out.status,
    lang: out.lang,
    note: out.note || null,
    // What was searched, whose department came first, and the departments the sources concern (M.10)
    scope: out.scope || null,
    personal: out.personal || null,
    departments: (out.departments || []).map((d) => ({
      id: d.id, name: d.name, name_mr: d.name_mr || null, related: Boolean(d.related), reason: d.reason || null, works_with: d.works_with || null,
    })),
    claims: (out.claims || []).map((c) => ({ text: String(c.text), sources: (c.sources || []).map(Number) })),
    sources: (out.sources || []).map((s) => ({
      n: s.n, passage_id: s.passage_id, doc_id: s.doc_id || null, doc_type: s.doc_type || "gr",
      gr_number: s.gr_number, title: s.title, title_en: s.title_en || null, url: s.url || null,
      published_at: s.published_at || null, page_from: s.page_from, page_to: s.page_to,
      section: s.section || null, para: s.para || null, text: s.text,
    })),
  };
}

function toMessage(row) {
  return {
    id: row.id, role: row.role, text: row.text, created_at: row.created_at,
    ...(row.role === "assistant" ? { answer: row.answer, feedback: row.feedback ?? null } : {}),
  };
}

function titleOf(question) {
  const line = question.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}

/** Reads lines of JSON from a fetch body, calling onEvent for each. */
async function readLines(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) await onEvent(JSON.parse(line));
    }
  }
  if (buffer.trim()) await onEvent(JSON.parse(buffer));
}

/** The next IST midnight, when daily limits start again. */
export function nextIstMidnight(now = Date.now()) {
  const ist = now + 330 * 60_000;
  return new Date(Math.floor(ist / 86_400_000 + 1) * 86_400_000 - 330 * 60_000);
}

/** What the person says about their work, for ordering Ask's results (M.09b): only when they answered
 *  and left it on. Never a name or number. */
export function askProfile(user) {
  if (!user?.work_unit || user.personal_answers === false) return null;
  return { unit: user.work_unit, districts: user.preferred_districts || [] };
}

export function registerChat(app, { query, requireUser, verifyAdminSession, knowledgeUrl, knowledgeKey }) {
  const knowledgeReady = () => Boolean(knowledgeUrl && knowledgeKey);
  const busy = new Set(); // phones with a question being answered: one at a time each

  async function settings() {
    const rows = await query("SELECT key, value FROM app_settings WHERE key = ANY($1)", [Object.values(SETTING_KEYS)]);
    const out = { ...DEFAULT_SETTINGS };
    for (const [name, key] of Object.entries(SETTING_KEYS)) {
      const row = rows.find((r) => r.key === key);
      if (row) out[name] = row.value;
    }
    return out;
  }

  async function today(phone) {
    const [row] = await query(
      `SELECT count(*) FILTER (WHERE phone = $1 AND status <> 'error') AS used, coalesce(sum(cost_usd), 0)::float AS spent
       FROM chat_audit WHERE created_at >= ${IST_TODAY}`, [phone]);
    return row;
  }

  /** Whether this person may ask now: { ok, code, error, used, limit, left, resets_at }. */
  async function access(phone) {
    const [config, day] = await Promise.all([settings(), today(phone)]);
    const limit = Math.max(0, Number(config.daily_questions) || 0);
    const view = { used: day.used, limit, left: Math.max(0, limit - day.used), resets_at: nextIstMidnight().toISOString() };
    if (!config.enabled || !knowledgeReady()) {
      return { ...view, ok: false, code: "chat_off", error: "The chat is switched off for now. Please try again later." };
    }
    if (day.used >= limit) {
      return { ...view, ok: false, code: "daily_limit", error: `You have asked ${limit} questions today, the most for one day. You can ask again after midnight.` };
    }
    if (day.spent >= Number(config.daily_spend_usd)) {
      return { ...view, ok: false, code: "spend_limit", error: "The chat has answered as many questions as it can today. Please try again tomorrow." };
    }
    return { ...view, ok: true };
  }

  app.get("/api/chat/status", requireUser, async (req, res) => {
    try {
      const { ok, code, error, used, limit, left, resets_at } = await access(req.userPhone);
      res.setHeader("Cache-Control", "no-store");
      res.json({ available: ok, code: code || null, message: error || null, used, limit, left, resets_at });
    } catch (err) {
      console.error("chat status error:", err);
      res.status(500).json({ error: "The chat could not be checked." });
    }
  });

  // Admin: the settings and today's use.
  app.get("/api/admin/chat", verifyAdminSession, async (req, res) => {
    try {
      const [config, [day], days] = await Promise.all([
        settings(),
        query(`SELECT count(*) FILTER (WHERE status <> 'error') AS questions, count(DISTINCT phone) FILTER (WHERE status <> 'error') AS people,
                      count(*) FILTER (WHERE status = 'error') AS errors, count(*) FILTER (WHERE status = 'no_evidence') AS no_evidence,
                      coalesce(sum(cost_usd), 0)::float AS spent, coalesce(avg(latency_ms) FILTER (WHERE status <> 'error'), 0)::float AS avg_ms
               FROM chat_audit WHERE created_at >= ${IST_TODAY}`),
        query(`SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
                      count(*) FILTER (WHERE status <> 'error') AS questions, count(DISTINCT phone) AS people,
                      count(*) FILTER (WHERE status = 'error') AS errors, coalesce(sum(cost_usd), 0)::float AS spent
               FROM chat_audit WHERE created_at >= ${IST_TODAY} - interval '13 days' GROUP BY 1 ORDER BY 1 DESC`),
      ]);
      res.setHeader("Cache-Control", "no-store");
      res.json({ settings: config, knowledge_ready: knowledgeReady(), today: day, days, resets_at: nextIstMidnight().toISOString() });
    } catch (err) {
      console.error("admin chat error:", err);
      res.status(500).json({ error: "Chat figures could not be loaded." });
    }
  });

  app.post("/api/admin/chat/settings", verifyAdminSession, async (req, res) => {
    const body = req.body || {};
    const changes = {};
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") return res.status(400).json({ error: "enabled must be true or false." });
      changes.enabled = body.enabled;
    }
    if (body.daily_questions !== undefined) {
      const n = Number(body.daily_questions);
      if (!Number.isInteger(n) || n < 0 || n > 1000) return res.status(400).json({ error: "Questions a day must be a whole number from 0 to 1000." });
      changes.daily_questions = n;
    }
    if (body.daily_spend_usd !== undefined) {
      const n = Number(body.daily_spend_usd);
      if (!Number.isFinite(n) || n < 0 || n > 1000) return res.status(400).json({ error: "The daily spend limit must be from $0 to $1000." });
      changes.daily_spend_usd = Math.round(n * 100) / 100;
    }
    if (!Object.keys(changes).length) return res.status(400).json({ error: "Nothing to change." });
    try {
      for (const [name, value] of Object.entries(changes)) {
        await query(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [SETTING_KEYS[name], JSON.stringify(value)]);
      }
      res.json({ settings: await settings() });
    } catch (err) {
      console.error("admin chat settings error:", err);
      res.status(500).json({ error: "The settings could not be saved." });
    }
  });

  async function ownConversation(id, phone) {
    if (!UUID.test(String(id || ""))) return null;
    const [row] = await query("SELECT id, title, scope, created_at, updated_at FROM chat_conversations WHERE id = $1 AND phone = $2", [id, phone]);
    return row || null;
  }

  // Our copy of a cited document, opened at the cited page (#page=N in the link). Public, like
  // the GRs themselves; ids are random, and only documents we keep a copy of are served.
  app.get("/api/kb/documents/:id/file", async (req, res) => {
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Not found" });
    if (!knowledgeReady()) return res.status(503).json({ error: "Documents are not available right now." });
    try {
      const upstream = await fetch(`${knowledgeUrl}/documents/${req.params.id}/file`, {
        headers: { "X-Knowledge-Key": knowledgeKey }, signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok || !upstream.body) {
        return res.status(upstream.status === 404 ? 404 : 502).json({ error: upstream.status === 404 ? "We have no copy of that document." : "The document could not be fetched." });
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", upstream.headers.get("content-disposition") || "inline");
      res.setHeader("Cache-Control", "private, max-age=3600");
      const length = upstream.headers.get("content-length");
      if (length) res.setHeader("Content-Length", length);
      Readable.fromWeb(upstream.body).on("error", () => res.destroy()).pipe(res);
    } catch (err) {
      console.error("document file error:", err.message || err);
      if (!res.headersSent) res.status(502).json({ error: "The document could not be fetched." });
    }
  });

  // The departments a question can be limited to, and people can say they work in. Public: the
  // sign-up page asks too.
  let departments = { at: 0, data: null };
  app.get("/api/chat/departments", async (_req, res) => {
    try {
      if (!departments.data || Date.now() - departments.at > DEPARTMENTS_CACHE_MS) {
        if (!knowledgeReady()) return res.status(503).json({ error: "Departments are not available right now." });
        const upstream = await fetch(`${knowledgeUrl}/departments`, { headers: { "X-Knowledge-Key": knowledgeKey }, signal: AbortSignal.timeout(8000) });
        if (!upstream.ok) throw new Error(`knowledge service answered ${upstream.status}`);
        departments = { at: Date.now(), data: await upstream.json() };
      }
      res.setHeader("Cache-Control", "public, max-age=600");
      res.json({ organisations: departments.data.organisations || [] });
    } catch (err) {
      console.error("departments error:", err.message || err);
      res.status(502).json({ error: "Departments could not be loaded." });
    }
  });

  app.get("/api/chat/conversations", requireUser, async (req, res) => {
    try {
      const rows = await query(
        `SELECT id, title, scope, created_at, updated_at FROM chat_conversations WHERE phone = $1
         ORDER BY updated_at DESC LIMIT 200`, [req.userPhone]);
      res.setHeader("Cache-Control", "no-store");
      res.json({ conversations: rows });
    } catch (err) {
      console.error("chat list error:", err);
      res.status(500).json({ error: "Your conversations could not be loaded." });
    }
  });

  app.get("/api/chat/conversations/:id", requireUser, async (req, res) => {
    try {
      const conversation = await ownConversation(req.params.id, req.userPhone);
      if (!conversation) return res.status(404).json({ error: "That conversation was not found. It may have been deleted." });
      const rows = await query(
        `SELECT m.id, m.role, m.text, m.answer, m.created_at,
                (SELECT jsonb_build_object('rating', f.rating, 'comment', f.comment) FROM chat_feedback f WHERE f.message_id = m.id) AS feedback
         FROM chat_messages m WHERE m.conversation_id = $1 ORDER BY m.created_at, m.role DESC`, [conversation.id]);
      res.setHeader("Cache-Control", "no-store");
      res.json({ conversation, messages: rows.map(toMessage) });
    } catch (err) {
      console.error("chat load error:", err);
      res.status(500).json({ error: "The conversation could not be loaded." });
    }
  });

  // Deletes the conversation and its messages. The audit rows stay for limits and spend,
  // without the person's words.
  app.delete("/api/chat/conversations/:id", requireUser, async (req, res) => {
    try {
      if (!UUID.test(req.params.id)) return res.status(404).json({ error: "That conversation was not found." });
      const rows = await query(
        `WITH gone AS (DELETE FROM chat_conversations WHERE id = $1 AND phone = $2 RETURNING id),
              scrub AS (UPDATE chat_audit SET asked = NULL, searched = NULL WHERE conversation_id IN (SELECT id FROM gone))
         SELECT id FROM gone`, [req.params.id, req.userPhone]);
      if (!rows.length) return res.status(404).json({ error: "That conversation was not found." });
      res.json({ deleted: true });
    } catch (err) {
      console.error("chat delete error:", err);
      res.status(500).json({ error: "The conversation could not be deleted." });
    }
  });

  // Answer feedback (C.16): Helpful, Wrong or Missing something, with a comment; rating null removes it.
  app.post("/api/chat/messages/:id/feedback", requireUser, async (req, res) => {
    const rating = req.body?.rating ?? null;
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (rating !== null && !RATINGS.has(rating)) return res.status(400).json({ error: "Choose Helpful, Wrong or Missing something." });
    if (comment.length > COMMENT_MAX) return res.status(400).json({ error: `Comments can be up to ${COMMENT_MAX} characters.` });
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "That answer was not found." });
    try {
      const [own] = await query(
        `SELECT m.id FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
         WHERE m.id = $1 AND m.role = 'assistant' AND c.phone = $2`, [req.params.id, req.userPhone]);
      if (!own) return res.status(404).json({ error: "That answer was not found." });
      if (rating === null) {
        await query("DELETE FROM chat_feedback WHERE message_id = $1", [own.id]);
        return res.json({ feedback: null });
      }
      await query(
        `INSERT INTO chat_feedback (message_id, phone, rating, comment) VALUES ($1, $2, $3, $4)
         ON CONFLICT (message_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, updated_at = now(), reviewed_at = NULL`,
        [own.id, req.userPhone, rating, comment || null]);
      res.json({ feedback: { rating, comment: comment || null } });
    } catch (err) {
      console.error("chat feedback error:", err);
      res.status(500).json({ error: "Your feedback could not be saved." });
    }
  });

  // Admin: feedback beside its question, answer, sources and audit row; newest first.
  app.get("/api/admin/chat/feedback", verifyAdminSession, async (req, res) => {
    const rating = RATINGS.has(req.query.rating) ? req.query.rating : null;
    const open = req.query.open === "1";
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    try {
      const [rows, counts] = await Promise.all([
        query(
          `SELECT f.message_id, f.rating, f.comment, f.created_at, f.updated_at, f.reviewed_at,
                  q.text AS question, m.answer, m.created_at AS answered_at,
                  a.asked, a.searched, a.found_grs, a.status, a.models, a.prompts, a.cost_usd::float AS cost_usd, a.latency_ms, a.rewritten, a.dropped,
                  (SELECT min(e.id) FROM kb_eval_questions e WHERE e.from_message = f.message_id) AS test_id
           FROM chat_feedback f
           JOIN chat_messages m ON m.id = f.message_id
           LEFT JOIN chat_audit a ON a.answer_id = f.message_id
           LEFT JOIN chat_messages q ON q.id = a.question_id
           WHERE ($1::text IS NULL OR f.rating = $1) AND (NOT $2 OR f.reviewed_at IS NULL)
           ORDER BY f.updated_at DESC LIMIT $3`, [rating, open, limit]),
        query(`SELECT rating, count(*) AS n, count(*) FILTER (WHERE reviewed_at IS NULL) AS open FROM chat_feedback GROUP BY rating`),
      ]);
      res.setHeader("Cache-Control", "no-store");
      res.json({ feedback: rows, counts });
    } catch (err) {
      console.error("admin feedback error:", err);
      res.status(500).json({ error: "Feedback could not be loaded." });
    }
  });

  app.post("/api/admin/chat/feedback/:id/reviewed", verifyAdminSession, async (req, res) => {
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Not found" });
    const reviewed = req.body?.reviewed !== false;
    const rows = await query(`UPDATE chat_feedback SET reviewed_at = ${reviewed ? "now()" : "NULL"} WHERE message_id = $1 RETURNING reviewed_at`, [req.params.id])
      .catch((err) => { console.error("admin reviewed error:", err); return null; });
    if (!rows) return res.status(500).json({ error: "Could not save that." });
    if (!rows.length) return res.status(404).json({ error: "That feedback was not found." });
    res.json({ reviewed_at: rows[0].reviewed_at });
  });

  // Adds the question to the test set (kb_eval_questions; knowledge/evals/run.py --with-added).
  app.post("/api/admin/chat/feedback/:id/test-set", verifyAdminSession, async (req, res) => {
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Not found" });
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    const lang = req.body?.lang === "mr" ? "mr" : req.body?.lang === "en" ? "en" : null;
    const gr = req.body?.gr ? String(req.body.gr).trim() : null;
    const facts = Array.isArray(req.body?.facts) ? req.body.facts.map((f) => String(f).trim()).filter(Boolean).slice(0, 10) : [];
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) || null : null;
    if (question.length < 2 || question.length > 1000) return res.status(400).json({ error: "The question must be 2 to 1000 characters." });
    if (!lang) return res.status(400).json({ error: "Choose the question's language." });
    if (gr && !/^\d{18}$/.test(gr)) return res.status(400).json({ error: "The GR number has 18 digits. Leave it empty if no GR answers the question." });
    try {
      const [found] = await query("SELECT message_id FROM chat_feedback WHERE message_id = $1", [req.params.id]);
      if (!found) return res.status(404).json({ error: "That feedback was not found." });
      const [row] = await query(
        "INSERT INTO kb_eval_questions (question, lang, gr, facts, note, from_message) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [question, lang, gr, facts, note, req.params.id]);
      await query("UPDATE chat_feedback SET reviewed_at = coalesce(reviewed_at, now()) WHERE message_id = $1", [req.params.id]);
      res.json({ test_id: row.id });
    } catch (err) {
      console.error("admin test-set error:", err);
      res.status(500).json({ error: "The question could not be added." });
    }
  });

  app.get("/api/admin/chat/test-set", verifyAdminSession, async (req, res) => {
    try {
      res.json({ questions: await query("SELECT id, question, lang, gr, facts, note, from_message, created_at FROM kb_eval_questions ORDER BY id DESC") });
    } catch (err) {
      console.error("admin test-set list error:", err);
      res.status(500).json({ error: "The test set could not be loaded." });
    }
  });

  // Asks a question, in a new conversation or as a follow-up. The answer is streamed as
  // lines of JSON: start, step (search, write, check, rewrite), then answer or error.
  // The answer is saved even if the person leaves before it is written.
  app.post("/api/chat/ask", requireUser, async (req, res) => {
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    if (question.length < 2) return res.status(400).json({ error: "Type a question first.", code: "empty" });
    if (question.length > QUESTION_MAX) return res.status(400).json({ error: `Questions can be up to ${QUESTION_MAX} characters.`, code: "too_long" });
    const scope = req.body?.scope || null; // null: every source
    if (scope !== null && (typeof scope !== "string" || !SCOPE.test(scope))) return res.status(400).json({ error: "Choose where to search again.", code: "scope" });
    const phone = req.userPhone;
    if (busy.has(phone)) return res.status(409).json({ error: "Your last question is still being answered. Please wait for it.", code: "busy" });
    busy.add(phone); // before the first await, or parallel questions all pass the check above
    let allowed;
    try {
      allowed = await access(phone);
    } catch (err) {
      busy.delete(phone);
      console.error("chat access error:", err);
      return res.status(500).json({ error: "The chat could not be checked. Please try again." });
    }
    if (!allowed.ok) {
      busy.delete(phone);
      return res.status(allowed.code === "chat_off" ? 503 : 429).json({
        error: allowed.error, code: allowed.code, used: allowed.used, limit: allowed.limit, left: allowed.left, resets_at: allowed.resets_at,
      });
    }
    try {
      await answerQuestion(req, res, phone, question, allowed, scope);
    } finally {
      busy.delete(phone);
    }
  });

  async function answerQuestion(req, res, phone, question, allowed, scope) {
    let conversation;
    let history = [];
    let created = false;
    let asked;
    let audit;
    let profile = null;
    try {
      if (req.body?.everyone !== true) { // "Search all departments": this once, as anyone
        const [user] = await query("SELECT work_unit, personal_answers, preferred_districts FROM users WHERE phone = $1", [phone]);
        profile = askProfile(user);
      }
      if (req.body?.conversation_id) {
        conversation = await ownConversation(req.body.conversation_id, phone);
        if (!conversation) return res.status(404).json({ error: "That conversation was not found. It may have been deleted." });
        const earlier = await query(
          `SELECT role, text FROM (SELECT role, text, created_at FROM chat_messages WHERE conversation_id = $1
             ORDER BY created_at DESC, role LIMIT $2) m ORDER BY created_at, role DESC`, [conversation.id, HISTORY_TURNS * 2]);
        for (const m of earlier) {
          if (m.role === "user") history.push({ question: m.text, answer: "" });
          else if (history.length) history[history.length - 1].answer = m.text;
        }
      } else {
        [conversation] = await query(
          "INSERT INTO chat_conversations (phone, title, scope) VALUES ($1, $2, $3) RETURNING id, title, scope, created_at, updated_at", [phone, titleOf(question), scope]);
        created = true;
      }
      [asked] = await query(
        "INSERT INTO chat_messages (conversation_id, role, text) VALUES ($1, 'user', $2) RETURNING id, role, text, created_at",
        [conversation.id, question]);
      await query("UPDATE chat_conversations SET updated_at = now(), scope = $2 WHERE id = $1", [conversation.id, scope]);
      conversation.scope = scope;
      // Written before any money is spent and filled in afterwards, so nothing that happens
      // meanwhile (the conversation deleted, a restart) leaves an answer uncounted.
      [audit] = await query(
        `INSERT INTO chat_audit (phone, conversation_id, question_id, status, error) VALUES ($1, $2, $3, 'error', 'not finished') RETURNING id`,
        [phone, conversation.id, asked.id]);
    } catch (err) {
      console.error("chat ask error:", err);
      if (created && conversation) await query("DELETE FROM chat_conversations WHERE id = $1", [conversation.id]).catch(() => {});
      else if (asked) await query("DELETE FROM chat_messages WHERE id = $1", [asked.id]).catch(() => {});
      return res.status(500).json({ error: "Your question could not be saved. Please try again." });
    }

    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("X-Accel-Buffering", "no"); // nginx passes each line on at once
    let open = true;
    res.on("close", () => { open = false; });
    const send = (event) => {
      if (!open) return;
      res.write(`${JSON.stringify(event)}\n`);
      res.flush?.(); // compression would hold the lines back otherwise
    };
    send({ type: "start", conversation, question: toMessage(asked), left: allowed.left - 1, limit: allowed.limit });

    const started = Date.now();
    let result = null;
    let usage = null;
    let failure = null;
    try {
      const upstream = await fetch(`${knowledgeUrl}/chat`, {
        method: "POST",
        headers: { "X-Knowledge-Key": knowledgeKey, "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, scope, profile, ref: `chat:${asked.id}` }),
        signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      });
      if (!upstream.ok || !upstream.body) throw new Error(`knowledge service answered ${upstream.status}`);
      await readLines(upstream.body, (event) => {
        if (event.type === "step") send({ type: "step", step: event.step });
        else if (event.type === "answer") result = event.answer;
        else if (event.type === "error") { failure = event.error || "failed"; usage = event.usage || null; }
      });
      if (!result && !failure) failure = "the answer stream ended early";
      if (result && !STATUSES.has(result.status)) failure = `unknown status ${result.status}`;
    } catch (err) {
      failure = err.name === "TimeoutError" ? "timed out" : err.message || String(err);
    }

    try {
      if (failure || !result) {
        console.error("chat answer failed:", failure);
        // Without its own report (a timeout, a crash), what the answer had cost so far is in ai_usage.
        if (!usage) {
          const [spent] = await query(
            `SELECT sum(cost_usd)::float AS cost_usd, sum(input_tokens)::int AS input_tokens, sum(output_tokens)::int AS output_tokens
             FROM ai_usage WHERE ref = $1`, [`chat:${asked.id}`]);
          usage = spent;
        }
        await query(
          `UPDATE chat_audit SET error = $2, models = $3, prompts = $4, input_tokens = $5, output_tokens = $6, cost_usd = $7, latency_ms = $8 WHERE id = $1`,
          [audit.id, String(failure).slice(0, 500), usage?.models || {}, usage?.prompts || [],
            usage?.input_tokens ?? null, usage?.output_tokens ?? null, usage?.cost_usd ?? null, Date.now() - started]);
        // The question goes too, so the conversation shows no question without an answer.
        await query("DELETE FROM chat_messages WHERE id = $1", [asked.id]);
        if (created) await query("DELETE FROM chat_conversations WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE conversation_id = $1)", [conversation.id]);
        send({ type: "error", error: FAILED, code: "failed", conversation_deleted: created });
        return res.end();
      }
      usage = result.usage || {};
      const answer = storedAnswer(result);
      // Counted first. The person's words are kept only while the conversation is there.
      await query(
        `UPDATE chat_audit SET status = $2, error = NULL,
                asked = CASE WHEN conversation_id IS NULL THEN NULL ELSE $3 END,
                searched = CASE WHEN conversation_id IS NULL THEN NULL ELSE $4::jsonb END,
                found_grs = $5, passage_ids = $6::uuid[], cited_grs = $7, rewritten = $8, dropped = $9, models = $10, prompts = $11,
                input_tokens = $12, output_tokens = $13, cost_usd = $14, latency_ms = $15
         WHERE id = $1`,
        [audit.id, result.status, result.asked || question,
          result.searched ? { ...result.searched, scope: result.scope || null, personal: result.personal?.unit || null } : null,
          result.found_grs || [], answer.sources.map((s) => s.passage_id).filter((id) => UUID.test(String(id))),
          [...new Set(answer.sources.map((s) => s.gr_number))], Boolean(result.rewritten), (result.dropped || []).length,
          usage.models || {}, usage.prompts || [], usage.input_tokens ?? null, usage.output_tokens ?? null,
          usage.cost_usd ?? null, Date.now() - started]);
      const [reply] = await query( // no row if the conversation was deleted while the answer was written
        `INSERT INTO chat_messages (conversation_id, role, text, answer)
         SELECT id, 'assistant', $2, $3 FROM chat_conversations WHERE id = $1 RETURNING id, role, text, answer, created_at`,
        [conversation.id, String(result.text || ""), answer]);
      if (!reply) {
        send({ type: "error", error: "This conversation was deleted.", code: "deleted", conversation_deleted: true });
        return res.end();
      }
      await query("UPDATE chat_audit SET answer_id = $2 WHERE id = $1", [audit.id, reply.id]);
      await query("UPDATE chat_conversations SET updated_at = now() WHERE id = $1", [conversation.id]);
      send({ type: "answer", message: toMessage(reply) });
    } catch (err) {
      console.error("chat save error:", err);
      send({ type: "error", error: "The answer could not be saved. Please ask again.", code: "failed" });
    }
    res.end();
  }
}
