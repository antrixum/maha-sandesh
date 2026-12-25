import express from "express";
import cors from "cors";
import compression from "compression";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load api/.env, then a repo-root .env for local development (existing vars win).
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, "..", ".env") });

// After dotenv: db.js reads DATABASE_URL when it is first imported.
const { dbReady, migrate, query, transaction } = await import("./db.js");
import { AttemptLimiter, hashPassword, passwordProblem, verifyPassword } from "./auth.js";
import { registerChat } from "./chat.js";

const app = express();
const PORT = process.env.PORT || 3000;
// One proxy (nginx) in front: req.ip is the visitor's address, for rate limits.
app.set("trust proxy", 1);

app.use(cors());
app.use(compression());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Security headers
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// Is the process up? Docker's own check: it leaves the database out, because restarting
// the API does not mend Postgres. /api/health is the one that checks the database.
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "gr-portal",
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Phone number helpers
function extractPhoneDigits(phone) {
  if (!phone) return "";
  return String(phone).replace(/\D/g, "");
}

function getPhoneVariants(rawPhone) {
  const digits = extractPhoneDigits(rawPhone);
  if (!digits) return [];
  const last10 = digits.slice(-10);
  const with91 = `91${last10}`;
  return Array.from(new Set([digits, last10, with91]));
}

// Columns the API may write (db/migrations/001_core.sql). Anything else in a
// payload is ignored, so a column name never comes from a request.
const USER_COLUMNS = new Set([
  "phone", "first_name", "last_name", "full_name", "role_preset",
  "preferred_departments", "preferred_intents", "preferred_audiences", "preferred_regions",
  "preferred_divisions", "preferred_districts", "preferred_beneficiaries", "department_intents",
  "exclude_amendments", "is_active", "pro_sub", "messaging_consent", "messaging_consent_at", "interests",
  "phone_verified_at",
]);

// Inserts or updates the user with this phone; only the given columns change.
async function upsertUserRecord(payload) {
  const cols = Object.keys(payload).filter((k) => USER_COLUMNS.has(k) && payload[k] !== undefined);
  if (!cols.includes("phone")) throw new Error("upsertUserRecord needs a phone.");
  const values = cols.map((k) => (k === "department_intents" ? JSON.stringify(payload[k] || {}) : payload[k]));
  const updates = cols.filter((c) => c !== "phone").map((c) => `${c} = EXCLUDED.${c}`);
  const [row] = await query(
    `INSERT INTO users (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
     ON CONFLICT (phone) DO ${updates.length ? `UPDATE SET ${updates.join(", ")}` : "NOTHING"}
     RETURNING *`,
    values,
  );
  return row || findUserByPhone(payload.phone);
}

// -----------------------------------------------------------------------------
// API Endpoints
// -----------------------------------------------------------------------------

// For monitors and the deploy check: 503 unless the database answers within 2 seconds.
app.get("/api/health", async (req, res) => {
  let timer;
  const connected = dbReady && await Promise.race([
    query("SELECT 1").then(() => true, () => false),
    new Promise((r) => { timer = setTimeout(r, 2000, false); }),
  ]);
  clearTimeout(timer);
  res.status(connected ? 200 : 503).json({
    status: connected ? "ok" : "error",
    service: "gr-portal-web-service",
    databaseConnected: connected,
    timestamp: new Date().toISOString(),
  });
});

// -----------------------------------------------------------------------------
// Citizen sign-in: a 6-digit code sent on WhatsApp (by the worker), then a
// signed session token. Codes and lockouts live in memory: the API runs as one
// container, and a restart only means asking for a new code.
// -----------------------------------------------------------------------------

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_MS = 60 * 1000;
const CODE_MAX_PER_HOUR = 5;
const CODE_MAX_TRIES = 3;
const CODE_LOCK_MS = 15 * 60 * 1000;
const USER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// phone (91XXXXXXXXXX) -> { hash, expiresAt, tries, sentAt[] }
const PENDING_CODES = new Map();
// phone -> locked-until (ms)
const SIGNIN_LOCKS = new Map();

// Signs user session tokens. Set USER_SESSION_SECRET; without it one is derived
// from DATABASE_URL (so sessions end if the database password changes), or made
// up at start-up (so sessions end on every restart).
const USER_SESSION_SECRET = (process.env.USER_SESSION_SECRET || "").trim() ||
  createHash("sha256").update(`mahasandesh-user-session:${process.env.DATABASE_URL || randomBytes(32).toString("hex")}`).digest("hex");
if (!process.env.USER_SESSION_SECRET) console.warn("USER_SESSION_SECRET is not set: sessions are signed with a derived key.");

function hashCode(phone, code) {
  return createHmac("sha256", USER_SESSION_SECRET).update(`${phone}:${code}`).digest("hex");
}

// `issuedAt` (ms) is checked against users.sessions_valid_from, so a password
// reset or a confirmed owner taking a number back ends older sessions.
function issueUserToken(phone, issuedAt = Date.now()) {
  const body = Buffer.from(JSON.stringify({ p: phone, iat: issuedAt, exp: issuedAt + USER_SESSION_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", USER_SESSION_SECRET).update(body).digest("base64url");
  return `usr.${body}.${sig}`;
}

function readUserToken(token) {
  const m = /^usr\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ""));
  if (!m) return null;
  const expected = createHmac("sha256", USER_SESSION_SECRET).update(m[1]).digest("base64url");
  if (!safeEqual(expected, m[2])) return null;
  try {
    const data = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    if (!data || typeof data.p !== "string" || !(data.exp > Date.now())) return null;
    return { phone: data.p, issuedAt: Number(data.iat) || 0 };
  } catch {
    return null;
  }
}

// The signed-in phone (91XXXXXXXXXX) from the request's token, or null. A token
// issued before the profile's sessions_valid_from no longer counts, nor one whose
// profile is gone: only admins add people, so removing someone ends their access.
async function sessionPhone(req) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const session = readUserToken(token);
  if (!session) return null;
  if (dbReady) {
    const [row] = await query("SELECT sessions_valid_from FROM users WHERE phone = $1", [session.phone]);
    if (!row) return null;
    if (row.sessions_valid_from && session.issuedAt < new Date(row.sessions_valid_from).getTime()) return null;
  }
  return session.phone;
}

// Puts the signed-in phone (91XXXXXXXXXX) on req.userPhone.
async function requireUser(req, res, next) {
  try {
    const phone = await sessionPhone(req);
    if (!phone) {
      return res.status(401).json({ error: "Please sign in again.", code: "signin_required" });
    }
    req.userPhone = phone;
    next();
  } catch (err) {
    console.error("session check error:", err);
    res.status(503).json({ error: "Could not check your sign-in. Please try again." });
  }
}

// Ends every session of this phone issued before now and returns a fresh token.
async function restartSessions(phone) {
  const now = Date.now();
  await query("UPDATE users SET sessions_valid_from = $1 WHERE phone = $2", [new Date(now), phone]);
  return issueUserToken(phone, now);
}

// Deletes a profile, for the person or an admin. Conversations and feedback go with the row;
// the chat's audit rows stay for limits and spend, without the person's words. Returns
// whether there was one.
async function deleteUser(last10) {
  const phones = getPhoneVariants(last10);
  return transaction(async (run) => {
    await run("UPDATE chat_audit SET asked = NULL, searched = NULL WHERE phone = ANY($1)", [phones]);
    return (await run("DELETE FROM users WHERE phone = ANY($1) RETURNING phone", [phones])).length > 0;
  });
}

function maskPhone(phone10) {
  return `${phone10.slice(0, 2)}XXX XX${phone10.slice(-3)}`;
}

async function findUserByPhone(last10) {
  if (!dbReady) return null;
  const [user] = await query("SELECT * FROM users WHERE phone = ANY($1) LIMIT 1", [getPhoneVariants(last10)]);
  return user || null;
}

