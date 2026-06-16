import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { canonicalRefNum, type ResolutionRow } from "./types.js";
import { deptNameToCode } from "./departments.js";
import { reportMatchesForNewGrs } from "./matcher.js";

// ── DB row shapes ─────────────────────────────────────────────────────────────

/**
 * Row shape for `public."gov-res"`.
 * `department_name` is stored as a bigint department code (e.g. 5 for Finance).
 * Supabase JS returns Postgres bigint as JS `number` for values in safe-integer range.
 */
export type GovResRow = {
  ref_id: string;
  title: string | null;
  gr_date: string | null;
  pdf_link: string | null;
  department_name: number | null;
};

/**
 * Row shape for `public."gov-users"`.
 * - `phone`: bigint PK — either auto-generated identity or the user's phone number.
 * - `department_name`: bigint department code (e.g. 5 for Finance).
 * - `interests`: pipe-separated department codes, e.g. `"01|05|17|"`.
 */
export type GovUserRow = {
  phone: number | null;
  created_at?: string;
  department_name: number | null;
  interests: string | null;
};

type SupabaseConfig = {
  url: string;
  key: string;
  table: string;
  usersTable: string;
  onConflict: string;
  batchSize: number;
  fetchPageSize: number;
};

// ── Config / client ───────────────────────────────────────────────────────────

function readSupabaseConfig(): SupabaseConfig | null {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) return null;

  return {
    url,
    key,
    table: process.env.SUPABASE_GOVT_RES_TABLE?.trim() || "gov-res",
    usersTable: process.env.SUPABASE_GOV_USERS_TABLE?.trim() || "gov-users",
    onConflict: process.env.SUPABASE_RESOLUTION_UNIQUE_COL?.trim() || "ref_id",
    batchSize: Number(process.env.SUPABASE_BATCH_SIZE || 500) || 500,
    fetchPageSize:
      Number(process.env.SUPABASE_PREFETCH_PAGE_SIZE || 1000) || 1000,
  };
}

