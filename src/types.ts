export type ResolutionRow = {
  serialNumber: string;
  departmentName: string;
  title: string;
  referenceNumber: string;
  grDate: string;
  sizeKB: string;
  pdfLink: string;
};

/**
 * Returns the canonical 18-digit reference number for a row.
 * Falls back to extracting it from the PDF link basename when the
 * displayed `referenceNumber` cell is truncated with "…".
 */
export function canonicalRefNum(row: ResolutionRow): string | null {
  const cell = row.referenceNumber.replace(/\s+/g, "");
  if (/^\d{18}$/.test(cell)) return cell;
  try {
    const seg = (row.pdfLink.split("?")[0] ?? "").split("/").pop() ?? "";
    const m = seg.replace(/\.pdf$/i, "").match(/^(\d{18})(?:\.+)?$/);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Parses the 18-digit GR ref layout: YYYYMMDD (8) + middle (8) + dept (2).
 * Ref ids are not listed in ascending order on the portal, so callers must not
 * use numeric ordering alone for incremental scrape decisions.
 */
export function parseGrRefId(refId: string): {
  datePrefix: string;
  deptSuffix: string;
} | null {
  if (!/^\d{18}$/.test(refId)) return null;
  return {
    datePrefix: refId.slice(0, 8),
    deptSuffix: refId.slice(16, 18),
  };
}
