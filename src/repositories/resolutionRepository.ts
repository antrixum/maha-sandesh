import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import ws from "ws";
import { loadConfig } from "../config/index.js";
import {
  isOlderThanRetentionPeriod,
  parseGovernmentResolutionDate,
} from "../lib/dateUtils.js";
import { getDepartmentCodeFromName } from "../domain/departments.js";
import { createLogger } from "../lib/logger.js";
import { notifyUsersOfNewResolutions } from "../services/resolutionNotifier.js";
import { isWhatsAppReady } from "../services/whatsappClient.js";
import {
  getCanonicalReferenceId,
  type ScrapedResolution,
} from "../domain/resolution.js";

const log = createLogger("resolutionRepository");

export type GovernmentResolutionRecord = {
  ref_id: string;
  title: string | null;
  gr_date: string | null;
  pdf_link: string | null;
  department_name: number | null;
};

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

function getSupabaseConnection(): SupabaseConnection | null {
  const supabaseConfig = loadConfig().supabase;
  if (!supabaseConfig) return null;

  return {
    client: createClient(supabaseConfig.url, supabaseConfig.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { WebSocket: ws } as any,
      realtime: { transport: ws as any },
    }),
    resolutionsTable: supabaseConfig.resolutionsTable,
    usersTable: supabaseConfig.usersTable,
    uniqueColumn: supabaseConfig.uniqueColumn,
    batchSize: supabaseConfig.batchSize,
    fetchPageSize: supabaseConfig.fetchPageSize,
    skipExistingPrefetch: supabaseConfig.skipExistingPrefetch,
  };
}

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

function wrapSupabaseError(error: unknown, context: string): Error {
  if (error instanceof Error) return error;
  if (typeof error === "object" && error !== null) {
    const obj = error as Record<string, unknown>;
    const code = obj.code ? `[${obj.code}] ` : "";
    const msg = obj.message || obj.error_description || obj.error || "Unknown Supabase error";
    const details = obj.details ? ` (Details: ${String(obj.details)})` : "";
    const hint = obj.hint ? ` (Hint: ${String(obj.hint)})` : "";
    const err = new Error(`${context}: ${code}${msg}${details}${hint}`);
    Object.assign(err, obj);
    return err;
  }
  return new Error(`${context}: ${String(error)}`);
}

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
    if (error) {
      throw wrapSupabaseError(
        error,
        `Failed to query existing reference IDs from ${connection.resolutionsTable}`
      );
    }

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
      .select("phone, department_name, interests")
      .order("phone", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) {
      throw wrapSupabaseError(error, `Failed to fetch users from ${usersTable}`);
    }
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
    if (error) {
      throw wrapSupabaseError(
        error,
        `Failed to filter existing records in ${table}`
      );
    }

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

async function upsertResolutionBatches(
  client: SupabaseClient,
  table: string,
  uniqueColumn: string,
  batchSize: number,
  records: GovernmentResolutionRecord[]
): Promise<void> {
  for (let index = 0; index < records.length; index += batchSize) {
    const batch = records.slice(index, index + batchSize);
    log.info(`Upserting batch ${Math.floor(index / batchSize) + 1} (${batch.length} rows)`);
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
      log.error(`Supabase upsert error: code=${error.code} message=${error.message}`);
      throw wrapSupabaseError(
        error,
        `Failed to upsert resolution batch into ${table}`
      );
    }
  }
}

