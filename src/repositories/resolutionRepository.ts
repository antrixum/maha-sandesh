import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadConfig } from "../config/index.js";
import {
  isOlderThanRetentionPeriod,
  parseGovernmentResolutionDate,
} from "../lib/dateUtils.js";
import { getDepartmentCodeFromName } from "../domain/departments.js";
import { createLogger } from "../lib/logger.js";
import { notifyUsersOfNewResolutions } from "../services/resolutionNotifier.js";
import { retryPendingDeliveries } from "../services/pendingNotifications.js";
import { ensureWhatsAppReady } from "../services/whatsappClient.js";
import {
  getCanonicalReferenceId,
  type ScrapedResolution,
} from "../domain/resolution.js";

const log = createLogger("resolutionRepository");

// ── DB row shapes ─────────────────────────────────────────────────────────────

/**
 * Row shape for `gov-res` / `gov-res-staging`.
 * `department_name` is a bigint department code (e.g. 5 for Finance).
 */
export type GovernmentResolutionRecord = {
  ref_id: string;
  title: string | null;
  gr_date: string | null;
  pdf_link: string | null;
  department_name: number | null;
};

/**
 * Row shape for `gov-users` / `gov-users-staging`.
 * - `phone`: bigint primary key
 * - `department_name`: bigint department code
 * - `interests`: pipe-separated codes, e.g. `"01|05|17|"`
 */
export type GovernmentUserRecord = {
  phone: number | null;
  created_at?: string;
  department_name: number | null;
  interests: string | null;
};

type SupabaseConnection = {
  client: SupabaseClient;
  resolutionsTable: string;
  usersTable: string;
  uniqueColumn: string;
  batchSize: number;
  fetchPageSize: number;
  skipExistingPrefetch: boolean;
};

export type RetentionCleanupResult = {
  scanned: number;
  deleted: number;
  unparseable: number;
};

// ── Client ────────────────────────────────────────────────────────────────────