// Profile as the portal sees it: pro_sub and department_intents may live in `interests`.
function toPublicUser(user) {
  if (!user) return null;
  let meta = {};
  if (user.interests) {
    try {
      meta = typeof user.interests === "string" ? JSON.parse(user.interests) : user.interests;
    } catch {}
  }
  const proSub = user.pro_sub !== undefined && user.pro_sub !== null ? user.pro_sub : (meta.pro_sub ?? null);
  return {
    phone: user.phone,
    first_name: user.first_name || meta.first_name || "",
    last_name: user.last_name || meta.last_name || "",
    full_name: user.full_name || "",
    role_preset: user.role_preset || "CITIZEN_PUBLIC",
    selected_presets: Array.isArray(meta.selected_presets) ? meta.selected_presets : null,
    preferred_departments: user.preferred_departments || [],
    preferred_intents: user.preferred_intents || [],
    preferred_audiences: user.preferred_audiences || [],
    preferred_beneficiaries: user.preferred_beneficiaries || [],
    preferred_districts: user.preferred_districts || [],
    preferred_divisions: user.preferred_divisions || [],
    department_intents: user.department_intents || meta.department_intents || {},
    exclude_amendments: user.exclude_amendments ?? true,
    is_active: user.is_active ?? true,
    pro_sub: proSub,
    messaging_consent_at: user.messaging_consent_at || null,
    has_password: Boolean(user.password_hash),
    // Confirmed by a WhatsApp code. Only confirmed numbers get alerts.
    phone_verified: Boolean(user.phone_verified_at),
    // Where they say they work, only for ordering Ask's results (M.10b)
    work_unit: user.work_unit || null,
    personal_answers: user.personal_answers ?? true,
    updated_at: user.updated_at || null,
  };
}

async function sendCodeViaWorker(phone, code) {
  if (!WORKER_URL || !WORKER_API_KEY) return { ok: false, reason: "not_configured" };
  try {
    const upstream = await fetch(`${WORKER_URL}/internal/send-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Worker-Key": WORKER_API_KEY },
      body: JSON.stringify({ phone, code }),
      signal: AbortSignal.timeout(45000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (upstream.ok && data.sent) return { ok: true };
    return { ok: false, reason: data.error || `status_${upstream.status}` };
  } catch (err) {
    return { ok: false, reason: err.name === "TimeoutError" ? "timeout" : "unreachable" };
  }
}

function lockedUntil(phone) {
  const until = SIGNIN_LOCKS.get(phone);
  if (!until) return 0;
  if (until <= Date.now()) {
    SIGNIN_LOCKS.delete(phone);
    return 0;
  }
  return until;
}

// Code requests per address: 30 an hour, across numbers (an office can share one address).
const CODE_REQUESTS_BY_IP = new AttemptLimiter({ max: 30, windowMs: 60 * 60 * 1000, lockMs: 60 * 60 * 1000 });

// Ask for a sign-in code. There is no sign-up: admins add people (POST /api/admin/users).
app.post("/api/auth/request-code", async (req, res) => {
  try {
    const { phone } = req.body || {};
    const last10 = extractPhoneDigits(phone).slice(-10);
    if (last10.length !== 10) {
      return res.status(400).json({ error: "Enter your 10-digit WhatsApp mobile number." });
    }
    const standardPhone = `91${last10}`;

    const until = lockedUntil(standardPhone);
    if (until) {
      return res.status(429).json({ error: "Sign-in is paused for this number.", code: "locked", locked_until: new Date(until).toISOString() });
    }

    if (!dbReady) {
      return res.status(503).json({ error: "The database is not connected. Please try again later." });
    }

    if (CODE_REQUESTS_BY_IP.lockedUntil(req.ip)) {
      return res.status(429).json({ error: "Too many codes were asked for from this connection. Try again in an hour.", code: "too_many" });
    }
    CODE_REQUESTS_BY_IP.fail(req.ip);

    if (!(await findUserByPhone(last10))) {
      return res.status(404).json({ error: "This number is not registered. Ask your administrator to add it.", code: "not_found" });
    }

    const now = Date.now();
    const prev = PENDING_CODES.get(standardPhone);
    const recent = (prev?.sentAt || []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length && now - recent[recent.length - 1] < CODE_RESEND_MS) {
      const wait = Math.ceil((CODE_RESEND_MS - (now - recent[recent.length - 1])) / 1000);
      return res.status(429).json({ error: `Wait ${wait} seconds before asking for a new code.`, code: "too_soon", resend_in: wait });
    }
    if (recent.length >= CODE_MAX_PER_HOUR) {
      return res.status(429).json({ error: "Too many codes for this number. Try again in an hour.", code: "too_many" });
    }

    const code = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, "0");
    // Recorded before sending, which can take 45 seconds: requests meanwhile must see it, or
    // each sends another message. It stays if sending fails, because the message may still arrive.
    PENDING_CODES.set(standardPhone, {
      hash: hashCode(standardPhone, code),
      expiresAt: now + CODE_TTL_MS,
      tries: 0,
      sentAt: [...recent, now],
    });
    const sent = await sendCodeViaWorker(standardPhone, code);
    if (!sent.ok) {
      console.error(`Sign-in code not sent (${sent.reason})`);
      return res.status(503).json({
        error: "We can't send WhatsApp messages right now. Please try again in a few minutes.",
        code: "sender_down",
      });
    }

    res.json({ success: true, sent_to: `+91 ${maskPhone(last10)}`, resend_in: CODE_RESEND_MS / 1000, expires_in: CODE_TTL_MS / 1000 });
  } catch (err) {
    console.error("request-code error:", err);
    res.status(500).json({ error: "Could not send a code. Please try again." });
  }
});

// Check the code. On success: marks the number confirmed (the first time, with the
// consent to messages that the sign-in page asks for), sets `new_password` if given (forgot password), and returns a session token.
app.post("/api/auth/verify-code", async (req, res) => {
  try {
    const { phone, code, new_password } = req.body || {};
    const last10 = extractPhoneDigits(phone).slice(-10);
    const standardPhone = `91${last10}`;
    const cleanCode = String(code || "").replace(/\D/g, "");
    if (last10.length !== 10 || cleanCode.length !== 6) {
      return res.status(400).json({ error: "Enter the 6-digit code from WhatsApp." });
    }
    if (new_password !== undefined) {
      const problem = passwordProblem(new_password);
      if (problem) return res.status(400).json({ error: problem, code: "weak_password" });
    }

    const until = lockedUntil(standardPhone);
    if (until) {
      return res.status(429).json({ error: "Sign-in is paused for this number.", code: "locked", locked_until: new Date(until).toISOString() });
    }

    const entry = PENDING_CODES.get(standardPhone);
    if (!entry || entry.expiresAt < Date.now() || !entry.hash) {
      return res.status(410).json({ error: "This code has expired. Ask for a new one.", code: "expired" });
    }

    if (!safeEqual(entry.hash, hashCode(standardPhone, cleanCode))) {
      entry.tries += 1;
      const left = CODE_MAX_TRIES - entry.tries;
      if (left <= 0) {
        entry.hash = null;
        const lockUntil = Date.now() + CODE_LOCK_MS;
        SIGNIN_LOCKS.set(standardPhone, lockUntil);
        return res.status(429).json({ error: "Too many wrong codes.", code: "locked", locked_until: new Date(lockUntil).toISOString() });
      }
      return res.status(401).json({
        error: `That code doesn't match. Check the latest WhatsApp message. ${left} ${left === 1 ? "try" : "tries"} left.`,
        code: "wrong_code",
        tries_left: left,
      });
    }

    entry.hash = null; // one use
    let user = await findUserByPhone(last10);

    if (!user) {
      return res.status(404).json({ error: "This number is not registered. Ask your administrator to add it.", code: "not_found" });
    }
    PENDING_CODES.delete(standardPhone);

    // The number is now confirmed. A profile that was made with a password and
    // never confirmed may have been made by someone else: unless the person is
    // signed in to it already, its password and sessions end here.
    let token = null;
    if (!user.phone_verified_at) {
      const holder = (await sessionPhone(req).catch(() => null)) === standardPhone;
      if (!holder) {
        await query("UPDATE users SET password_hash = NULL, password_set_at = NULL WHERE phone = $1", [user.phone]);
        token = await restartSessions(user.phone);
      }
      await query(`UPDATE users SET phone_verified_at = now(), messaging_consent = true,
         messaging_consent_at = coalesce(messaging_consent_at, now()) WHERE phone = $1`, [user.phone]);
    }
    if (new_password !== undefined) {
      await query("UPDATE users SET password_hash = $1, password_set_at = now() WHERE phone = $2",
        [await hashPassword(new_password), user.phone]);
      token = await restartSessions(user.phone);
      PASSWORD_TRIES.succeed(user.phone);
    }
    user = (await findUserByPhone(last10)) || user;
    res.json({
      success: true,
      token: token || issueUserToken(user.phone),
      user: toPublicUser(user),
    });
  } catch (err) {
    console.error("verify-code error:", err);
    res.status(500).json({ error: "Could not check the code. Please try again." });
  }
});

// -----------------------------------------------------------------------------
// Sign-in with mobile number and password (C.28). Five wrong passwords for a
// number lock it for 15 minutes; the answer is the same whether or not the
// number has a profile. Codes still work while a number's password is locked.
// -----------------------------------------------------------------------------

