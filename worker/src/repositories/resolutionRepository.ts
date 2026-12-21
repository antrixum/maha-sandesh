import pg from "pg";
import { DB_TABLES, loadConfig } from "../config/index.js";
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
const { resolutions: GR_TABLE, users: USERS_TABLE } = DB_TABLES;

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
  pro_sub?: number | null;
  created_at?: string;
  updated_at?: string;
};

export type RetentionCleanupResult = {
  scanned: number;
  deleted: number;
  unparseable: number;
};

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

let pool: pg.Pool | null = null;

/** One pool for the process; null when DATABASE_URL is not set. */
function getPool(): pg.Pool | null {
  const database = loadConfig().database;
  if (!database) return null;
  if (!pool) {
    pool = new pg.Pool({ connectionString: database.url, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
    // A dropped idle connection must not crash the worker; the pool opens a new one.
    pool.on("error", (err) => log.error(`Postgres pool error: ${err.message}`));
  }
  return pool;
}

export function isDatabaseConfigured(): boolean {
  return loadConfig().database !== null;
}

function logMissingDatabaseConfig(): void {
  log.warn("Database skipped — set DATABASE_URL");
}

function wrapDatabaseError(error: unknown, context: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code;
  const err = new Error(`${context}: ${code ? `[${code}] ` : ""}${message}`);
  if (code) Object.assign(err, { code });
  return err;
}

/** The reference ids in the list that are already stored. */
async function selectExistingReferenceIds(db: pg.Pool, referenceIds: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  const batchSize = loadConfig().database?.batchSize ?? 500;
  for (let index = 0; index < referenceIds.length; index += batchSize) {
    const batch = referenceIds.slice(index, index + batchSize);
    const { rows } = await db.query<{ ref_id: string }>(
      `SELECT ref_id FROM ${GR_TABLE} WHERE ref_id = ANY($1::text[])`,
      [batch]
    );
    for (const row of rows) existing.add(row.ref_id);
  }
  return existing;
}

export async function findExistingReferenceIds(
  referenceIds: string[]
): Promise<Set<string>> {
  const db = getPool();
  if (!db || !referenceIds.length) return new Set();
  try {
    return await selectExistingReferenceIds(db, [...new Set(referenceIds)]);
  } catch (error) {
    throw wrapDatabaseError(error, `Failed to query existing reference IDs from ${GR_TABLE}`);
  }
}

async function fetchAllUsers(db: pg.Pool): Promise<GovernmentUserRecord[]> {
  const { rows } = await db.query<GovernmentUserRecord>(
    `SELECT * FROM ${USERS_TABLE} ORDER BY created_at DESC`
  );
  return rows;
}

/** Inserts the rows; a ref_id that is already there is left as it is. */
async function insertResolutionBatches(
  db: pg.Pool,
  records: GovernmentResolutionRecord[]
): Promise<void> {
  const batchSize = loadConfig().database?.batchSize ?? 500;
  for (let index = 0; index < records.length; index += batchSize) {
    const batch = records.slice(index, index + batchSize);
    log.info(`Inserting batch ${Math.floor(index / batchSize) + 1} (${batch.length} rows)`);
    try {
      await db.query(
        `INSERT INTO ${GR_TABLE} (ref_id, title, gr_date, pdf_link, department_name)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[])
         ON CONFLICT (ref_id) DO NOTHING`,
        [
          batch.map((r) => r.ref_id),
          batch.map((r) => r.title),
          batch.map((r) => r.gr_date),
          batch.map((r) => r.pdf_link),
          batch.map((r) => r.department_name),
        ]
      );
    } catch (error) {
      throw wrapDatabaseError(error, `Failed to insert resolution batch into ${GR_TABLE}`);
    }
  }
}

async function syncResolutionRecords(
  records: GovernmentResolutionRecord[]
): Promise<number> {
  if (!records.length) return 0;

  const db = getPool();
  if (!db) {
    log.warn("Database not configured — skipping sync");
    return 0;
  }

  let users: GovernmentUserRecord[] = [];
  try {
    users = await fetchAllUsers(db);
    log.info(`Loaded ${users.length} user(s) from ${USERS_TABLE}`);
  } catch (error) {
    log.warn(
      `Skipped user preload from ${USERS_TABLE}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  let existing: Set<string>;
  try {
    existing = await selectExistingReferenceIds(db, records.map((r) => r.ref_id));
  } catch (error) {
    throw wrapDatabaseError(error, `Failed to filter existing records in ${GR_TABLE}`);
  }
  const recordsToInsert = records.filter((r) => !existing.has(r.ref_id));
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

  await insertResolutionBatches(db, recordsToInsert);
  log.info(`Inserted ${recordsToInsert.length} row(s) into ${GR_TABLE}`);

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

  const db = getPool();
  if (!db) {
    log.warn("Database not configured — skipping resolution cleanup");
    return { scanned: 0, deleted: 0, unparseable: 0 };
  }

  // gr_date is DD-MM-YYYY text, so the age is worked out here, not in SQL.
  let rows: { ref_id: string; gr_date: string | null }[];
  try {
    ({ rows } = await db.query(`SELECT ref_id, gr_date FROM ${GR_TABLE} ORDER BY ref_id`));
  } catch (error) {
    throw wrapDatabaseError(error, `Failed to scan resolutions for retention cleanup from ${GR_TABLE}`);
  }

  let unparseable = 0;
  const referenceIdsToDelete: string[] = [];
  for (const row of rows) {
    if (!row.ref_id?.trim()) continue;
    if (parseGovernmentResolutionDate(row.gr_date) == null) {
      unparseable += 1;
      continue;
    }
    if (isOlderThanRetentionPeriod(row.gr_date, retentionDays)) {
      referenceIdsToDelete.push(row.ref_id);
    }
  }

  let deleted = 0;
  if (referenceIdsToDelete.length) {
    try {
      const result = await db.query(
        `DELETE FROM ${GR_TABLE} WHERE ref_id = ANY($1::text[])`,
        [referenceIdsToDelete]
      );
      deleted = result.rowCount ?? 0;
    } catch (error) {
      throw wrapDatabaseError(error, `Failed to delete expired resolutions from ${GR_TABLE}`);
    }
  }

  const scanned = rows.length;
  log.info(
    `Cleanup complete: scanned ${scanned}, deleted ${deleted}, unparseable ${unparseable}`
  );

  return { scanned, deleted, unparseable };
}

export async function syncNewResolutionRecords(
  records: GovernmentResolutionRecord[]
): Promise<number> {
  if (!getPool()) {
    logMissingDatabaseConfig();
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
  if (!getPool()) {
    logMissingDatabaseConfig();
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