async function syncResolutionRecords(
  records: GovernmentResolutionRecord[]
): Promise<number> {
  if (!records.length) return 0;

  const connection = getSupabaseConnection();
  if (!connection) {
    log.warn("Supabase not configured — skipping sync");
    return 0;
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

  const recordsToInsert = await filterNewResolutionRecords(
    connection.client,
    connection.resolutionsTable,
    connection.uniqueColumn,
    records,
    connection.batchSize
  );
  log.info(
    `${recordsToInsert.length} new of ${records.length} candidate row(s)`
  );

  if (!recordsToInsert.length) {
    log.info("Nothing new to insert");
    return 0;
  }

  if (!isWhatsAppReady()) {
    log.warn(
      "WhatsApp is not ready — aborting database insertion so these GRs can be retried later."
    );
    return 0;
  }
  log.info("WhatsApp ready gate passed — proceeding with DB insert");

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

  await notifyUsersOfNewResolutions(users, recordsToInsert);
  return recordsToInsert.length;
}

export async function deleteExpiredResolutions(
  retentionDays: number = loadConfig().resolutionRetentionDays
): Promise<RetentionCleanupResult> {
  const connection = getSupabaseConnection();
  if (!connection) {
    log.warn("Supabase not configured — skipping resolution cleanup");
    return { scanned: 0, deleted: 0, unparseable: 0 };
  }

  const pageSize = connection.fetchPageSize;
  const uniqueCol = connection.uniqueColumn;
  let offset = 0;
  let scanned = 0;
  let deleted = 0;
  let unparseable = 0;
  const referenceIdsToDelete: string[] = [];

  for (;;) {
    const { data, error } = await connection.client
      .from(connection.resolutionsTable)
      .select(`${uniqueCol}, gr_date` as any)
      .order(uniqueCol, { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) {
      if ((error as any).code === "42P01") {
        log.error(`Table "${connection.resolutionsTable}" does not exist in Supabase.`);
      }
      throw wrapSupabaseError(
        error,
        `Failed to scan resolutions for retention cleanup from ${connection.resolutionsTable}`
      );
    }
    if (!data?.length) break;

    for (const row of (data as unknown as Record<string, unknown>[])) {
      scanned += 1;
      const refId = row[uniqueCol];
      const grDate = typeof row.gr_date === "string" ? row.gr_date : null;
      if (refId == null || String(refId).trim() === "") continue;

      if (parseGovernmentResolutionDate(grDate) == null) {
        unparseable += 1;
        continue;
      }
      if (isOlderThanRetentionPeriod(grDate, retentionDays)) {
        referenceIdsToDelete.push(String(refId));
      }
    }

    if (data.length < pageSize) break;
    offset += pageSize;
  }

  // Use a safe batch size (max 100) for URL query-string based delete (.in(...)) to avoid HTTP 414 URI Too Long
  const deleteBatchSize = Math.min(connection.batchSize, 100);
  for (
    let index = 0;
    index < referenceIdsToDelete.length;
    index += deleteBatchSize
  ) {
    const batch = referenceIdsToDelete.slice(
      index,
      index + deleteBatchSize
    );
    const { error } = await connection.client
      .from(connection.resolutionsTable)
      .delete()
      .in(uniqueCol, batch);
    if (error) {
      if ((error as any).code === "42501") {
        log.error(
          `RLS blocked delete on ${connection.resolutionsTable} — check DELETE policies or ensure SUPABASE_SERVICE_ROLE_KEY has delete permissions`
        );
      } else if ((error as any).code === "23503") {
        log.error(
          `Foreign key constraint prevented deleting expired resolutions from ${connection.resolutionsTable}`
        );
      }
      throw wrapSupabaseError(
        error,
        `Failed to delete expired resolutions from ${connection.resolutionsTable}`
      );
    }
    deleted += batch.length;
  }

  log.info(
    `Cleanup complete: scanned ${scanned}, deleted ${deleted}, unparseable ${unparseable}`
  );

  return { scanned, deleted, unparseable };
}

export async function syncNewResolutionRecords(
  records: GovernmentResolutionRecord[]
): Promise<number> {
  if (!getSupabaseConnection()) {
    logMissingSupabaseConfig();
    return 0;
  }

  const unresolvedDepartmentCount = records.filter(
    (record) => record.department_name == null
  ).length;
  if (unresolvedDepartmentCount > 0) {
    log.info(
      `${unresolvedDepartmentCount} row(s) have no department code match`
    );
  }

  return await syncResolutionRecords(records);
}

export async function syncScrapedResolutions(
  resolutions: ScrapedResolution[]
): Promise<number> {
  const connection = getSupabaseConnection();
  if (!connection) {
    logMissingSupabaseConfig();
    return 0;
  }

  const records = toGovernmentResolutionRecords(resolutions);
  const droppedCount = resolutions.length - records.length;
  if (droppedCount > 0) {
    log.info(`Skipped ${droppedCount} row(s) without 18-digit reference id`);
  }
  if (!records.length) return 0;

  return await syncResolutionRecords(records);
}