const PASSWORD_TRIES = new AttemptLimiter({ max: 5, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 });
// Per address: 30 wrong passwords an hour, across numbers.
const PASSWORD_TRIES_BY_IP = new AttemptLimiter({ max: 30, windowMs: 60 * 60 * 1000, lockMs: 60 * 60 * 1000 });

function lockedAnswer(res, until) {
  return res.status(429).json({ error: "Too many wrong passwords. Try again later, or sign in with a WhatsApp code.", code: "password_locked", locked_until: new Date(until).toISOString() });
}

app.post("/api/auth/login-password", async (req, res) => {
  try {
    const { phone, password } = req.body || {};
    const last10 = extractPhoneDigits(phone).slice(-10);
    if (last10.length !== 10 || typeof password !== "string" || !password) {
      return res.status(400).json({ error: "Enter your 10-digit mobile number and your password." });
    }
    const standardPhone = `91${last10}`;
    const until = PASSWORD_TRIES.lockedUntil(standardPhone) || PASSWORD_TRIES_BY_IP.lockedUntil(req.ip);
    if (until) return lockedAnswer(res, until);
    if (!dbReady) return res.status(503).json({ error: "The database is not connected. Please try again later." });

    // Counted before the slow check, both ways, and taken back if the password is right.
    const locks = [PASSWORD_TRIES.fail(standardPhone), PASSWORD_TRIES_BY_IP.fail(req.ip)];
    let user, right;
    try {
      user = await findUserByPhone(last10);
      right = await verifyPassword(password.slice(0, 1024), user?.password_hash);
    } catch (err) { // our failure, not a wrong password
      PASSWORD_TRIES.refund(standardPhone);
      PASSWORD_TRIES_BY_IP.refund(req.ip);
      throw err;
    }
    if (!right) {
      const lock = Math.max(...locks);
      if (lock) return lockedAnswer(res, lock);
      return res.status(401).json({ error: "The number or password is wrong.", code: "wrong_password" });
    }
    PASSWORD_TRIES.succeed(standardPhone);
    PASSWORD_TRIES_BY_IP.refund(req.ip);
    res.json({ success: true, token: issueUserToken(user.phone), user: toPublicUser(user) });
  } catch (err) {
    console.error("login-password error:", err);
    res.status(500).json({ error: "Could not sign you in. Please try again." });
  }
});

// Set or change the signed-in person's password. Changing one needs the current
// password; setting the first one needs a number confirmed by a code. Other
// sessions end; this one gets a new token.
app.post("/api/me/password", requireUser, async (req, res) => {
  try {
    const { password, current_password } = req.body || {};
    const problem = passwordProblem(password);
    if (problem) return res.status(400).json({ error: problem, code: "weak_password" });
    const user = await findUserByPhone(req.userPhone.slice(-10));
    if (!user) return res.status(404).json({ error: "Profile not found.", code: "not_found" });
    if (user.password_hash) {
      const until = PASSWORD_TRIES.lockedUntil(user.phone);
      if (until) return lockedAnswer(res, until);
      const lock = PASSWORD_TRIES.fail(user.phone); // cleared below if it is right
      if (!(await verifyPassword(String(current_password || "").slice(0, 1024), user.password_hash))) {
        if (lock) return lockedAnswer(res, lock);
        // 400, not 401: the session is fine, and the portal signs people out on a 401.
        return res.status(400).json({ error: "Your current password is wrong.", code: "wrong_password" });
      }
    } else if (!user.phone_verified_at) {
      return res.status(403).json({ error: "Confirm your number with a WhatsApp code first.", code: "unverified" });
    }
    await query("UPDATE users SET password_hash = $1, password_set_at = now() WHERE phone = $2",
      [await hashPassword(password), user.phone]);
    PASSWORD_TRIES.succeed(user.phone);
    const token = await restartSessions(user.phone);
    res.json({ success: true, token, user: toPublicUser(await findUserByPhone(user.phone.slice(-10))) });
  } catch (err) {
    console.error("password change error:", err);
    res.status(500).json({ error: "Could not save your password. Please try again." });
  }
});

// The signed-in person's profile
app.get("/api/me", requireUser, async (req, res) => {
  try {
    const user = await findUserByPhone(req.userPhone.slice(-10));
    if (!user) return res.status(404).json({ error: "Profile not found.", code: "not_found" });
    res.json({ success: true, user: toPublicUser(user) });
  } catch (err) {
    console.error("me error:", err);
    res.status(500).json({ error: "Could not load your profile." });
  }
});

// Where the person works, if they want Ask to put their department first (M.10b): a State department
// ("state/27"), a city department ("pmc/water"), "public/citizen", or null for no answer.
app.post("/api/me/work", requireUser, async (req, res) => {
  const { work_unit: unit, personal_answers: on } = req.body || {};
  if (unit !== undefined && unit !== null && !(typeof unit === "string" && /^(state\/\d{1,2}|public\/citizen|(?!state\/|public\/)[a-z0-9-]{1,30}\/[a-z0-9-]{1,50})$/.test(unit))) {
    return res.status(400).json({ error: "Choose a department from the list." });
  }
  if (on !== undefined && typeof on !== "boolean") return res.status(400).json({ error: "personal_answers must be true or false." });
  if (unit === undefined && on === undefined) return res.status(400).json({ error: "Nothing to change." });
  try {
    const [user] = await query(
      `UPDATE users SET work_unit = CASE WHEN $2 THEN $3 ELSE work_unit END, personal_answers = coalesce($4, personal_answers)
       WHERE phone = $1 RETURNING *`, [req.userPhone, unit !== undefined, unit ?? null, on ?? null]);
    if (!user) return res.status(404).json({ error: "Profile not found.", code: "not_found" });
    res.json({ success: true, user: toPublicUser(user) });
  } catch (err) {
    console.error("work error:", err);
    res.status(500).json({ error: "Could not save that." });
  }
});

// Latest GRs for the portal (read-only public data from gr.maharashtra.gov.in).
// ref_id starts with the publication timestamp, so it sorts newest first.
app.get("/api/grs", async (req, res) => {
  try {
    if (!dbReady) return res.status(503).json({ error: "Database not connected." });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const depts = String(req.query.departments || "")
      .split(",").map((d) => parseInt(d, 10)).filter((d) => Number.isInteger(d));
    // q: a GR number (18 digits, spaces and "GR" allowed) finds that GR; other words search the titles.
    const q = String(req.query.q || "").trim().slice(0, 100);
    const number = /^(gr\s*)?[\d\s]{18,}$/i.test(q) ? q.replace(/\D/g, "") : "";
    const words = !number && q.length >= 2 ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const data = await query(
      `SELECT ref_id, title, title_mr, gr_date, pdf_link, department_name FROM grs
       WHERE (cardinality($1::int[]) = 0 OR department_name = ANY($1))
         AND ($3 = '' OR ref_id = $3)
         AND ($4::text IS NULL OR title ILIKE $4 OR title_mr ILIKE $4)
       ORDER BY ref_id DESC LIMIT $2`,
      [depts, limit, number, words],
    );
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      success: true,
      grs: (data || []).map((g) => ({
        code: g.ref_id,
        title: g.title,
        title_mr: g.title_mr,
        date: g.gr_date,
        pdf: g.pdf_link,
        department: g.department_name,
      })),
    });
  } catch (err) {
    console.error("GR list error:", err);
    res.status(500).json({ error: "Could not load the latest GRs." });
  }
});

