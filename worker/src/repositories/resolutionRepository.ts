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
import { isAlertSenderReady } from "../services/messageSender.js";
import {
  getCanonicalReferenceId,
  type ScrapedResolution,
  type GRClassification,
} from "../domain/resolution.js";

const log = createLogger("resolutionRepository");

export type GovernmentResolutionRecord = {
  ref_id: string;
  title: string | null;
  gr_date: string | null;
  pdf_link: string | null;
  department_name: number | null;
  classification?: GRClassification | null;
};

export type GovernmentUserRecord = {
  id?: string | null;
  phone: string | number | null;
  first_name?: string | null;
  last_name?: string | null;
  dob?: string | null;
  password?: string | null;
  full_name?: string | null;
  role_preset?: string | null;
  preferred_departments?: number[] | null;
  preferred_intents?: string[] | null;
  preferred_audiences?: string[] | null;
  preferred_regions?: string[] | null;
  preferred_divisions?: string[] | null;
  preferred_districts?: string[] | null;
  preferred_beneficiaries?: string[] | null;
  exclude_amendments?: boolean | null;
  is_active?: boolean | null;
  department_name?: number | null;
  department_intents?: Record<string, string[]> | null;
  interests?: string | null;
  created_at?: string;
  updated_at?: string;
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
    classification: resolution.classification ?? null,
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
      .select("*")
      .order("created_at", { ascending: false })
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
    const dbPayload = batch.map((r) => ({
      ref_id: r.ref_id,
      title: r.title,
      gr_date: r.gr_date,
      pdf_link: r.pdf_link,
      department_name: r.department_name,
    }));
    const { error } = await client.from(table).upsert(dbPayload, {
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

  if (!isAlertSenderReady()) {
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
  // Anything that is not a positive number of days keeps every GR.
  if (!(retentionDays > 0)) {
    log.info("GR retention is off (GR_RETENTION_DAYS=0): every GR is kept");
    return { scanned: 0, deleted: 0, unparseable: 0 };
  }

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

export function normalizeUserPhone(phone: string | number | null | undefined): string | null {
  if (phone == null) return null;
  const digits = String(phone).replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits;
}

export function formatDobForPassword(dob: string): string {
  if (!dob) return "";
  // If format is YYYY-MM-DD
  const ymdMatch = dob.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    return `${d}${m}${y}`; // DDMMYYYY
  }
  // If format is DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = dob.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${d}${m}${y}`;
  }
  // Fallback: extract digits
  return dob.replace(/\D/g, "");
}

export function generateUserPassword(dob: string, firstName: string): string {
  const cleanDob = formatDobForPassword(dob);
  const cleanFirstName = (firstName || "").trim().replace(/\s+/g, "");
  return `${cleanDob}${cleanFirstName}`;
}

export function hydrateUserRecord(record: any): GovernmentUserRecord | null {
  if (!record) return null;
  const hydrated: GovernmentUserRecord = { ...record };
  if (record.interests) {
    try {
      const parsed = typeof record.interests === "string" ? JSON.parse(record.interests) : record.interests;
      if (typeof parsed === "object" && parsed !== null) {
        if (!hydrated.first_name && parsed.first_name) hydrated.first_name = parsed.first_name;
        if (!hydrated.last_name && parsed.last_name) hydrated.last_name = parsed.last_name;
        if (!hydrated.dob && parsed.dob) hydrated.dob = parsed.dob;
        if (!hydrated.password && parsed.password) hydrated.password = parsed.password;
        if (!hydrated.department_intents && parsed.department_intents) hydrated.department_intents = parsed.department_intents;
      }
    } catch {
      // not JSON string, ignore
    }
  }

  // Ensure password is reconstructed if missing but dob + first_name present
  if (!hydrated.password && hydrated.dob && hydrated.first_name) {
    hydrated.password = generateUserPassword(hydrated.dob, hydrated.first_name);
  }

  return hydrated;
}

export async function getUserByPhone(phone: string | number): Promise<GovernmentUserRecord | null> {
  const connection = getSupabaseConnection();
  if (!connection) {
    logMissingSupabaseConfig();
    return null;
  }

  const normalized = normalizeUserPhone(phone);
  if (!normalized) return null;

  const { data, error } = await connection.client
    .from(connection.usersTable)
    .select("*")
    .eq("phone", normalized)
    .maybeSingle();

  if (error) {
    throw wrapSupabaseError(error, `Failed to fetch user by phone from ${connection.usersTable}`);
  }

  return hydrateUserRecord(data);
}

export async function upsertUserPreferences(
  user: Partial<GovernmentUserRecord> & { phone: string | number }
): Promise<GovernmentUserRecord> {
  const connection = getSupabaseConnection();
  if (!connection) {
    throw new Error("Supabase is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  }

  const normalizedPhone = normalizeUserPhone(user.phone);
  if (!normalizedPhone) {
    throw new Error("Invalid phone number provided");
  }

  // Calculate full name & password, preserving existing values if not passed
  let firstName = user.first_name?.trim() || "";
  let lastName = user.last_name?.trim() || "";
  let dob = user.dob?.trim() || "";
  let password = user.password || (dob && firstName ? generateUserPassword(dob, firstName) : null);

  if (!firstName || !dob || !password) {
    try {
      const existing = await getUserByPhone(normalizedPhone);
      if (existing) {
        if (!firstName && existing.first_name) firstName = existing.first_name;
        if (!lastName && existing.last_name) lastName = existing.last_name;
        if (!dob && existing.dob) dob = existing.dob;
        if (!password && existing.password) password = existing.password;
      }
    } catch {
      // ignore
    }
  }

  if (!password && dob && firstName) {
    password = generateUserPassword(dob, firstName);
  }

  const fullName = user.full_name?.trim() || `${firstName} ${lastName}`.trim() || null;

  const authMeta = {
    first_name: firstName || null,
    last_name: lastName || null,
    dob: dob || null,
    password: password || null,
  };

  const payload: Record<string, any> = {
    phone: normalizedPhone,
    full_name: fullName,
    role_preset: user.role_preset || "CUSTOM",
    preferred_departments: Array.isArray(user.preferred_departments) ? user.preferred_departments : [],
    preferred_intents: Array.isArray(user.preferred_intents) ? user.preferred_intents : [],
    preferred_audiences: Array.isArray(user.preferred_audiences) ? user.preferred_audiences : [],
    preferred_regions: Array.isArray(user.preferred_regions) ? user.preferred_regions : [],
    preferred_divisions: Array.isArray(user.preferred_divisions) ? user.preferred_divisions : [],
    preferred_districts: Array.isArray(user.preferred_districts) ? user.preferred_districts : [],
    preferred_beneficiaries: Array.isArray(user.preferred_beneficiaries) ? user.preferred_beneficiaries : [],
    exclude_amendments: user.exclude_amendments ?? true,
    is_active: user.is_active ?? true,
    interests: JSON.stringify(authMeta),
    updated_at: new Date().toISOString(),
  };

  if (user.department_name !== undefined) payload.department_name = user.department_name;

  // First try saving with dedicated auth columns in case the user added them via ALTER TABLE
  const extendedPayload = {
    ...payload,
    first_name: firstName || null,
    last_name: lastName || null,
    dob: dob || null,
    password: password || null,
  };

  let { data, error } = await connection.client
    .from(connection.usersTable)
    .upsert(extendedPayload, { onConflict: "phone" })
    .select()
    .single();

  // If column does not exist (PGRST204), fall back to standard payload with interests JSON
  if (error && error.code === "PGRST204") {
    const fallback = await connection.client
      .from(connection.usersTable)
      .upsert(payload, { onConflict: "phone" })
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) {
    log.error(`Supabase user upsert error: code=${error.code} message=${error.message}`);
    throw wrapSupabaseError(error, `Failed to upsert user into ${connection.usersTable}`);
  }

  log.info(`Saved preferences for user ${normalizedPhone} in ${connection.usersTable}`);
  return hydrateUserRecord(data) as GovernmentUserRecord;
}

export async function deleteUserByPhone(phone: string | number): Promise<boolean> {
  const connection = getSupabaseConnection();
  if (!connection) {
    logMissingSupabaseConfig();
    return false;
  }

  const normalized = normalizeUserPhone(phone);
  if (!normalized) return false;

  const { error } = await connection.client
    .from(connection.usersTable)
    .delete()
    .eq("phone", normalized);

  if (error) {
    throw wrapSupabaseError(error, `Failed to delete user ${normalized} from ${connection.usersTable}`);
  }

  log.info(`Deleted user ${normalized} from ${connection.usersTable}`);
  return true;
}
