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

// ── Utilities ─────────────────────────────────────────────────────────────────

/** Stable lexicographic sort for 18-digit ref strings. */
function sortRefNums(ids: string[]): string[] {
  return [...ids].sort((a, b) => {
    if (a.length !== b.length) return a.length - b.length;
    return a.localeCompare(b, undefined, { numeric: true });
  });
}

// ── Scrape → DB conversion ────────────────────────────────────────────────────

/**
 * Converts scraped rows to DB insert payloads.
 * The scraped `departmentName` string is resolved to a bigint code via the
 * departments map; rows whose name cannot be resolved get `department_name: null`.
 */
function rowsToGovResRows(rows: ResolutionRow[]): GovResRow[] {
  const seen = new Set<string>();
  const out: GovResRow[] = [];
  for (const r of rows) {
    const ref = canonicalRefNum(r);
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    out.push({
      ref_id: ref,
      title: r.title,
      pdf_link: r.pdfLink,
      gr_date: r.grDate,
      department_name: deptNameToCode(r.departmentName),
    });
  }
  return out;
}

// ── DB reads ──────────────────────────────────────────────────────────────────

/**
 * Paginates the PK column to build a complete set of stored ref IDs.
 * Keeps memory bounded for large tables; used for deduplication before insert.
 */
async function fetchExistingRefIds(
  sb: SupabaseClient,
  table: string,
  column: string,
  pageSize: number
): Promise<Set<string>> {
  const set = new Set<string>();
  let offset = 0;
  for (;;) {
    const { data, error } = await sb
      .from(table)
      .select(column)
      .order(column, { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;
    for (const row of data) {
      const v = (row as unknown as Record<string, unknown>)[column];
      if (v == null || v === "") continue;
      set.add(String(v));
    }
    if (data.length < pageSize) break;
    offset += pageSize;
  }
  return set;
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

// ── Public entry point ────────────────────────────────────────────────────────

/**
 * Converts scraped rows to DB payloads, deduplicates against the existing DB
 * state, reports user ↔ GR matches, then upserts the new rows.
 *
 * Department names are resolved to bigint codes using the departments map.
 * All configuration is read from environment variables (see `.env.example`).
 */
export async function syncScrapedRowsToSupabase(
  rows: ResolutionRow[]
): Promise<void> {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim();
  const table = process.env.SUPABASE_GOVT_RES_TABLE?.trim() || "gov-res";
  const usersTable =
    process.env.SUPABASE_GOV_USERS_TABLE?.trim() || "gov-users";
  const onConflict =
    process.env.SUPABASE_RESOLUTION_UNIQUE_COL?.trim() || "ref_id";
  const skipPrefetch =
    process.env.SUPABASE_SKIP_EXISTING_PREFETCH === "1" ||
    process.env.SUPABASE_SKIP_EXISTING_PREFETCH === "true";

  if (!url || !key) {
    console.log(
      url
        ? "Supabase: skipped — set SUPABASE_SERVICE_ROLE_KEY (Dashboard → API → service_role)."
        : "Supabase: skipped — set SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL."
    );
    return;
  }

  const payloads = rowsToGovResRows(rows);
  const dropped = rows.length - payloads.length;
  if (dropped > 0) {
    console.log(`Supabase: skipped ${dropped} row(s) — no 18-digit ref_id`);
  }
  if (!payloads.length) return;

  const unresolved = payloads.filter((p) => p.department_name == null).length;
  if (unresolved > 0) {
    console.log(
      `Supabase: ${unresolved} row(s) have no department code match — stored with department_name=null`
    );
  }

  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const batchSize = Number(process.env.SUPABASE_BATCH_SIZE || 500) || 500;
  const fetchPageSize =
    Number(process.env.SUPABASE_PREFETCH_PAGE_SIZE || 1000) || 1000;

  const extractedRefSorted = sortRefNums([
    ...new Set(payloads.map((p) => p.ref_id)),
  ]);

  const dbRefIds = await fetchExistingRefIds(
    sb,
    table,
    onConflict,
    fetchPageSize
  );
  const dbRefSorted = sortRefNums([...dbRefIds]);

  console.log(
    `Supabase: ref_id in DB (${dbRefSorted.length}):`,
    JSON.stringify(dbRefSorted)
  );
  console.log(
    `Supabase: ref_id this scrape (${extractedRefSorted.length}):`,
    JSON.stringify(extractedRefSorted)
  );

  let toSend = payloads;
  if (!skipPrefetch) {
    const alreadyPresent = payloads.filter((p) =>
      dbRefIds.has(p.ref_id)
    ).length;
    toSend = payloads.filter((p) => !dbRefIds.has(p.ref_id));
    console.log(
      `Supabase: DB has ${dbRefIds.size} ref_id(s); scrape has ${payloads.length} row(s); ` +
        `${alreadyPresent} already stored; ${toSend.length} new`
    );
  }

  let govUsers: GovUserRow[] = [];
  try {
    govUsers = await fetchAllGovUsers(sb, usersTable, fetchPageSize);
    console.log(
      `Supabase: loaded ${govUsers.length} user profile(s) from "${usersTable}"`
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `Supabase: skipped user preload from "${usersTable}" — ${msg} ` +
        `(optional; set SUPABASE_GOV_USERS_TABLE if needed)`
    );
  }

  if (!toSend.length) {
    console.log("Supabase: nothing new to insert.");
    return;
  }

  await reportMatchesForNewGrs(govUsers, toSend);

  await upsertGovResBatches(sb, table, onConflict, batchSize, toSend);
  console.log(
    skipPrefetch
      ? `Supabase: upserted ${toSend.length} row(s) → ${table} ` +
          `(prefetch off; remove SUPABASE_SKIP_EXISTING_PREFETCH for DB vs new counts)`
      : `Supabase: inserted ${toSend.length} new row(s) → ${table} (batches of ${batchSize})`
  );
}