function createSupabaseClient(cfg: SupabaseConfig): SupabaseClient {
  return createClient(cfg.url, cfg.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function logSupabaseSkipped(missing: "url" | "key"): void {
  console.log(
    missing === "url"
      ? "Supabase: skipped — set SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL."
      : "Supabase: skipped — set SUPABASE_SERVICE_ROLE_KEY (Dashboard → API → service_role)."
  );
}

/** Whether Supabase env is set (used by scraper early-stop). */
export function readSupabaseConfigForScrape(): boolean {
  return readSupabaseConfig() !== null;
}

// ── Scrape → DB conversion ────────────────────────────────────────────────────

/** Converts one scraped row to a DB payload, or null if ref_id is missing. */
export function resolutionToGovResRow(row: ResolutionRow): GovResRow | null {
  const ref = canonicalRefNum(row);
  if (!ref) return null;
  return {
    ref_id: ref,
    title: row.title,
    pdf_link: row.pdfLink,
    gr_date: row.grDate,
    department_name: deptNameToCode(row.departmentName),
  };
}

function rowsToGovResRows(rows: ResolutionRow[]): GovResRow[] {
  const seen = new Set<string>();
  const out: GovResRow[] = [];
  for (const r of rows) {
    const payload = resolutionToGovResRow(r);
    if (!payload || seen.has(payload.ref_id)) continue;
    seen.add(payload.ref_id);
    out.push(payload);
  }
  return out;
}

// ── DB reads ──────────────────────────────────────────────────────────────────

/**
 * Returns ref_ids from `refs` that already exist in the DB.
 * One bounded `.in()` query per batch — safe for per-page early-stop checks.
 */
export async function findExistingRefIds(refs: string[]): Promise<Set<string>> {
  const cfg = readSupabaseConfig();
  if (!cfg || !refs.length) return new Set();

  const sb = createSupabaseClient(cfg);
  const unique = [...new Set(refs)];
  const existing = new Set<string>();

  for (let i = 0; i < unique.length; i += cfg.batchSize) {
    const batch = unique.slice(i, i + cfg.batchSize);
    const { data, error } = await sb
      .from(cfg.table)
      .select(cfg.onConflict)
      .in(cfg.onConflict, batch);
    if (error) throw error;
    for (const row of data ?? []) {
      const v = (row as unknown as Record<string, unknown>)[cfg.onConflict];
      if (v != null && v !== "") existing.add(String(v));
    }
  }

  return existing;
}

async function fetchAllGovUsers(
  sb: SupabaseClient,
  usersTable: string,
  pageSize: number
): Promise<GovUserRow[]> {
  const out: GovUserRow[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await sb
      .from(usersTable)
      .select("*")
      .order("phone", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;
    out.push(...(data as GovUserRow[]));
    if (data.length < pageSize) break;
    offset += pageSize;
  }
  return out;
}

/** Checks existence in bounded batches — avoids loading every ref_id into RAM. */
async function filterRowsNotInDb(
  sb: SupabaseClient,
  table: string,
  column: string,
  rows: GovResRow[],
  batchSize: number
): Promise<GovResRow[]> {
  const out: GovResRow[] = [];
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const refs = batch.map((r) => r.ref_id);
    const { data, error } = await sb
      .from(table)
      .select(column)
      .in(column, refs);
    if (error) throw error;
    const existing = new Set(
      (data ?? []).map((row) =>
        String((row as unknown as Record<string, unknown>)[column])
      )
    );
    out.push(...batch.filter((r) => !existing.has(r.ref_id)));
  }
  return out;
}

// ── DB writes ─────────────────────────────────────────────────────────────────

async function upsertGovResBatches(
  sb: SupabaseClient,
  table: string,
  onConflict: string,
  batchSize: number,
  rows: GovResRow[]
): Promise<void> {
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const { error } = await sb.from(table).upsert(batch, {
      onConflict,
      ignoreDuplicates: true,
    });
    if (error) {
      if (error.code === "42501") {
        console.error(
          "RLS blocked write — use SUPABASE_SERVICE_ROLE_KEY, not anon/publishable."
        );
      }
      throw error;
    }
  }
}

async function syncGovResRows(
  cfg: SupabaseConfig,
  rows: GovResRow[],
  opts: { skipExistenceCheck?: boolean }
): Promise<void> {
  if (!rows.length) return;

  const sb = createSupabaseClient(cfg);

  let govUsers: GovUserRow[] = [];
  try {
    govUsers = await fetchAllGovUsers(sb, cfg.usersTable, cfg.fetchPageSize);
    console.log(
      `Supabase: loaded ${govUsers.length} user profile(s) from "${cfg.usersTable}"`
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `Supabase: skipped user preload from "${cfg.usersTable}" — ${msg} ` +
        `(optional; set SUPABASE_GOV_USERS_TABLE if needed)`
    );
  }

  let toSend = rows;
  if (!opts.skipExistenceCheck) {
    toSend = await filterRowsNotInDb(
      sb,
      cfg.table,
      cfg.onConflict,
      rows,
      cfg.batchSize
    );
    console.log(
      `Supabase: ${rows.length} candidate row(s); ${toSend.length} new after DB check`
    );
  }

  if (!toSend.length) {
    console.log("Supabase: nothing new to insert.");
    return;
  }

  await reportMatchesForNewGrs(govUsers, toSend);
  await upsertGovResBatches(
    sb,
    cfg.table,
    cfg.onConflict,
    cfg.batchSize,
    toSend
  );
  console.log(
    `Supabase: inserted ${toSend.length} new row(s) → ${cfg.table} (batches of ${cfg.batchSize})`
  );
}

// ── Public entry points ───────────────────────────────────────────────────────

/**
 * Sync rows that are already known to be new (e.g. from incremental scrape).
 * Skips loading the full ref_id set from the DB.
 */
export async function syncNewGovResRows(rows: GovResRow[]): Promise<void> {
  const cfg = readSupabaseConfig();
  if (!cfg) {
    const hasUrl = Boolean(
      process.env.SUPABASE_URL?.trim() ||
        process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
    );
    logSupabaseSkipped(hasUrl ? "key" : "url");
    return;
  }

  const unresolved = rows.filter((p) => p.department_name == null).length;
  if (unresolved > 0) {
    console.log(
      `Supabase: ${unresolved} row(s) have no department code match — stored with department_name=null`
    );
  }

  await syncGovResRows(cfg, rows, { skipExistenceCheck: true });
}

/**
 * Converts scraped rows to DB payloads, deduplicates against the existing DB
 * state in bounded batches, reports user ↔ GR matches, then upserts new rows.
 *
 * Use for `--sync-only` or when early-stop scraping is disabled.
 */
export async function syncScrapedRowsToSupabase(
  rows: ResolutionRow[]
): Promise<void> {
  const cfg = readSupabaseConfig();
  if (!cfg) {
    logSupabaseSkipped(
      process.env.SUPABASE_URL?.trim() ||
        process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
        ? "key"
        : "url"
    );
    return;
  }

  const payloads = rowsToGovResRows(rows);
  const dropped = rows.length - payloads.length;
  if (dropped > 0) {
    console.log(`Supabase: skipped ${dropped} row(s) — no 18-digit ref_id`);
  }
  if (!payloads.length) return;

  const skipPrefetch =
    process.env.SUPABASE_SKIP_EXISTING_PREFETCH === "1" ||
    process.env.SUPABASE_SKIP_EXISTING_PREFETCH === "true";

  await syncGovResRows(cfg, payloads, {
    skipExistenceCheck: skipPrefetch,
  });
}
