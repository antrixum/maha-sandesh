// Shared by the flow tests: a fresh schema in TEST_DATABASE_URL (a throwaway Postgres:
// its public schema is DROPPED), server.js started on a random port with the given env,
// and small HTTP helpers. Run the tests one file at a time (npm test does).
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { hashPassword } from "../auth.js";

export const DB = process.env.TEST_DATABASE_URL;
export const skip = DB ? false : "set TEST_DATABASE_URL to a throwaway Postgres to run";
const here = path.dirname(fileURLToPath(import.meta.url));

export async function freshSchema() {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await client.end();
}

export async function sql(text, params) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    return (await client.query(text, params)).rows;
  } finally {
    await client.end();
  }
}

/** A profile with a password whose number is not confirmed yet, put in the database directly: only admins make profiles. */
export async function addProfile(phone, password) {
  await sql("INSERT INTO users (phone, first_name, last_name, full_name, password_hash, password_set_at) VALUES ($1, 'Test', 'User', 'Test User', $2, now())",
    [`91${phone}`, await hashPassword(password)]);
}

/** Starts the API; returns { base, stop }. */
// A port the OS says is free: a random one can fall in a range Windows reserves (Hyper-V),
// and then the API cannot listen and a whole test file fails.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

export async function startApi(env) {
  const port = await freePort();
  const api = spawn(process.execPath, [path.join(here, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATABASE_URL: DB, SERVE_FRONTENDS: "false", USER_SESSION_SECRET: "test-secret", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  api.stderr.on("data", (d) => (log += d));
  api.stdout.on("data", (d) => (log += d));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`API did not start:\n${log}`)), 30000);
    api.stdout.on("data", (d) => {
      if (String(d).includes("Running on")) { clearTimeout(timer); resolve(); }
    });
    api.on("exit", (c) => reject(new Error(`API exited ${c}:\n${log}`)));
  });
  return { base: `http://127.0.0.1:${port}`, stop: () => api.kill(), log: () => log };
}

let ipCounter = 0;
export function caller(getBase) {
  return async function call(method, url, { body, token, ip, raw, headers: extra } = {}) {
    const headers = { "X-Forwarded-For": ip || `10.1.0.${++ipCounter % 250}`, ...extra };
    if (body !== undefined && !raw) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(getBase() + url, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const type = res.headers.get("content-type") || "";
    if (type.includes("ndjson")) {
      const text = await res.text();
      return { status: res.status, events: text.split("\n").filter(Boolean).map((l) => JSON.parse(l)), headers: res.headers };
    }
    return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
  };
}
