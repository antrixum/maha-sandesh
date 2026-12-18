import express from "express";
import cors from "cors";
import compression from "compression";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { randomUUID, randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load api/.env, then a repo-root .env for local development (existing vars win).
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const app = express();
const PORT = process.env.PORT || 3000;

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

// Health check for Render / uptime monitoring
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "gr-portal",
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Supabase Connection Configuration
const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  "https://ahujarmjeujiyilspmjt.supabase.co"
).replace(/^['"]+|['"]+$/g, "").trim().replace(/\/+$/, "");

const SUPABASE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  ""
).replace(/^['"]+|['"]+$/g, "").trim();

const USERS_TABLE = (
  process.env.SUPABASE_GOV_USERS_TABLE ||
  process.env.VITE_SUPABASE_USERS_TABLE ||
  "gov-users-v2"
).replace(/^['"]+|['"]+$/g, "").trim();

let supabase = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false },
    });
    console.log(`✓ Supabase Admin connected to ${USERS_TABLE} at ${SUPABASE_URL}`);
  } catch (err) {
    console.error("✗ Failed to initialize Supabase client:", err.message);
  }
}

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

// Resilient upsert that automatically strips any missing columns (e.g. dob, interests, first_name)
async function upsertUserRecord(payload) {
  if (!supabase) return payload;

  let currentPayload = { ...payload };

  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await supabase
      .from(USERS_TABLE)
      .upsert(currentPayload, { onConflict: "phone" })
      .select()
      .single();

    if (!error) return data;

    // Check if error is about any missing column in the schema cache
    const missingColMatch = error.message && error.message.match(/Could not find the '([^']+)' column/i);
    if (missingColMatch && missingColMatch[1]) {
      const missingCol = missingColMatch[1];
      console.warn(`Column '${missingCol}' not found in ${USERS_TABLE}. Stripping and retrying.`);
      if (missingCol === "pro_sub" && currentPayload.pro_sub !== undefined && currentPayload.pro_sub !== null) {
        try {
          let meta = {};
          if (currentPayload.interests) {
            meta = typeof currentPayload.interests === "string" ? JSON.parse(currentPayload.interests) : { ...currentPayload.interests };
          }
          meta.pro_sub = currentPayload.pro_sub;
          currentPayload.interests = JSON.stringify(meta);
        } catch {}
      }
      delete currentPayload[missingCol];
      continue;
    }

    // Fallback for general PGRST204 schema mismatch
    if (error.code === "PGRST204" || /column/i.test(error.message)) {
      delete currentPayload.first_name;
      delete currentPayload.last_name;
      delete currentPayload.dob;
      delete currentPayload.password;
      delete currentPayload.interests;
      continue;
    }

    throw error;
  }

  throw new Error("Failed to save record to Supabase table.");
}

// -----------------------------------------------------------------------------
// API Endpoints
// -----------------------------------------------------------------------------

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "gr-portal-web-service",
    supabaseConnected: Boolean(supabase),
    table: USERS_TABLE,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "gr-portal-web-service",
    supabaseConnected: Boolean(supabase),
    table: USERS_TABLE,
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

// phone (91XXXXXXXXXX) -> { hash, expiresAt, tries, purpose, pending, sentAt[] }
const PENDING_CODES = new Map();
// phone -> locked-until (ms)
const SIGNIN_LOCKS = new Map();

// Signs user session tokens. Set USER_SESSION_SECRET to keep sessions valid
// when the Supabase key rotates; otherwise one is derived from that key.
const USER_SESSION_SECRET = (process.env.USER_SESSION_SECRET || "").trim() ||
  createHash("sha256").update(`mahasandesh-user-session:${SUPABASE_KEY || randomBytes(32).toString("hex")}`).digest("hex");

function hashCode(phone, code) {
  return createHmac("sha256", USER_SESSION_SECRET).update(`${phone}:${code}`).digest("hex");
}

