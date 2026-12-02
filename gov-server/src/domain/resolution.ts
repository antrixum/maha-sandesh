

export type GRClassification = {
  intent: string;
  audience_scope: string;
  beneficiaries: string[];
  geography: {
    level: string;
    regions?: string[];
    divisions?: string[];
    districts: string[];
  };
  is_amendment: boolean;
  confidence_score: number;
  summary_en?: string;
  source?: string;
};

export type ScrapedResolution = {
  serialNumber: string;
  departmentName: string;
  title: string;
  referenceNumber: string;
  grDate: string;
  sizeKB: string;
  pdfLink: string;
  classification?: GRClassification;
};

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