// Public figures for the landing page, worked out at most every 5 minutes. GR numbers start
// with their date (YYYYMMDD...), so "this week" is a prefix comparison.
let statsCache = { at: 0, data: null };
app.get("/api/stats", async (req, res) => {
  try {
    if (!dbReady) return res.status(503).json({ error: "Database not connected." });
    if (!statsCache.data || Date.now() - statsCache.at > 5 * 60_000) {
      const since = new Date(Date.now() + 5.5 * 3600_000 - 7 * 86400_000).toISOString().slice(0, 10).replace(/-/g, ""); // IST
      const [grs] = await query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE ref_id >= $1)::int AS week,
                count(DISTINCT department_name)::int AS departments FROM grs`, [since]);
      const [kb] = await query(
        `SELECT count(*)::int AS indexed FROM kb_documents WHERE index_status = 'indexed' AND removed_at IS NULL`).catch(() => [{ indexed: 0 }]);
      statsCache = { at: Date.now(), data: { grs: grs.total, grs_this_week: grs.week, departments: grs.departments, documents_cited: kb.indexed } };
    }
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(statsCache.data);
  } catch (err) {
    console.error("Stats error:", err);
    res.status(500).json({ error: "Could not load the figures." });
  }
});

// The signed-in person's alert choices: departments, topics, districts, pause. The persona, and the
// audiences and beneficiaries that come with it, are set by admins only: sent here, they are ignored.
app.post("/api/preferences", requireUser, async (req, res) => {
  try {
    const payload = req.body || {};
    const rawDigits = req.userPhone;
    const last10 = rawDigits.slice(-10);

    if (!last10 || last10.length !== 10) {
      return res.status(400).json({ error: "Valid 10-digit phone number is required." });
    }

    const standardPhone = `91${last10}`;

    if (!dbReady) return res.status(503).json({ error: "The database is not connected. Please try again later." });
    const existingUser = await findUserByPhone(last10);
    if (!existingUser) return res.status(404).json({ error: "Profile not found.", code: "not_found" });

    let mergedInterests = {};
    if (existingUser && existingUser.interests) {
      try {
        mergedInterests = typeof existingUser.interests === "string" ? JSON.parse(existingUser.interests) : existingUser.interests;
      } catch {}
    }
    const incomingDeptIntents = payload.department_intents || 
      (typeof payload.interests === "object" && payload.interests?.department_intents) ||
      mergedInterests.department_intents || {};

    mergedInterests.department_intents = incomingDeptIntents;

    const dbPayload = {
      phone: standardPhone,
      preferred_departments: Array.isArray(payload.preferred_departments) ? payload.preferred_departments : (existingUser?.preferred_departments || []),
      preferred_intents: Array.isArray(payload.preferred_intents) ? payload.preferred_intents : (existingUser?.preferred_intents || []),
      preferred_districts: Array.isArray(payload.preferred_districts) ? payload.preferred_districts : (existingUser?.preferred_districts || []),
      preferred_divisions: Array.isArray(payload.preferred_divisions) ? payload.preferred_divisions : (existingUser?.preferred_divisions || []),
      exclude_amendments: payload.exclude_amendments !== undefined ? payload.exclude_amendments : (existingUser?.exclude_amendments ?? true),
      is_active: payload.is_active !== undefined ? payload.is_active : (existingUser?.is_active ?? true),
      department_intents: incomingDeptIntents,
      interests: JSON.stringify(mergedInterests),
    };

    if (payload.first_name || existingUser?.first_name) dbPayload.first_name = payload.first_name || existingUser?.first_name;
    if (payload.last_name || existingUser?.last_name) dbPayload.last_name = payload.last_name || existingUser?.last_name;
    if (payload.full_name || existingUser?.full_name) dbPayload.full_name = payload.full_name || existingUser?.full_name;

    // pro_sub is not in the payload, so the stored value stays: only admins set Pro.
    const updated = await upsertUserRecord(dbPayload);

    res.json({ success: true, user: toPublicUser(updated) });
  } catch (err) {
    console.error("Preferences endpoint error:", err);
    res.status(500).json({ error: err.message || "Could not save preferences." });
  }
});

// Delete Profile
app.delete("/api/profile", requireUser, async (req, res) => {
  try {
    const rawDigits = req.userPhone;
    const last10 = rawDigits.slice(-10);

    if (!last10) {
      return res.status(400).json({ error: "Phone number required." });
    }

    if (!dbReady) return res.status(503).json({ error: "The database is not connected. Please try again later." });
    await deleteUser(last10);

    res.json({ success: true, message: "Profile deleted successfully." });
  } catch (err) {
    console.error("Delete profile error:", err);
    res.status(500).json({ error: err.message || "Could not delete profile." });
  }
});

// -----------------------------------------------------------------------------
// Admin API Endpoints
// -----------------------------------------------------------------------------

// Credentials come only from ADMIN_USER / ADMIN_PASS. There are no built-in
// defaults: if either is unset, admin login is disabled.
const ADMIN_USER = (process.env.ADMIN_USER || "").trim();
const ADMIN_PASS = (process.env.ADMIN_PASS || "").trim();
const ADMIN_LOGIN_ENABLED = Boolean(ADMIN_USER && ADMIN_PASS);
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
// token -> expiry (ms). In memory: sessions end when the API restarts.
const ADMIN_ACTIVE_SESSIONS = new Map();

if (!ADMIN_LOGIN_ENABLED) {
  console.warn("ADMIN_USER / ADMIN_PASS not set: admin login is disabled.");
}

// Constant-time string comparison (hash first so lengths always match)
function safeEqual(a, b) {
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

function generateAdminToken() {
  const token = `adm_${randomBytes(32).toString("hex")}`;
  ADMIN_ACTIVE_SESSIONS.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return token;
}

function verifyAdminSession(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: "Administrator session required." });
  }
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const expiresAt = ADMIN_ACTIVE_SESSIONS.get(token);
  if (!expiresAt || expiresAt < Date.now()) {
    ADMIN_ACTIVE_SESSIONS.delete(token);
    return res.status(403).json({ error: "Invalid or expired admin session token." });
  }
  next();
}

// Wrong admin passwords: 10 from one address lock that address for 15 minutes. Across all
// addresses nothing locks, or anyone could keep the admins out: from 50 wrong ones in 15
// minutes every answer waits 2 seconds, and the log says so.
const ADMIN_TRIES_BY_IP = new AttemptLimiter({ max: 10, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 });
const ADMIN_TRIES_ALL = new AttemptLimiter({ max: 50, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 });

// Admin Login
app.post("/api/admin/login", async (req, res) => {
  try {
    if (!ADMIN_LOGIN_ENABLED) {
      return res.status(503).json({ error: "Admin login is not configured on this server." });
    }

    const until = ADMIN_TRIES_BY_IP.lockedUntil(req.ip);
    if (until) {
      return res.status(429).json({ error: "Too many wrong attempts. Try again in 15 minutes.", code: "locked", locked_until: new Date(until).toISOString() });
    }

    const { username, password } = req.body || {};
    const inputUser = String(username || "").trim().toLowerCase();
    const inputPass = String(password || "").trim();

    const isValidUser = safeEqual(inputUser, ADMIN_USER.toLowerCase());
    const isValidPass = safeEqual(inputPass, ADMIN_PASS);

    const ok = isValidUser && isValidPass;
    if (!ok) { // counted before the wait below, so parallel guesses can't slip past
      if (ADMIN_TRIES_BY_IP.fail(req.ip)) console.warn(`Admin login: too many wrong attempts, ${req.ip} is locked out for 15 minutes.`);
      if (ADMIN_TRIES_ALL.fail("all")) console.warn("Admin login: 50 or more wrong attempts in 15 minutes, from all addresses together.");
    }
    if (ADMIN_TRIES_ALL.lockedUntil("all")) await new Promise((r) => setTimeout(r, 2000));
    if (!ok) {
      return res.status(401).json({ error: "Invalid administrator credentials." });
    }

    ADMIN_TRIES_BY_IP.succeed(req.ip);
    const token = generateAdminToken();
    const adminProfile = {
      username: ADMIN_USER,
      role: "SuperAdmin",
      department: "Planning Department",
      name: "Operations Administrator",
      displayName: "Admin",
    };

    res.json({
      success: true,
      token,
      admin: adminProfile,
    });
  } catch (err) {
    console.error("Admin login error:", err);
    res.status(500).json({ error: "Administrator authentication failed." });
  }
});

// WhatsApp sender status + login QR, from the worker on the internal network.
// The QR links a device to the sending account, so it is admin-only and never cached.
const WORKER_URL = (process.env.WORKER_URL || "").trim().replace(/\/+$/, "");
const WORKER_API_KEY = (process.env.WORKER_API_KEY || "").trim();

app.get("/api/admin/whatsapp", verifyAdminSession, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!WORKER_URL || !WORKER_API_KEY) {
    return res.status(503).json({ error: "Worker connection is not configured (WORKER_URL / WORKER_API_KEY)." });
  }
  try {
    const upstream = await fetch(`${WORKER_URL}/internal/whatsapp`, {
      headers: { "X-Worker-Key": WORKER_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("Worker WhatsApp status error:", upstream.status, data.error);
      return res.status(502).json({ error: "The worker did not return its WhatsApp status." });
    }
    res.json({ success: true, ...data });
  } catch (err) {
    console.error("Worker WhatsApp status unreachable:", err.message);
    res.status(502).json({ error: "The worker is not reachable." });
  }
});

// Feature flag: GR alerts on WhatsApp (app_settings alerts.gr_whatsapp, migration 010). The worker
// reads it before each check for new GRs and on every status call, so the sender card shows it at once.
app.post("/api/admin/whatsapp/alerts", verifyAdminSession, async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== "boolean") return res.status(400).json({ error: "enabled must be true or false." });
  if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
  try {
    await query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('alerts.gr_whatsapp', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [JSON.stringify(enabled)]);
    console.log(`GR WhatsApp alerts switched ${enabled ? "on" : "off"} on the admin page`);
    res.json({ success: true, enabled });
  } catch (err) {
    console.error("GR alerts switch error:", err);
    res.status(500).json({ error: "The setting could not be saved." });
  }
});

// Admin Get All Users & Subscriptions
app.get("/api/admin/users", verifyAdminSession, async (req, res) => {
  try {
    if (!dbReady) {
      return res.status(503).json({ error: "Database service not connected." });
    }

    const users = await query("SELECT * FROM users ORDER BY created_at DESC");

    const userList = (users || []).map((raw) => {
      // Legacy credential columns never leave the server.
      const { password, dob, password_hash, sessions_valid_from, ...u } = raw;
      let deptIntents = u.department_intents || null;
      let proSub = u.pro_sub !== undefined && u.pro_sub !== null ? u.pro_sub : null;
      let meta = {};
      if (u.interests) {
        try {
          meta = (typeof u.interests === "string" ? JSON.parse(u.interests) : u.interests) || {};
          if (!deptIntents && meta.department_intents) deptIntents = meta.department_intents;
          if (proSub === null && meta.pro_sub !== undefined && meta.pro_sub !== null) {
            proSub = meta.pro_sub;
          }
        } catch {}
      }
      return {
        ...u,
        department_intents: deptIntents,
        pro_sub: proSub,
        messaging_consent_at: u.messaging_consent_at || meta.messaging_consent_at || null,
        selected_presets: Array.isArray(meta.selected_presets) ? meta.selected_presets : null,
      };
    });
    const activeSubscribers = userList.filter((u) => u.is_active !== false).length;
    const pausedSubscribers = userList.filter((u) => u.is_active === false).length;
    const proSubscribers = userList.filter((u) => Number(u.pro_sub) === 1 || u.pro_sub === 1 || u.pro_sub === "1").length;

    res.json({
      success: true,
      users: userList,
      totalCount: userList.length,
      activeCount: activeSubscribers,
      pausedCount: pausedSubscribers,
      proCount: proSubscribers,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Admin fetch subscribers error:", err);
    res.status(500).json({ error: err.message || "Failed to load subscribers list." });
  }
});

// The personas an admin can give (ids of ROLES in web/src/data/reference.ts).
const PERSONAS = new Set(["CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS", "CONSULTANTS_ADVISORY", "STUDENTS_EDUCATION", "COMMERCIAL_VENDOR", "BANKING_FINANCE"]);
const PERSONA_LISTS = ["preferred_intents", "preferred_audiences", "preferred_beneficiaries"];

// The columns a persona sets: itself, and the departments, topics, audiences and beneficiaries the
// admin console sends with it. Null if the request is not valid.
function personaColumns(body, interests = {}) {
  const role = body?.role_preset;
  if (!PERSONAS.has(role)) return null;
  const codes = body.preferred_departments;
  if (!Array.isArray(codes) || !codes.length || !codes.every((c) => Number.isInteger(c) && c > 0 && c < 1000)) return null;
  if (!PERSONA_LISTS.every((k) => Array.isArray(body[k]) && body[k].every((v) => /^[A-Z_]{1,60}$/.test(v)))) return null;
  const narrowed = Object.fromEntries(Object.entries(body.department_intents || {})
    .filter(([code, list]) => codes.includes(Number(code)) && Array.isArray(list) && list.every((v) => /^[A-Z_]{1,60}$/.test(v))));
  return {
    role_preset: role,
    preferred_departments: codes,
    ...Object.fromEntries(PERSONA_LISTS.map((k) => [k, body[k]])),
    department_intents: narrowed,
    interests: JSON.stringify({ ...interests, selected_presets: [role], department_intents: narrowed }),
  };
}

function parseInterests(value) {
  try {
    const meta = typeof value === "string" ? JSON.parse(value) : value;
    return meta && typeof meta === "object" ? meta : {};
  } catch {
    return {};
  }
}

// Admin adds a subscriber, with their persona. This is the only way to make a profile. Nothing is
// sent to the number: alerts start after the person's first sign-in by WhatsApp code confirms it.
app.post("/api/admin/users", verifyAdminSession, async (req, res) => {
  try {
    const { phone, first_name, last_name } = req.body || {};
    const digits = extractPhoneDigits(phone);
    if (!/^(91)?[6-9]\d{9}$/.test(digits)) return res.status(400).json({ error: "Enter a 10-digit mobile number." });
    const fn = String(first_name || "").trim().slice(0, 80);
    const ln = String(last_name || "").trim().slice(0, 80);
    if (!fn) return res.status(400).json({ error: "Enter the first name." });
    const persona = personaColumns(req.body, { first_name: fn, last_name: ln });
    if (!persona) return res.status(400).json({ error: "Choose a persona." });
    if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
    const last10 = digits.slice(-10);
    if (await findUserByPhone(last10)) return res.status(409).json({ error: "This number is already a subscriber.", code: "exists" });
    await upsertUserRecord({ phone: `91${last10}`, first_name: fn, last_name: ln, full_name: `${fn} ${ln}`.trim(), ...persona });
    await restartSessions(`91${last10}`); // tokens from an earlier, deleted profile of this number stay ended
    res.status(201).json({ success: true });
  } catch (err) {
    console.error("Admin add subscriber error:", err);
    res.status(500).json({ error: "Could not add the subscriber." });
  }
});

// Admin sets a subscriber's persona
app.patch("/api/admin/users/:phone/persona", verifyAdminSession, async (req, res) => {
  try {
    if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
    const user = await findUserByPhone(extractPhoneDigits(req.params.phone).slice(-10));
    if (!user) return res.status(404).json({ error: "Nobody has this number." });
    const persona = personaColumns(req.body, parseInterests(user.interests));
    if (!persona) return res.status(400).json({ error: "Choose a persona." });
    await upsertUserRecord({ phone: user.phone, ...persona });
    res.json({ success: true });
  } catch (err) {
    console.error("Admin set persona error:", err);
    res.status(500).json({ error: "Could not change the persona." });
  }
});

// Admin Toggle User Status (Active / Paused)
app.patch("/api/admin/users/:phone/status", verifyAdminSession, async (req, res) => {
  try {
    const rawDigits = extractPhoneDigits(req.params.phone);
    const last10 = rawDigits.slice(-10);
    const { is_active } = req.body || {};

    if (!last10) {
      return res.status(400).json({ error: "Valid 10-digit mobile number required." });
    }
    if (typeof is_active !== "boolean") {
      return res.status(400).json({ error: "is_active boolean flag is required." });
    }

    if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
    const updated = await query(
      "UPDATE users SET is_active = $1 WHERE phone = ANY($2) RETURNING phone",
      [is_active, getPhoneVariants(last10)],
    );
    if (!updated.length) return res.status(404).json({ error: "Nobody has this number." });
    res.json({ success: true });
  } catch (err) {
    console.error("Admin toggle status error:", err);
    res.status(500).json({ error: err.message || "Could not update subscriber status." });
  }
});

// Admin Delete User
app.delete("/api/admin/users/:phone", verifyAdminSession, async (req, res) => {
  try {
    const rawDigits = extractPhoneDigits(req.params.phone);
    const last10 = rawDigits.slice(-10);

    if (!last10) {
      return res.status(400).json({ error: "Valid 10-digit mobile number required." });
    }

    if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
    if (!(await deleteUser(last10))) return res.status(404).json({ error: "Nobody has this number." });

    res.json({ success: true, message: "Subscriber removed successfully." });
  } catch (err) {
    console.error("Admin delete subscriber error:", err);
    res.status(500).json({ error: err.message || "Could not delete subscriber." });
  }
});

// Admin Toggle Pro Subscription (pro_sub: 1 or null)
app.patch("/api/admin/users/:phone/pro", verifyAdminSession, async (req, res) => {
  try {
    const rawDigits = extractPhoneDigits(req.params.phone);
    const last10 = rawDigits.slice(-10);
    const { pro_sub } = req.body || {};

    if (!last10) {
      return res.status(400).json({ error: "Valid 10-digit mobile number required." });
    }

    const newProVal = (pro_sub === 1 || pro_sub === true || pro_sub === "1") ? 1 : null;

    if (!dbReady) return res.status(503).json({ error: "Database service not connected." });
    const updated = await query(
      "UPDATE users SET pro_sub = $1 WHERE phone = ANY($2) RETURNING phone",
      [newProVal, getPhoneVariants(last10)],
    );
    if (!updated.length) return res.status(404).json({ error: "Nobody has this number." });
    res.json({ success: true, pro_sub: newProVal });
  } catch (err) {
    console.error("Admin toggle pro error:", err);
    res.status(500).json({ error: err.message || "Could not update pro subscription." });
  }
});

// =========================================================================
// MAHARASHTRA GR TRANSLATION API (proxied to the separate translator service)
// =========================================================================

let TRANSLATOR_URL = (process.env.TRANSLATOR_URL || "http://localhost:8001")
  .replace(/^['"]+|['"]+$/g, "").trim().replace(/\/+$/, "");
if (!/^https?:\/\//i.test(TRANSLATOR_URL)) TRANSLATOR_URL = "http://" + TRANSLATOR_URL;
const TRANSLATOR_API_KEY = (process.env.TRANSLATOR_API_KEY || "").trim();

// Knowledge service (knowledge/): search index and cited answers. Optional until it
// is deployed: without KNOWLEDGE_URL, System health leaves it out.
const KNOWLEDGE_URL = (process.env.KNOWLEDGE_URL || "").trim().replace(/\/+$/, "");
const KNOWLEDGE_API_KEY = (process.env.KNOWLEDGE_API_KEY || "").trim();
// Translations can take minutes; node:http has no default headers timeout (unlike global fetch).
const TRANSLATOR_TIMEOUT_MS = Number(process.env.TRANSLATOR_TIMEOUT_MS) || 10 * 60 * 1000;
const SAMPLE_GR_CODE = "202608071854394103";
const SAMPLE_TRANSLATED_PDF = "authentic_translated_gr.pdf";

// Low-level request to the translator (payload: an object sent as JSON, or a Buffer sent as it is).
// Resolves with the raw IncomingMessage.
function translatorRequest(method, pathname, payload, extraHeaders) {
  return new Promise((resolve, reject) => {
    const url = new URL(TRANSLATOR_URL + pathname);
    const client = url.protocol === "https:" ? https : http;
    const isFile = Buffer.isBuffer(payload);
    const body = payload === undefined ? null : isFile ? payload : Buffer.from(JSON.stringify(payload));
    const headers = { ...extraHeaders };
    if (body) {
      headers["Content-Type"] = isFile ? "application/octet-stream" : "application/json";
      headers["Content-Length"] = body.length;
    }
    if (TRANSLATOR_API_KEY) headers["X-Translator-Key"] = TRANSLATOR_API_KEY;

    const req = client.request(url, { method, headers, timeout: TRANSLATOR_TIMEOUT_MS }, resolve);
    req.on("timeout", () => req.destroy(new Error("Translator service timed out.")));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function translatorJson(method, pathname, payload, extraHeaders) {
  const upstream = await translatorRequest(method, pathname, payload, extraHeaders);
  const chunks = [];
  for await (const chunk of upstream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  return { status: upstream.statusCode || 502, data };
}

// Stream a translator output file to the client.
function pipeTranslatorFile(name, res, contentDisposition) {
  return pipeTranslator(`/files/${encodeURIComponent(name)}`, res, { contentDisposition });
}

async function pipeTranslator(pathname, res, { contentDisposition, headers } = {}) {
  try {
    const upstream = await translatorRequest("GET", pathname, undefined, headers);
    res.status(upstream.statusCode || 502);
    for (const h of ["content-type", "content-length", "cache-control"]) {
      if (upstream.headers[h]) res.setHeader(h, upstream.headers[h]);
    }
    if (contentDisposition && upstream.statusCode === 200) res.setHeader("Content-Disposition", contentDisposition);
    upstream.pipe(res);
  } catch (err) {
    console.error("Translator file proxy error:", err.message || err.code || err);
    if (!res.headersSent) res.status(502).json({ error: "Translator service unavailable." });
  }
}

// =========================================================================
// ADMIN: GRs and System health
// =========================================================================

// GRs published in the last N days. ref_id starts with the publication time
// (YYYYMMDDhhmmss...), so a string comparison on it filters by date.
app.get("/api/admin/grs", verifyAdminSession, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!dbReady) return res.status(503).json({ error: "Database not connected." });
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86400000);
    const ist = new Date(since.getTime() + 330 * 60000); // ref_ids are in India time
    const prefix = ist.toISOString().slice(0, 10).replace(/-/g, "");
    const rows = await query(
      `SELECT ref_id, title, gr_date, pdf_link, department_name FROM grs
       WHERE ref_id >= $1 ORDER BY ref_id DESC LIMIT 20000`,
      [`${prefix}0000000000`],
    );
    res.json({
      success: true,
      days,
      table: "grs",
      grs: rows.map((g) => ({
        code: g.ref_id,
        title: g.title,
        date: g.gr_date,
        pdf: g.pdf_link,
        department: g.department_name,
      })),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Admin GR list error:", err);
    res.status(500).json({ error: "Could not load GRs." });
  }
});

function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

async function timed(fn) {
  const t0 = Date.now();
  try {
    const value = await fn();
    return { ok: true, ms: Date.now() - t0, ...value };
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, error: err.message || String(err) };
  }
}

// One status for each service: this API, the worker (scraper and WhatsApp
// sender), the translator, the database and, once set up, the knowledge service.
app.get("/api/admin/health", verifyAdminSession, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const [worker, translator, database, knowledge] = await Promise.all([
    timed(async () => {
      if (!WORKER_URL || !WORKER_API_KEY) throw new Error("WORKER_URL / WORKER_API_KEY are not set on the API.");
      const upstream = await fetch(`${WORKER_URL}/internal/status`, {
        headers: { "X-Worker-Key": WORKER_API_KEY },
        signal: AbortSignal.timeout(8000),
      });
      if (upstream.status === 404) throw new Error("The worker is running an older version without /internal/status.");
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) throw new Error(data.error || `Worker answered ${upstream.status}.`);
      return { status: data };
    }),
    timed(async () => {
      const { status, data } = await withTimeout(translatorJson("GET", "/health"), 8000, "The translator did not answer in 8 seconds.");
      if (status !== 200) throw new Error(data.error || `Translator answered ${status}.`);
      return { status: data };
    }),
    timed(async () => {
      if (!dbReady) throw new Error("DATABASE_URL is not set on the API.");
      const [counts] = await withTimeout(
        query("SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM grs) AS grs"),
        8000, "The database did not answer in 8 seconds.",
      );
      return { users: counts.users, grs: counts.grs, usersTable: "users", grTable: "grs" };
    }),
    KNOWLEDGE_URL && timed(async () => {
      if (!KNOWLEDGE_API_KEY) throw new Error("KNOWLEDGE_API_KEY is not set on the API.");
      const upstream = await fetch(`${KNOWLEDGE_URL}/internal/status`, {
        headers: { "X-Knowledge-Key": KNOWLEDGE_API_KEY },
        signal: AbortSignal.timeout(8000),
      });
      const data = await upstream.json().catch(() => ({}));
      if (upstream.status === 401) throw new Error("KNOWLEDGE_API_KEY differs between the API and the knowledge service.");
      if (!upstream.ok) throw new Error(data.detail || `The knowledge service answered ${upstream.status}.`);
      return { status: data };
    }),
  ]);
  res.json({
    success: true,
    api: {
      ok: true,
      uptime: process.uptime(),
      version: (process.env.GIT_SHA || "").slice(0, 7) || null,
      node: process.version,
    },
    worker,
    translator,
    database,
    knowledge: knowledge || null,
    timestamp: new Date().toISOString(),
  });
});

// Indexing pipeline (admin Indexing page): passed through to the knowledge service,
// which runs it. Only these routes, and only these query fields, go through.
async function knowledgeProxy(req, res, method, pathname) {
  res.setHeader("Cache-Control", "no-store");
  if (!KNOWLEDGE_URL || !KNOWLEDGE_API_KEY) {
    return res.status(503).json({ error: "The knowledge service is not set up on the API (KNOWLEDGE_URL / KNOWLEDGE_API_KEY)." });
  }
  const url = new URL(KNOWLEDGE_URL + pathname);
  for (const key of ["status", "before", "limit", "source", "q", "offset", "sample"]) {
    if (typeof req.query[key] === "string" && req.query[key]) url.searchParams.set(key, req.query[key]);
  }
  try {
    const upstream = await fetch(url, {
      method,
      headers: { "X-Knowledge-Key": KNOWLEDGE_API_KEY, "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify(req.body || {}) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = typeof data.detail === "string" ? data.detail : null;
      return res.status(upstream.status === 401 ? 502 : upstream.status).json({
        error: upstream.status === 401 ? "KNOWLEDGE_API_KEY differs between the API and the knowledge service." : detail || `The knowledge service answered ${upstream.status}.`,
      });
    }
    res.json(data);
  } catch (err) {
    console.error("Knowledge proxy error:", err.message || err);
    res.status(502).json({ error: "The knowledge service did not answer." });
  }
}

app.get("/api/admin/pipeline", verifyAdminSession, (req, res) => knowledgeProxy(req, res, "GET", "/pipeline"));

// Admin Knowledge page (C.17): documents by source and status, uploads, removal.
app.get("/api/admin/knowledge", verifyAdminSession, (req, res) => knowledgeProxy(req, res, "GET", "/documents"));
app.post(/^\/api\/admin\/knowledge\/documents\/[0-9a-f-]{36}\/remove$/, verifyAdminSession,
  (req, res) => knowledgeProxy(req, res, "POST", req.path.replace(/^\/api\/admin\/knowledge/, "")));
// Links between documents and departments or Acts (M.08): the ones waiting for a person, and their decision.
app.get("/api/admin/knowledge/links", verifyAdminSession, (req, res) => knowledgeProxy(req, res, "GET", "/links"));
app.post(/^\/api\/admin\/knowledge\/documents\/[0-9a-f-]{36}\/links$/, verifyAdminSession,
  (req, res) => knowledgeProxy(req, res, "POST", req.path.replace(/^\/api\/admin\/knowledge/, "")));
// Outside sources (M.08b): switch one on or off, or check it for new documents now.
app.post(/^\/api\/admin\/knowledge\/sources\/[a-z0-9-]{1,60}(\/check)?$/, verifyAdminSession, (req, res) => {
  if (!req.path.endsWith("/check") && typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be true or false" });
  return knowledgeProxy(req, res, "POST", req.path.replace(/^\/api\/admin\/knowledge/, ""));
});
// The body is the PDF itself; its details come in the query.
const UPLOAD_FIELDS = ["title", "doc_type", "licence", "lang", "external_id", "published_at", "title_en", "issuer"];
app.post("/api/admin/knowledge/upload", verifyAdminSession, express.raw({ type: "application/pdf", limit: "50mb" }) /* nginx on AG2 allows 50M */, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!KNOWLEDGE_URL || !KNOWLEDGE_API_KEY) {
    return res.status(503).json({ error: "The knowledge service is not set up on the API (KNOWLEDGE_URL / KNOWLEDGE_API_KEY)." });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Choose a PDF file to upload." });
  const url = new URL(`${KNOWLEDGE_URL}/documents`);
  for (const key of UPLOAD_FIELDS) {
    if (typeof req.query[key] === "string" && req.query[key].trim()) url.searchParams.set(key, req.query[key].trim().slice(0, 600));
  }
  try {
    const upstream = await fetch(url, {
      method: "POST", headers: { "X-Knowledge-Key": KNOWLEDGE_API_KEY, "Content-Type": "application/pdf" },
      body: req.body, signal: AbortSignal.timeout(120000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(upstream.status === 401 ? 502 : upstream.status).json({
        error: typeof data.detail === "string" ? data.detail : `The knowledge service answered ${upstream.status}.`,
      });
    }
    res.json(data);
  } catch (err) {
    console.error("Knowledge upload error:", err.message || err);
    res.status(502).json({ error: "The knowledge service did not answer." });
  }
});
app.post(/^\/api\/admin\/pipeline\/(pause|resume|queue|settings|documents\/[0-9a-f-]{36}\/run)$/, verifyAdminSession,
  (req, res) => knowledgeProxy(req, res, "POST", req.path.replace(/^\/api\/admin/, "")));

// The cited chat (C.13): api/chat.js.
registerChat(app, { query, requireUser, verifyAdminSession, knowledgeUrl: KNOWLEDGE_URL, knowledgeKey: KNOWLEDGE_API_KEY });

// Starts a worker job now (scrape = check for new GRs).
app.post("/api/admin/jobs/:name", verifyAdminSession, async (req, res) => {
  const name = req.params.name;
  if (name !== "scrape") return res.status(404).json({ error: "Unknown job." });
  if (!WORKER_URL || !WORKER_API_KEY) {
    return res.status(503).json({ error: "Worker connection is not configured (WORKER_URL / WORKER_API_KEY)." });
  }
  try {
    const upstream = await fetch(`${WORKER_URL}/internal/jobs/${name}`, {
      method: "POST",
      headers: { "X-Worker-Key": WORKER_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
    if (upstream.status === 409) return res.status(409).json({ error: "That job is already running." });
    if (!upstream.ok) return res.status(502).json({ error: "The worker did not start the job." });
    res.status(202).json({ success: true, started: name });
  } catch (err) {
    console.error("Worker job start failed:", err.message);
    res.status(502).json({ error: "The worker is not reachable." });
  }
});

// Translation outputs (sample + generated) live on the translator; expose them same-origin.
app.get("/translations/:file", (req, res) => pipeTranslatorFile(req.params.file, res));

// 1. Get Translation Sample Metadata & Previews
app.get("/api/translation/sample", async (req, res) => {
  let grData = {};
  try {
    const { status, data } = await translatorJson("GET", "/files/translated_gr_data.json");
    if (status === 200 && data && typeof data === "object") grData = data;
  } catch (err) {
    console.warn("Could not load sample translation data:", err.message || err.code || err);
  }

  res.json({
    success: true,
    gr_code: SAMPLE_GR_CODE,
    title: "CPTP-12 Skill Development Guidance Officers Field Postings",
    marathi_title: "एकत्रित परिवीक्षाधीन प्रशिक्षण कार्यक्रम-१२ जिल्हा वाटप",
    department: grData.department || "Skill Development, Employment, Entrepreneurship and Innovation Department",
    order_number: grData.gr_number || "Kauviud-2026/Q.No. 99/Prisha-2 (E-1784865)",
    date: grData.gr_date || "07 August, 2026",
    pdf_url: `/translations/${SAMPLE_TRANSLATED_PDF}`,
    original_pdf_url: `/translations/${SAMPLE_GR_CODE}.pdf`,
    pages_count: 3,
    previews: {
      original: [
        "/translations/original_page_1.png",
        "/translations/original_page_2.png",
        "/translations/original_page_3.png"
      ],
      translated: [
        "/translations/authentic_page_1.png",
        "/translations/authentic_page_2.png",
        "/translations/authentic_page_3.png"
      ]
    },
    data: grData
  });
});

// 2. Download / View Authentic Translated PDF
app.get([
  "/api/translation/download",
  "/api/translation/download/:code",
  "/api/translation/file/:filename"
], (req, res) => {
  const filename = `Maharashtra_GR_${SAMPLE_GR_CODE}_Official_English_Translation.pdf`;
  const isAttachment = req.query.download === "1" || req.query.attachment === "1";
  const disposition = `${isAttachment ? "attachment" : "inline"}; filename="${filename}"`;
  return pipeTranslatorFile(SAMPLE_TRANSLATED_PDF, res, disposition);
});

// 3. A GR in English, by its number. Finished translations are free for everyone. A new one costs
// money (Gemini), so it must be a GR we know or be asked for by someone signed in, and both the
// person (or address) and the whole site have a number of new translations a day.
const NEW_GR_TRANSLATIONS = new AttemptLimiter({ max: 20, windowMs: 24 * 60 * 60 * 1000, lockMs: 24 * 60 * 60 * 1000 });
const DAILY_NEW_GR_TRANSLATIONS = 200; // app_settings 'translate.daily_new' overrides it
const TRANSLATOR_DOWN = "The translator is not available right now. Please try again in a few minutes.";

// Counts one more for today (IST), or returns false when the day's number is reached. One
// statement, so requests at the same moment cannot pass the limit together.
async function countToday(name, limit) {
  if (limit < 1) return false;
  const rows = await query(
    `INSERT INTO daily_counts AS d (day, name, count) VALUES ((now() AT TIME ZONE 'Asia/Kolkata')::date, $1, 1)
     ON CONFLICT (day, name) DO UPDATE SET count = d.count + 1 WHERE d.count < $2 RETURNING count`, [name, limit]);
  return rows.length > 0;
}

app.post("/api/translation/process", async (req, res) => {
  const grCode = String(req.body?.gr_code ?? "").trim();
  if (!/^[0-9]{18}$/.test(grCode)) return res.status(400).json({ error: "Enter the 18-digit GR number." });
  try {
    let { status, data } = await translatorJson("POST", "/translate", { gr_code: grCode, cached_only: true });
    if (status === 404) {
      const phone = await sessionPhone(req);
      const known = phone ? true : (await query("SELECT 1 FROM grs WHERE ref_id = $1", [grCode])).length > 0;
      if (!known) {
        return res.status(401).json({ code: "signin_required", error: "This GR is not in our list yet. Sign in to have it translated." });
      }
      const caller = phone || `ip:${req.ip}`;
      if (NEW_GR_TRANSLATIONS.lockedUntil(caller)) {
        return res.status(429).json({ code: "daily_limit", error: "You have had 20 GRs translated today, the most for one day. GRs that are already translated still open." });
      }
      NEW_GR_TRANSLATIONS.fail(caller); // counts this one; the 20th locks for a day
      const [setting] = await query("SELECT value FROM app_settings WHERE key = 'translate.daily_new'");
      const limit = setting ? Math.floor(Number(setting.value)) || 0 : DAILY_NEW_GR_TRANSLATIONS;
      if (!await countToday("gr_translation", limit)) {
        console.warn(`GR translations: today's ${limit} are used up.`);
        return res.status(429).json({ code: "daily_limit", error: "No more GRs can be translated today. Please try again tomorrow. GRs that are already translated still open." });
      }
      ({ status, data } = await translatorJson("POST", "/translate", { gr_code: grCode }));
    }
    if (status !== 200 || !data.success) {
      console.error(`GR translation ${grCode}:`, status, data.error || "");
      if (status === 404 || status === 429) return res.status(status).json({ error: data.error });
      return res.status(status === 503 ? 503 : 502).json({ error: status === 503 ? data.error : TRANSLATOR_DOWN });
    }
    const file = (key, fallback) => `/translations/${data[key] || fallback}`;
    res.json({
      success: true,
      gr_code: grCode,
      original_pdf_url: file("original_pdf", `${grCode}.pdf`),
      original_preview_url: file("original_preview", `original_${grCode}_page_1.png`),
      translated_pdf_url: file("translated_pdf", `translated_${grCode}.pdf`),
      translated_preview_url: file("translated_preview", `translated_${grCode}_page_1.png`),
      filename: `GR_${grCode}_English_machine_translation.pdf`
    });
  } catch (err) {
    console.error(`GR translation ${grCode}:`, err.message || err.code || err);
    res.status(502).json({ error: TRANSLATOR_DOWN });
  }
});

