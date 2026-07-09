/**
 * Domain model for Maharashtra Government Resolutions (GRs).
 */

/** One row scraped from the public GR list page. */
export type ScrapedResolution = {
  serialNumber: string;
  departmentName: string;
  title: string;
  referenceNumber: string;
  grDate: string;
  sizeKB: string;
  pdfLink: string;
};

/**
 * Returns the canonical 18-digit reference id for a scraped row.
 * Falls back to the PDF filename when the table cell is truncated with "…".
 */
export function getCanonicalReferenceId(
  resolution: ScrapedResolution
): string | null {
  const cell = resolution.referenceNumber.replace(/\s+/g, "");
  if (/^\d{18}$/.test(cell)) return cell;

  try {
    const pathWithoutQuery = (resolution.pdfLink.split("?")[0] ?? "")
      .split("/")
      .pop() ?? "";
    const match = pathWithoutQuery
      .replace(/\.pdf$/i, "")
      .match(/^(\d{18})(?:\.+)?$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Parses the 18-digit GR reference layout:
 * YYYYMMDD (8) + middle (8) + department code (2).
 */
export function parseReferenceId(referenceId: string): {
  datePrefix: string;
  departmentSuffix: string;
} | null {
  if (!/^\d{18}$/.test(referenceId)) return null;
  return {
    datePrefix: referenceId.slice(0, 8),
    departmentSuffix: referenceId.slice(16, 18),
  };
}
