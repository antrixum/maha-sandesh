// v2's own Postgres (DATABASE_URL). Tables: db/migrations/*.sql, applied by migrate().
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

// int8 (counts) as a JS number: our counts never reach 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

const DATABASE_URL = (process.env.DATABASE_URL || "").trim();

export const pool = DATABASE_URL
  ? new pg.Pool({ connectionString: DATABASE_URL, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 })
  : null;

// A dropped idle connection must not crash the API; the pool opens a new one.
pool?.on("error", (err) => console.error("Postgres pool error:", err.message));

export const dbReady = Boolean(pool);

export async function query(text, params) {
  if (!pool) throw new Error("DATABASE_URL is not set.");
  const { rows } = await pool.query(text, params);
  return rows;
}

/** Runs `work(query)` in one transaction: all of it is saved, or none of it. */
export async function transaction(work) {
  if (!pool) throw new Error("DATABASE_URL is not set.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(async (text, params) => (await client.query(text, params)).rows);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Applies each db/migrations/NNN_name.sql once, in name order, each in its own
// transaction. An advisory lock keeps two starting containers from racing.
export async function migrate(dir) {
  if (!pool) return [];
  const files = fs.readdirSync(dir).filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f)).sort();
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query("SELECT pg_advisory_lock(727274)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727274)").catch(() => {});
    client.release();
  }
  return applied;
}