// 3b. Someone's own document (translator/documents.py): signed-in people only, and only the
// person who uploaded it can see it. It is translated in the background; the page asks how far it is.
const DOCUMENT_MAX_MB = 20;
const readDocument = express.raw({ type: () => true, limit: `${DOCUMENT_MAX_MB}mb` });

function documentBody(req, res, next) {
  readDocument(req, res, (err) => {
    if (!err) return next();
    if (err.type === "entity.too.large") return res.status(413).json({ error: `The file is larger than ${DOCUMENT_MAX_MB} MB.` });
    res.status(400).json({ error: "The upload was interrupted. Please try again." });
  });
}

async function documentOwner(req) {
  const user = await findUserByPhone(extractPhoneDigits(req.userPhone).slice(-10));
  if (!user) throw new Error("no profile for this session");
  return { "X-Owner": String(user.id) };
}

async function answerDocument(res, call) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { status, data } = await call();
    // The translator's 401 is about our key, not about the person's session.
    if (status === 401 || status >= 500) {
      console.error("Document translation error:", status, data.error || "");
      return res.status(502).json({ error: "The translator is not available right now. Please try again in a few minutes." });
    }
    res.status(status).json(data);
  } catch (err) {
    console.error("Document translation error:", err.message || err.code || err);
    res.status(502).json({ error: "The translator is not available right now. Please try again in a few minutes." });
  }
}