function getSupabaseConnection(): SupabaseConnection | null {
  const supabaseConfig = loadConfig().supabase;
  if (!supabaseConfig) return null;

  return {
    client: createClient(supabaseConfig.url, supabaseConfig.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    resolutionsTable: supabaseConfig.resolutionsTable,
    usersTable: supabaseConfig.usersTable,
    uniqueColumn: supabaseConfig.uniqueColumn,
    batchSize: supabaseConfig.batchSize,
    fetchPageSize: supabaseConfig.fetchPageSize,
    skipExistingPrefetch: supabaseConfig.skipExistingPrefetch,
  };
}

/** Whether Supabase credentials are configured. */
export function isSupabaseConfigured(): boolean {
  return loadConfig().supabase !== null;
}

function logMissingSupabaseConfig(): void {
  const hasUrl = Boolean(
    process.env.SUPABASE_URL?.trim() ||
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  );
  log.warn(
    hasUrl
      ? "Supabase skipped — set SUPABASE_SERVICE_ROLE_KEY"
      : "Supabase skipped — set SUPABASE_URL"
  );
}

// ── Scrape → DB conversion ────────────────────────────────────────────────────

/** Converts one scraped row to a DB payload, or null if ref_id is missing. */
export function toGovernmentResolutionRecord(
  resolution: ScrapedResolution
): GovernmentResolutionRecord | null {
  const referenceId = getCanonicalReferenceId(resolution);
  if (!referenceId) return null;

  return {
    ref_id: referenceId,
    title: resolution.title,
    pdf_link: resolution.pdfLink,
    gr_date: resolution.grDate,
    department_name: getDepartmentCodeFromName(resolution.departmentName),
  };
}

function toGovernmentResolutionRecords(
  resolutions: ScrapedResolution[]
): GovernmentResolutionRecord[] {
  const seenReferenceIds = new Set<string>();
  const records: GovernmentResolutionRecord[] = [];

  for (const resolution of resolutions) {
    const record = toGovernmentResolutionRecord(resolution);
    if (!record || seenReferenceIds.has(record.ref_id)) continue;
    seenReferenceIds.add(record.ref_id);
    records.push(record);
  }

  return records;
}

// ── DB reads ──────────────────────────────────────────────────────────────────

/**
 * Returns reference ids from `referenceIds` that already exist in the DB.
 * Uses one bounded `.in()` query per batch.
 */
export async function findExistingReferenceIds(
  referenceIds: string[]
): Promise<Set<string>> {
  const connection = getSupabaseConnection();
  if (!connection || !referenceIds.length) return new Set();

  const uniqueReferenceIds = [...new Set(referenceIds)];
  const existingReferenceIds = new Set<string>();

  for (
    let index = 0;
    index < uniqueReferenceIds.length;
    index += connection.batchSize
  ) {
    const batch = uniqueReferenceIds.slice(
      index,
      index + connection.batchSize
    );
    const { data, error } = await connection.client
      .from(connection.resolutionsTable)
      .select(connection.uniqueColumn)
      .in(connection.uniqueColumn, batch);
    if (error) throw error;

    for (const row of data ?? []) {
      const value = (row as unknown as Record<string, unknown>)[
        connection.uniqueColumn
      ];
      if (value != null && value !== "") {
        existingReferenceIds.add(String(value));
      }
    }
  }

  return existingReferenceIds;
}

async function fetchAllUsers(
  client: SupabaseClient,
  usersTable: string,
  pageSize: number
): Promise<GovernmentUserRecord[]> {
  const users: GovernmentUserRecord[] = [];
  let offset = 0;

  for (;;) {
    const { data, error } = await client
      .from(usersTable)
      .select("*")
      .order("phone", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;

    users.push(...(data as GovernmentUserRecord[]));
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return users;
}

async function filterNewResolutionRecords(
  client: SupabaseClient,
  table: string,
  uniqueColumn: string,
  records: GovernmentResolutionRecord[],
  batchSize: number
): Promise<GovernmentResolutionRecord[]> {
  const newRecords: GovernmentResolutionRecord[] = [];

  for (let index = 0; index < records.length; index += batchSize) {
    const batch = records.slice(index, index + batchSize);
    const referenceIds = batch.map((record) => record.ref_id);
    const { data, error } = await client
      .from(table)
      .select(uniqueColumn)
      .in(uniqueColumn, referenceIds);
    if (error) throw error;

    const existingReferenceIds = new Set(
      (data ?? []).map((row) =>
        String((row as unknown as Record<string, unknown>)[uniqueColumn])
      )
    );
    newRecords.push(
      ...batch.filter((record) => !existingReferenceIds.has(record.ref_id))
    );
  }

  return newRecords;
}

// ── DB writes ─────────────────────────────────────────────────────────────────

async function upsertResolutionBatches(
  client: SupabaseClient,
  table: string,
  uniqueColumn: string,
  batchSize: number,
  records: GovernmentResolutionRecord[]
): Promise<void> {
  for (let index = 0; index < records.length; index += batchSize) {
    const batch = records.slice(index, index + batchSize);
    const { error } = await client.from(table).upsert(batch, {
      onConflict: uniqueColumn,
      ignoreDuplicates: true,
    });
    if (error) {
      if (error.code === "42501") {
        log.error(
          "RLS blocked write — use SUPABASE_SERVICE_ROLE_KEY, not anon/publishable"
        );
      }
      throw error;
    }
  }
}

async function syncResolutionRecords(
  records: GovernmentResolutionRecord[],
  options: { skipExistenceCheck?: boolean }
): Promise<void> {
  if (!records.length) return;

  const connection = getSupabaseConnection();
  if (!connection) {
    log.warn("Supabase not configured — skipping sync");
    return;
  }

  let users: GovernmentUserRecord[] = [];
  try {
    users = await fetchAllUsers(
      connection.client,
      connection.usersTable,
      connection.fetchPageSize
    );
    log.info(`Loaded ${users.length} user(s) from ${connection.usersTable}`);
  } catch (error) {
    log.warn(
      `Skipped user preload from ${connection.usersTable}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  let recordsToInsert = records;
  if (!options.skipExistenceCheck) {
    recordsToInsert = await filterNewResolutionRecords(
      connection.client,
      connection.resolutionsTable,
      connection.uniqueColumn,
      records,
      connection.batchSize
    );
    log.info(
      `${recordsToInsert.length} new of ${records.length} candidate row(s)`
    );
  }

  try {
    await ensureWhatsAppReady();
    await retryPendingDeliveries();
  } catch (error) {
    log.warn(
      `Skipped pending retries — WhatsApp not ready: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  if (!recordsToInsert.length) {
    log.info("Nothing new to insert");
    return;
  }

  await notifyUsersOfNewResolutions(users, recordsToInsert);
  await upsertResolutionBatches(
    connection.client,
    connection.resolutionsTable,
    connection.uniqueColumn,
    connection.batchSize,
    recordsToInsert
  );
  log.info(
    `Inserted ${recordsToInsert.length} row(s) into ${connection.resolutionsTable}`
  );
}

// ── Cleanup (retention) ───────────────────────────────────────────────────────

/**
 * Deletes resolution rows whose `gr_date` is older than `retentionDays`.
 * `gr_date` is stored as DD-MM-YYYY text, so filtering happens in application code.
 */
export async function deleteExpiredResolutions(
  retentionDays: number = loadConfig().resolutionRetentionDays
): Promise<RetentionCleanupResult> {
  const connection = getSupabaseConnection();
  if (!connection) {
    log.warn("Supabase not configured — skipping resolution cleanup");
    return { scanned: 0, deleted: 0, unparseable: 0 };
  }

  const pageSize = connection.fetchPageSize;
  let offset = 0;
  let scanned = 0;
  let deleted = 0;
  let unparseable = 0;
  const referenceIdsToDelete: string[] = [];

  for (;;) {
    const { data, error } = await connection.client
      .from(connection.resolutionsTable)
      .select("ref_id, gr_date")
      .order("ref_id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;

    for (const row of data as {
      ref_id: string;
      gr_date: string | null;
    }[]) {
      scanned += 1;
      if (parseGovernmentResolutionDate(row.gr_date) == null) {
        unparseable += 1;
        continue;
      }
      if (isOlderThanRetentionPeriod(row.gr_date, retentionDays)) {
        referenceIdsToDelete.push(row.ref_id);
      }
    }

    if (data.length < pageSize) break;
    offset += pageSize;
  }

  for (
    let index = 0;
    index < referenceIdsToDelete.length;
    index += connection.batchSize
  ) {
    const batch = referenceIdsToDelete.slice(
      index,
      index + connection.batchSize
    );
    const { error } = await connection.client
      .from(connection.resolutionsTable)
      .delete()
      .in("ref_id", batch);
    if (error) throw error;
    deleted += batch.length;
  }

  log.info(
    `Cleanup complete: scanned ${scanned}, deleted ${deleted}, unparseable ${unparseable}`
  );

  return { scanned, deleted, unparseable };
}

// ── Public entry points ───────────────────────────────────────────────────────

/**
 * Syncs rows already known to be new (e.g. from incremental scrape).
 * Skips the existence check.
 */
export async function syncNewResolutionRecords(
  records: GovernmentResolutionRecord[]
): Promise<void> {
  if (!getSupabaseConnection()) {
    logMissingSupabaseConfig();
    return;
  }

  const unresolvedDepartmentCount = records.filter(
    (record) => record.department_name == null
  ).length;
  if (unresolvedDepartmentCount > 0) {
    log.info(
      `${unresolvedDepartmentCount} row(s) have no department code match`
    );
  }

  await syncResolutionRecords(records, { skipExistenceCheck: true });
}

/**
 * Converts scraped rows, deduplicates against the database, notifies matches, upserts.
 */
export async function syncScrapedResolutions(
  resolutions: ScrapedResolution[]
): Promise<void> {
  const connection = getSupabaseConnection();
  if (!connection) {
    logMissingSupabaseConfig();
    return;
  }

  const records = toGovernmentResolutionRecords(resolutions);
  const droppedCount = resolutions.length - records.length;
  if (droppedCount > 0) {
    log.info(`Skipped ${droppedCount} row(s) without 18-digit reference id`);
  }
  if (!records.length) return;

  await syncResolutionRecords(records, {
    skipExistenceCheck: connection.skipExistingPrefetch,
  });
}
