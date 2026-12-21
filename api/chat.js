// The cited chat (C.13): conversations, questions and answers, and the audit log.
// Answers come from the knowledge service's POST /chat (knowledge/server.py), which
// streams its steps as lines of JSON; they are passed on to the browser the same way.
// Tables: db/migrations/007_chat.sql.

const HISTORY_TURNS = 3; // earlier questions and answers sent with a follow-up
const QUESTION_MAX = 1000;
const ANSWER_TIMEOUT_MS = 240_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUSES = new Set(["answered", "partial", "no_evidence"]);
const FAILED = "The answer could not be written just now. Please ask again in a minute.";

/** What a stored answer keeps: its claims and a copy of each cited passage. */
export function storedAnswer(out) {
  return {
    status: out.status,
    lang: out.lang,
    note: out.note || null,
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
    ...(row.role === "assistant" ? { answer: row.answer } : {}),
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

export function registerChat(app, { query, requireUser, knowledgeUrl, knowledgeKey }) {
  const knowledgeReady = () => Boolean(knowledgeUrl && knowledgeKey);

  async function ownConversation(id, phone) {
    if (!UUID.test(String(id || ""))) return null;
    const [row] = await query("SELECT id, title, created_at, updated_at FROM chat_conversations WHERE id = $1 AND phone = $2", [id, phone]);
    return row || null;
  }

  app.get("/api/chat/conversations", requireUser, async (req, res) => {
    try {
      const rows = await query(
        `SELECT id, title, created_at, updated_at FROM chat_conversations WHERE phone = $1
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
        `SELECT m.id, m.role, m.text, m.answer, m.created_at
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

  // Asks a question, in a new conversation or as a follow-up. The answer is streamed as
  // lines of JSON: start, step (search, write, check, rewrite), then answer or error.
  // The answer is saved even if the person leaves before it is written.
  app.post("/api/chat/ask", requireUser, async (req, res) => {
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    if (question.length < 2) return res.status(400).json({ error: "Type a question first.", code: "empty" });
    if (question.length > QUESTION_MAX) return res.status(400).json({ error: `Questions can be up to ${QUESTION_MAX} characters.`, code: "too_long" });
    if (!knowledgeReady()) return res.status(503).json({ error: "The chat is not available right now.", code: "chat_off" });

    const phone = req.userPhone;
    let conversation;
    let history = [];
    let created = false;
    let asked;
    try {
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
          "INSERT INTO chat_conversations (phone, title) VALUES ($1, $2) RETURNING id, title, created_at, updated_at", [phone, titleOf(question)]);
        created = true;
      }
      [asked] = await query(
        "INSERT INTO chat_messages (conversation_id, role, text) VALUES ($1, 'user', $2) RETURNING id, role, text, created_at",
        [conversation.id, question]);
      await query("UPDATE chat_conversations SET updated_at = now() WHERE id = $1", [conversation.id]);
    } catch (err) {
      console.error("chat ask error:", err);
      if (created && conversation) await query("DELETE FROM chat_conversations WHERE id = $1", [conversation.id]).catch(() => {});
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
    send({ type: "start", conversation, question: toMessage(asked) });

    const started = Date.now();
    let result = null;
    let usage = null;
    let failure = null;
    try {
      const upstream = await fetch(`${knowledgeUrl}/chat`, {
        method: "POST",
        headers: { "X-Knowledge-Key": knowledgeKey, "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, ref: `chat:${asked.id}` }),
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
        // The question goes too, so the conversation shows no question without an answer.
        await query("DELETE FROM chat_messages WHERE id = $1", [asked.id]);
        if (created) await query("DELETE FROM chat_conversations WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE conversation_id = $1)", [conversation.id]);
        await query(
          `INSERT INTO chat_audit (phone, conversation_id, status, error, models, prompts, input_tokens, output_tokens, cost_usd, latency_ms)
           VALUES ($1, $2, 'error', $3, $4, $5, $6, $7, $8, $9)`,
          [phone, created ? null : conversation.id, String(failure).slice(0, 500), usage?.models || {}, usage?.prompts || [],
            usage?.input_tokens ?? null, usage?.output_tokens ?? null, usage?.cost_usd ?? null, Date.now() - started]);
        send({ type: "error", error: FAILED, code: "failed", conversation_deleted: created });
        return res.end();
      }
      usage = result.usage || {};
      const answer = storedAnswer(result);
      const [reply] = await query(
        "INSERT INTO chat_messages (conversation_id, role, text, answer) VALUES ($1, 'assistant', $2, $3) RETURNING id, role, text, answer, created_at",
        [conversation.id, String(result.text || ""), answer]);
      await query("UPDATE chat_conversations SET updated_at = now() WHERE id = $1", [conversation.id]);
      await query(
        `INSERT INTO chat_audit (phone, conversation_id, question_id, answer_id, status, asked, searched, found_grs, passage_ids,
                                 cited_grs, rewritten, dropped, models, prompts, input_tokens, output_tokens, cost_usd, latency_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [phone, conversation.id, asked.id, reply.id, result.status, result.asked || question, result.searched || null,
          result.found_grs || [], answer.sources.map((s) => s.passage_id).filter((id) => UUID.test(String(id))),
          [...new Set(answer.sources.map((s) => s.gr_number))], Boolean(result.rewritten), (result.dropped || []).length,
          usage.models || {}, usage.prompts || [], usage.input_tokens ?? null, usage.output_tokens ?? null,
          usage.cost_usd ?? null, Date.now() - started]);
      send({ type: "answer", message: toMessage(reply) });
    } catch (err) {
      console.error("chat save error:", err);
      send({ type: "error", error: "The answer could not be saved. Please ask again.", code: "failed" });
    }
    res.end();
  });
}