app.post("/api/translation/documents", requireUser, documentBody, (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Choose a file to translate." });
  return answerDocument(res, async () => translatorJson("POST", "/documents", req.body, {
    ...await documentOwner(req),
    // URI-encoded by the page; anything else is dropped, so it is always a valid header.
    "X-File-Name": String(req.get("X-File-Name") || "").replace(/[^\w.~!*'()%-]/g, "").slice(0, 3000),
  }));
});

app.get(/^\/api\/translation\/documents\/([0-9a-f-]{36})$/, requireUser, (req, res) =>
  answerDocument(res, async () => translatorJson("GET", `/documents/${req.params[0]}`, undefined, await documentOwner(req))));

app.get(/^\/api\/translation\/documents\/([0-9a-f-]{36})\/(translated\.pdf|translated\.png|original\.png)$/, requireUser, async (req, res) => {
  try {
    await pipeTranslator(`/documents/${req.params[0]}/${req.params[1]}`, res, { headers: await documentOwner(req) });
  } catch (err) {
    console.error("Document file error:", err.message || err);
    if (!res.headersSent) res.status(502).json({ error: "The translator is not available right now." });
  }
});

// =========================================================================
// WEB APP (optional): one React app (web/) with the portal at / and the admin
// console at /admin. Served same-origin from its build by default.
// =========================================================================

const SERVE_FRONTENDS = process.env.SERVE_FRONTENDS !== "false";
const WEB_DIR = path.resolve(process.env.WEB_DIR || path.join(__dirname, "..", "web", "dist"));
const WEB_INDEX = path.join(WEB_DIR, "index.html");
const SERVE_WEB = SERVE_FRONTENDS && fs.existsSync(WEB_INDEX);
if (SERVE_FRONTENDS && !SERVE_WEB) {
  console.warn(`No web build in ${WEB_DIR}: serving the API only. Run "npm ci && npm run build" in web/.`);
}

if (SERVE_WEB) {
  app.get(["/algorithm", "/algorithm.html"], (req, res) => res.redirect(301, "/how"));
  app.get("/admin.html", (req, res) => res.redirect(301, "/admin"));
  // Legal pages are plain HTML, readable without JavaScript, e.g. /privacy -> privacy.html
  for (const page of ["privacy", "terms", "sms-consent"]) {
    app.get([`/${page}`, `/${page}.html`], (req, res) => {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      res.sendFile(path.join(WEB_DIR, `${page}.html`));
    });
  }
  app.use(express.static(WEB_DIR, {
    index: false,
    setHeaders(res, filePath) {
      if (path.relative(WEB_DIR, filePath).startsWith(`assets${path.sep}`)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable"); // file names carry a content hash
      } else if (/\.(png|jpg|jpeg|svg|ico|webp)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      } else {
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      }
    },
  }));
}

// Every other page address is handled by the React app. Missing files (with an
// extension) and unknown API paths are a 404, not the app.
app.use((req, res) => {
  if (SERVE_WEB && !req.path.startsWith("/api/") && !path.extname(req.path)) {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    if (/^\/admin(\/|$)/.test(req.path)) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    return res.sendFile(WEB_INDEX);
  }
  res.status(404).json({ error: "Not found" });
});

// Bring the database schema up to date before taking requests. Postgres may
// still be starting next to us, so keep trying for a minute; then give up and
// let Docker restart the container.
const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR || path.join(__dirname, "..", "db", "migrations");
if (dbReady) {
  for (let attempt = 1; ; attempt++) {
    try {
      const applied = await migrate(MIGRATIONS_DIR);
      console.log(applied.length ? `✓ Database migrations applied: ${applied.join(", ")}` : "✓ Database schema up to date");
      break;
    } catch (err) {
      if (attempt >= 12 || /^Migration /.test(err.message)) {
        console.error("✗ Database not ready:", err.message);
        process.exit(1);
      }
      console.warn(`Database not reachable yet (${err.message}); retrying in 5 s`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
} else {
  console.warn("DATABASE_URL is not set: everything that needs the database answers 503.");
}

// Start Server — bind 0.0.0.0 for container networking
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`====================================================`);
  console.log(`  Maharashtra GR Portal API Service`);
  console.log(`  Running on: http://0.0.0.0:${PORT}`);
  console.log(`  Database: ${dbReady ? "Postgres (DATABASE_URL)" : "not configured"}`);
  console.log(`  Translator: ${TRANSLATOR_URL}`);
  console.log(`  Web app: ${SERVE_WEB ? WEB_DIR : "not served (API only)"}`);
  console.log(`====================================================`);
});

// A deploy sends SIGTERM: take no new requests, let open ones finish (a chat answer above
// all), then stop. Docker kills the container after its own limit, 10 s unless the compose
// file says otherwise, so SHUTDOWN_GRACE_MS must stay below that.
const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS) || 8000;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    console.log(`${signal}: finishing open requests, for up to ${SHUTDOWN_GRACE_MS / 1000} s`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
  });
}