function issueUserToken(phone) {
  const body = Buffer.from(JSON.stringify({ p: phone, exp: Date.now() + USER_SESSION_TTL_MS })).toString("base64url");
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
    return data.p;
  } catch {
    return null;
  }
}

// Puts the signed-in phone (91XXXXXXXXXX) on req.userPhone.
function requireUser(req, res, next) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const phone = readUserToken(token);
  if (!phone) {
    return res.status(401).json({ error: "Please sign in again.", code: "signin_required" });
  }
  req.userPhone = phone;
  next();
}

function maskPhone(phone10) {
  return `${phone10.slice(0, 2)}XXX XX${phone10.slice(-3)}`;
}

async function findUserByPhone(last10) {
  if (!supabase) return null;
  const { data, error } = await supabase.from(USERS_TABLE).select("*").in("phone", getPhoneVariants(last10));
  if (error) throw error;
  return (data && data[0]) || null;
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

// Ask for a code. purpose "signup" needs first_name and consent; "login" needs an existing profile.
app.post("/api/auth/request-code", async (req, res) => {
  try {
    const { phone, purpose, first_name, last_name, messaging_consent } = req.body || {};
    const last10 = extractPhoneDigits(phone).slice(-10);
    if (last10.length !== 10) {
      return res.status(400).json({ error: "Enter your 10-digit WhatsApp mobile number." });
    }
    const mode = purpose === "signup" ? "signup" : "login";
    const standardPhone = `91${last10}`;

    const until = lockedUntil(standardPhone);
    if (until) {
      return res.status(429).json({ error: "Sign-in is paused for this number.", code: "locked", locked_until: new Date(until).toISOString() });
    }

    if (!supabase) {
      return res.status(503).json({ error: "The database is not connected. Please try again later." });
    }

    const existing = await findUserByPhone(last10);
    if (mode === "signup") {
      if (!first_name || !String(first_name).trim()) {
        return res.status(400).json({ error: "Enter your first name." });
      }
      if (messaging_consent !== true) {
        return res.status(400).json({ error: "Tick the box to agree to receive alerts on WhatsApp and SMS." });
      }
      if (existing && (existing.first_name || existing.full_name)) {
        return res.status(409).json({ error: "This number already has an alert profile. Sign in to change it.", code: "exists" });
      }
    } else if (!existing) {
      return res.status(404).json({ error: "No alert profile uses this number. Create one first.", code: "not_found" });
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
    const sent = await sendCodeViaWorker(standardPhone, code);
    if (!sent.ok) {
      console.error(`Sign-in code not sent (${sent.reason})`);
      return res.status(503).json({
        error: "We can't send WhatsApp messages right now. Please try again in a few minutes.",
        code: "sender_down",
      });
    }

    PENDING_CODES.set(standardPhone, {
      hash: hashCode(standardPhone, code),
      expiresAt: now + CODE_TTL_MS,
      tries: 0,
      purpose: mode,
      pending: mode === "signup"
        ? { first_name: String(first_name).trim(), last_name: String(last_name || "").trim() }
        : null,
      sentAt: [...recent, now],
    });

    res.json({ success: true, sent_to: `+91 ${maskPhone(last10)}`, resend_in: CODE_RESEND_MS / 1000, expires_in: CODE_TTL_MS / 1000 });
  } catch (err) {
    console.error("request-code error:", err);
    res.status(500).json({ error: "Could not send a code. Please try again." });
  }
});

// Check the code. On success: creates the profile (sign-up) and returns a session token.
app.post("/api/auth/verify-code", async (req, res) => {
  try {
    const { phone, code } = req.body || {};
    const last10 = extractPhoneDigits(phone).slice(-10);
    const standardPhone = `91${last10}`;
    const cleanCode = String(code || "").replace(/\D/g, "");
    if (last10.length !== 10 || cleanCode.length !== 6) {
      return res.status(400).json({ error: "Enter the 6-digit code from WhatsApp." });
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

    if (entry.purpose === "signup" && !(user && (user.first_name || user.full_name))) {
      const { first_name: fn, last_name: ln } = entry.pending || {};
      const now = new Date().toISOString();
      user = await upsertUserRecord({
        phone: standardPhone,
        first_name: fn,
        last_name: ln,
        full_name: `${fn} ${ln}`.trim(),
        role_preset: "CITIZEN_PUBLIC",
        is_active: true,
        exclude_amendments: true,
        interests: JSON.stringify({ first_name: fn, last_name: ln }),
        messaging_consent: true,
        messaging_consent_at: now,
        updated_at: now,
      });
    }

    if (!user) {
      return res.status(404).json({ error: "No alert profile uses this number.", code: "not_found" });
    }

    PENDING_CODES.delete(standardPhone);
    res.json({ success: true, token: issueUserToken(standardPhone), user: toPublicUser(user), is_new: entry.purpose === "signup" });
  } catch (err) {
    console.error("verify-code error:", err);
    res.status(500).json({ error: "Could not check the code. Please try again." });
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

// Latest GRs for the portal (read-only public data from gr.maharashtra.gov.in).
// ref_id starts with the publication timestamp, so it sorts newest first.
const GR_TABLE = (process.env.SUPABASE_GOVT_RES_TABLE || "gov-res").trim();
app.get("/api/grs", async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ error: "Database not connected." });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    let query = supabase
      .from(GR_TABLE)
      .select("ref_id,title,title_mr,gr_date,pdf_link,department_name")
      .order("ref_id", { ascending: false })
      .limit(limit);
    const depts = String(req.query.departments || "")
      .split(",").map((d) => parseInt(d, 10)).filter((d) => Number.isInteger(d));
    if (depts.length) query = query.in("department_name", depts);
    const { data, error } = await query;
    if (error) throw error;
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

// Update Preferences
app.post("/api/preferences", requireUser, async (req, res) => {
  try {
    const payload = req.body || {};
    const rawDigits = req.userPhone;
    const last10 = rawDigits.slice(-10);

    if (!last10 || last10.length !== 10) {
      return res.status(400).json({ error: "Valid 10-digit phone number is required." });
    }

    const standardPhone = `91${last10}`;

    // Fetch existing user to preserve auth metadata & interests
    let existingUser = null;
    if (supabase) {
      const phoneVariants = getPhoneVariants(last10);
      const { data } = await supabase.from(USERS_TABLE).select("*").in("phone", phoneVariants).maybeSingle();
      if (data) existingUser = data;
    }

    let mergedInterests = {};
    if (existingUser && existingUser.interests) {
      try {
        mergedInterests = typeof existingUser.interests === "string" ? JSON.parse(existingUser.interests) : existingUser.interests;
      } catch {}
    }
    if (payload.interests) {
      try {
        const incoming = typeof payload.interests === "string" ? JSON.parse(payload.interests) : payload.interests;
        mergedInterests = { ...mergedInterests, ...incoming };
      } catch {}
    }

    const incomingDeptIntents = payload.department_intents || 
      (typeof payload.interests === "object" && payload.interests?.department_intents) ||
      mergedInterests.department_intents || {};

    mergedInterests.department_intents = incomingDeptIntents;

    const dbPayload = {
      phone: standardPhone,
      role_preset: payload.role_preset || existingUser?.role_preset || "CITIZEN_PUBLIC",
      preferred_departments: Array.isArray(payload.preferred_departments) ? payload.preferred_departments : (existingUser?.preferred_departments || []),
      preferred_intents: Array.isArray(payload.preferred_intents) ? payload.preferred_intents : (existingUser?.preferred_intents || []),
      preferred_audiences: Array.isArray(payload.preferred_audiences) ? payload.preferred_audiences : (existingUser?.preferred_audiences || []),
      preferred_districts: Array.isArray(payload.preferred_districts) ? payload.preferred_districts : (existingUser?.preferred_districts || []),
      preferred_divisions: Array.isArray(payload.preferred_divisions) ? payload.preferred_divisions : (existingUser?.preferred_divisions || []),
      preferred_beneficiaries: Array.isArray(payload.preferred_beneficiaries) ? payload.preferred_beneficiaries : (existingUser?.preferred_beneficiaries || []),
      exclude_amendments: payload.exclude_amendments !== undefined ? payload.exclude_amendments : (existingUser?.exclude_amendments ?? true),
      is_active: payload.is_active !== undefined ? payload.is_active : (existingUser?.is_active ?? true),
      interests: JSON.stringify(mergedInterests),
      updated_at: new Date().toISOString(),
    };

    if (payload.first_name || existingUser?.first_name) dbPayload.first_name = payload.first_name || existingUser?.first_name;
    if (payload.last_name || existingUser?.last_name) dbPayload.last_name = payload.last_name || existingUser?.last_name;
    if (payload.full_name || existingUser?.full_name) dbPayload.full_name = payload.full_name || existingUser?.full_name;

    // Preserve or update Pro Subscription status (pro_sub int2)
    // Pro is set by admins only; keep what is stored.
    const proSubCandidate = existingUser?.pro_sub ?? mergedInterests.pro_sub;
    if (proSubCandidate !== undefined && proSubCandidate !== null) {
      dbPayload.pro_sub = Number(proSubCandidate);
      mergedInterests.pro_sub = Number(proSubCandidate);
      dbPayload.interests = JSON.stringify(mergedInterests);
    }

    if (!supabase) {
      return res.json({ success: true, user: { ...dbPayload, department_intents: incomingDeptIntents }, offline: true });
    }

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

    if (supabase) {
      const phoneVariants = getPhoneVariants(last10);
      await supabase.from(USERS_TABLE).delete().in("phone", phoneVariants);
    }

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

// Admin Login
app.post("/api/admin/login", (req, res) => {
  try {
    if (!ADMIN_LOGIN_ENABLED) {
      return res.status(503).json({ error: "Admin login is not configured on this server." });
    }

    const { username, password } = req.body || {};
    const inputUser = String(username || "").trim().toLowerCase();
    const inputPass = String(password || "").trim();

    const isValidUser = safeEqual(inputUser, ADMIN_USER.toLowerCase());
    const isValidPass = safeEqual(inputPass, ADMIN_PASS);

    if (!isValidUser || !isValidPass) {
      return res.status(401).json({ error: "Invalid administrator credentials." });
    }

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

// Admin Get All Users & Subscriptions
app.get("/api/admin/users", verifyAdminSession, async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({ error: "Database service not connected." });
    }

    const { data: users, error, count } = await supabase
      .from(USERS_TABLE)
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    if (error) throw error;

    const userList = (users || []).map((raw) => {
      // Legacy credential columns never leave the server.
      const { password, dob, ...u } = raw;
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
      totalCount: count ?? userList.length,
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

    if (supabase) {
      const phoneVariants = getPhoneVariants(last10);
      const { data, error } = await supabase
        .from(USERS_TABLE)
        .update({ is_active, updated_at: new Date().toISOString() })
        .in("phone", phoneVariants)
        .select();

      if (error) throw error;
      return res.json({ success: true, updated: data });
    }

    res.json({ success: true, is_active });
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

    if (supabase) {
      const phoneVariants = getPhoneVariants(last10);
      const { error } = await supabase
        .from(USERS_TABLE)
        .delete()
        .in("phone", phoneVariants);

      if (error) throw error;
    }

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

    if (supabase) {
      const phoneVariants = getPhoneVariants(last10);

      // 1. Attempt direct update on pro_sub column
      let directError = null;
      try {
        const { data, error } = await supabase
          .from(USERS_TABLE)
          .update({ pro_sub: newProVal, updated_at: new Date().toISOString() })
          .in("phone", phoneVariants)
          .select();

        if (!error) {
          return res.json({ success: true, pro_sub: newProVal, updated: data });
        }
        directError = error;
      } catch (colErr) {
        directError = colErr;
      }

      // 2. If 'pro_sub' column is missing in schema cache, fall back gracefully to interests JSON
      if (directError && (/Could not find the 'pro_sub' column/i.test(directError.message) || directError.code === "PGRST204")) {
        console.warn("pro_sub column not found in schema cache. Falling back to updating interests JSON metadata.");

        const { data: userRecord } = await supabase
          .from(USERS_TABLE)
          .select("phone, interests")
          .in("phone", phoneVariants)
          .maybeSingle();

        let interestsMeta = {};
        if (userRecord?.interests) {
          try {
            interestsMeta = typeof userRecord.interests === "string" ? JSON.parse(userRecord.interests) : { ...userRecord.interests };
          } catch {}
        }

        if (newProVal === null) {
          delete interestsMeta.pro_sub;
        } else {
          interestsMeta.pro_sub = newProVal;
        }

        const { data: fallbackData, error: fallbackError } = await supabase
          .from(USERS_TABLE)
          .update({
            interests: JSON.stringify(interestsMeta),
            updated_at: new Date().toISOString(),
          })
          .in("phone", phoneVariants)
          .select();

        if (fallbackError) throw fallbackError;

        return res.json({
          success: true,
          pro_sub: newProVal,
          updated: (fallbackData || []).map((u) => ({ ...u, pro_sub: newProVal })),
          fallbackUsed: "interests_json",
        });
      }

      if (directError) throw directError;
    }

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

// Low-level request to the translator. Resolves with the raw IncomingMessage.
function translatorRequest(method, pathname, payload) {
  return new Promise((resolve, reject) => {
    const url = new URL(TRANSLATOR_URL + pathname);
    const client = url.protocol === "https:" ? https : http;
    const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload));
    const headers = {};
    if (body) {
      headers["Content-Type"] = "application/json";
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

async function translatorJson(method, pathname, payload) {
  const upstream = await translatorRequest(method, pathname, payload);
  const chunks = [];
  for await (const chunk of upstream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  return { status: upstream.statusCode || 502, data };
}

// Stream a translator output file to the client.
async function pipeTranslatorFile(name, res, contentDisposition) {
  try {
    const upstream = await translatorRequest("GET", `/files/${encodeURIComponent(name)}`);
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
    if (!supabase) return res.status(503).json({ error: "Database not connected." });
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86400000);
    const ist = new Date(since.getTime() + 330 * 60000); // ref_ids are in India time
    const prefix = ist.toISOString().slice(0, 10).replace(/-/g, "");
    const rows = [];
    const PAGE = 1000;
    for (let from = 0; from < 20000; from += PAGE) {
      const { data, error } = await supabase
        .from(GR_TABLE)
        .select("ref_id,title,gr_date,pdf_link,department_name")
        .gte("ref_id", `${prefix}0000000000`)
        .order("ref_id", { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    res.json({
      success: true,
      days,
      table: GR_TABLE,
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
      if (!supabase) throw new Error("Supabase is not configured on the API.");
      const [users, grs] = await Promise.all([
        supabase.from(USERS_TABLE).select("phone", { count: "exact", head: true }),
        supabase.from(GR_TABLE).select("ref_id", { count: "exact", head: true }),
      ]);
      if (users.error) throw users.error;
      if (grs.error) throw grs.error;
      return { users: users.count ?? 0, grs: grs.count ?? 0, usersTable: USERS_TABLE, grTable: GR_TABLE };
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

// Starts a worker job now (scrape = check for new GRs, cleanup = remove old GRs).
app.post("/api/admin/jobs/:name", verifyAdminSession, async (req, res) => {
  const name = req.params.name;
  if (name !== "scrape" && name !== "cleanup") return res.status(404).json({ error: "Unknown job." });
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

// 3. Dynamic GR Processing & Translation via Gemini
app.post("/api/translation/process", async (req, res) => {
  try {
    const rawCode = (req.body && req.body.gr_code) || SAMPLE_GR_CODE;
    const cleanMatch = String(rawCode).match(/\d{10,20}/);
    if (!cleanMatch) {
      return res.status(400).json({ error: "Invalid GR code. Please enter a valid numerical GR code." });
    }
    const grCode = cleanMatch[0];

    // Resolve or generate a valid UUID for user_id (uuid, Primary, Non-nullable)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    let userId = req.body && req.body.user_id ? String(req.body.user_id).trim() : "";

    if (!userId || !uuidRegex.test(userId)) {
      if (req.body && req.body.phone && supabase) {
        try {
          const digits = extractPhoneDigits(req.body.phone).slice(-10);
          const variants = getPhoneVariants(digits);
          const { data } = await supabase.from(USERS_TABLE).select("id").in("phone", variants).maybeSingle();
          if (data && data.id && uuidRegex.test(data.id)) {
            userId = data.id;
          }
        } catch {}
      }
    }
    if (!userId || !uuidRegex.test(userId)) {
      userId = randomUUID();
    }

    console.log(`[API] Processing GR Code: ${grCode} for User ID: ${userId}...`);
    const { status, data: result } = await translatorJson("POST", "/translate", { gr_code: grCode, user_id: userId });
    if (status !== 200 || !result.success) {
      console.error("Translation processing error:", result.error || status);
      return res.status(status >= 400 && status < 500 ? status : 500)
        .json({ error: result.error || "Failed to process GR." });
    }

    const flowUsed = result.flow_used || "grtext is extractable -> vector DB get glossary -> inject in prompt -> translation";
    const file = (key, fallback) => `/translations/${result[key] || fallback}`;

    console.log(`[API] GR ${grCode} processed successfully. Flow: ${flowUsed}`);
    res.json({
      success: true,
      gr_code: grCode,
      user_id: userId,
      flow_used: flowUsed,
      original_pdf_url: file("original_pdf", `${grCode}.pdf`),
      original_preview_url: file("original_preview", `original_${grCode}_page_1.png`),
      translated_pdf_url: file("translated_pdf", `translated_${grCode}.pdf`),
      translated_preview_url: file("translated_preview", `translated_${grCode}_page_1.png`),
      filename: result.filename || `Maharashtra_GR_${grCode}_Official_English_Translation.pdf`
    });
  } catch (err) {
    const reason = err.message || err.code || "unknown error";
    console.error("Translation processing error:", reason);
    res.status(502).json({ error: "Translator service unavailable: " + reason });
  }
});

// 4. Trigger / Re-run Gemini Translation Pipeline (Legacy/Simulated)
app.post("/api/translation/run", async (req, res) => {
  try {
    const { run_live } = req.body || {};

    if (run_live) {
      const { status, data } = await translatorJson("POST", "/translate-sample");
      if (status !== 200 || !data.success) {
        console.error("Python translation error:", data.error || status);
        return res.status(500).json({ error: "Translation execution failed: " + (data.error || status) });
      }
      res.json({
        success: true,
        message: "Translation executed successfully via Gemini!",
        output: JSON.stringify(data.result || {})
      });
    } else {
      res.json({
        success: true,
        message: "Translation loaded successfully from verified Gemini model output.",
        pdf_url: `/translations/${SAMPLE_TRANSLATED_PDF}`
      });
    }
  } catch (err) {
    res.status(500).json({ error: err.message || "Translation execution error." });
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

// Start Server — bind 0.0.0.0 for Render container networking
app.listen(PORT, "0.0.0.0", () => {
  console.log(`====================================================`);
  console.log(`  Maharashtra GR Portal API Service`);
  console.log(`  Running on: http://0.0.0.0:${PORT}`);
  console.log(`  Supabase Target: ${USERS_TABLE}`);
  console.log(`  Translator: ${TRANSLATOR_URL}`);
  console.log(`  Web app: ${SERVE_WEB ? WEB_DIR : "not served (API only)"}`);
  console.log(`====================================================`);
});
