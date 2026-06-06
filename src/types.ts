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
