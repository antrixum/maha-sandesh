/**
 * Date helpers for Maharashtra GR `gr_date` values.
 * Portal stores dates as `DD-MM-YYYY` (e.g. "05-06-2026").
 */

const DAY_MONTH_YEAR_PATTERN = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/;
const YEAR_MONTH_DAY_PATTERN = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/;

/** Parses a GR date string into a UTC Date at midnight, or null if invalid. */
export function parseGovernmentResolutionDate(
  raw: string | null | undefined
): Date | null {
  if (!raw?.trim()) return null;
  const value = raw.trim();

  let year: number;
  let month: number;
  let day: number;

  const dayMonthYear = value.match(DAY_MONTH_YEAR_PATTERN);
  if (dayMonthYear) {
    day = Number(dayMonthYear[1]);
    month = Number(dayMonthYear[2]);
    year = Number(dayMonthYear[3]);
  } else {
    const yearMonthDay = value.match(YEAR_MONTH_DAY_PATTERN);
    if (!yearMonthDay) return null;
    year = Number(yearMonthDay[1]);
    month = Number(yearMonthDay[2]);
    day = Number(yearMonthDay[3]);
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** UTC midnight for the current calendar day. */
export function getUtcToday(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
}

/**
 * True when the GR date is strictly older than `retentionDays` before today (UTC).
 * Example: retentionDays=30 → delete if gr_date < today - 30 days.
 */
export function isOlderThanRetentionPeriod(
  grDateRaw: string | null | undefined,
  retentionDays: number,
  today: Date = getUtcToday()
): boolean {
  const resolutionDate = parseGovernmentResolutionDate(grDateRaw);
  if (!resolutionDate) return false;

  const cutoffDate = new Date(today);
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - retentionDays);
  return resolutionDate.getTime() < cutoffDate.getTime();
}

/** Formats a Date as YYYY-MM-DD (UTC). */
export function formatUtcIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
