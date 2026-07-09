/**
 * Canonical list of Maharashtra government departments.
 * `code` matches the bigint stored in `gov-res.department_name` and
 * `gov-users.department_name`; it is also used inside the pipe-separated
 * `gov-users.interests` column ("01|05|17|").
 */

export type Department = {
  code: number;
  name: string;
};

export const DEPARTMENTS: readonly Department[] = [
  { code: 1, name: "Agriculture, Dairy Development, Animal Husbandry and Fisheries Department" },
  { code: 2, name: "Co-operation, Textiles and Marketing Department" },
  { code: 3, name: "Skill Development and Entrepreneurship Department" },
  { code: 4, name: "Environment Department" },
  { code: 5, name: "Finance Department" },
  { code: 6, name: "Food, Civil Supplies and Consumer Protection Department" },
  { code: 7, name: "General Administration Department" },
  { code: 8, name: "Higher and Technical Education Department" },
  { code: 9, name: "Housing Department" },
  { code: 10, name: "Industries, Energy and Labour Department" },
  { code: 11, name: "Electronics, Information Technology and Artificial Intelligence Department" },
  { code: 12, name: "Law and Judiciary Department" },
  { code: 13, name: "Medical Education and Drugs Department" },
  { code: 14, name: "Minorities Development Department" },
  { code: 15, name: "Parliamentary Affairs Department" },
  { code: 16, name: "Planning Department" },
  { code: 17, name: "Public Health Department" },
  { code: 18, name: "Public Works Department" },
  { code: 19, name: "Revenue and Forest Department" },
  { code: 20, name: "Rural Development Department" },
  { code: 21, name: "School Education and Sports Department" },
  { code: 22, name: "Social Justice and Special Assistance Department" },
  { code: 23, name: "Tourism and Cultural Affairs Department" },
  { code: 24, name: "Tribal Development Department" },
  { code: 25, name: "Urban Development Department" },
  { code: 26, name: "Soil & Water Conservation Department" },
  { code: 27, name: "Water Resources Department" },
  { code: 28, name: "Water Supply and Sanitation Department" },
  { code: 29, name: "Home Department" },
  { code: 30, name: "Women and Child Development Department" },
  { code: 33, name: "Marathi Language Department" },
  { code: 34, name: "Other Backward Bahujan Welfare Department" },
  { code: 35, name: "Persons with Disabilities Welfare Department" },
];

const DEPARTMENTS_BY_LOWERCASE_NAME = DEPARTMENTS.map((department) => ({
  code: department.code,
  lowercaseName: department.name.replace(/\s+/g, " ").toLowerCase(),
}));

/**
 * Resolves a scraped department name string to its integer code.
 *
 * Matching order:
 *   1. Exact (case-insensitive, whitespace-collapsed)
 *   2. Canonical name contains scraped name (or vice versa)
 *
 * Returns `null` when no match is found.
 */
export function getDepartmentCodeFromName(name: string): number | null {
  const normalizedName = name.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalizedName) return null;

  for (const department of DEPARTMENTS_BY_LOWERCASE_NAME) {
    if (department.lowercaseName === normalizedName) return department.code;
  }
  for (const department of DEPARTMENTS_BY_LOWERCASE_NAME) {
    if (
      department.lowercaseName.includes(normalizedName) ||
      normalizedName.includes(department.lowercaseName)
    ) {
      return department.code;
    }
  }
  return null;
}

/** Returns the canonical department name for a code, or `null` if not found. */
export function getDepartmentNameFromCode(code: number): string | null {
  return DEPARTMENTS.find((department) => department.code === code)?.name ?? null;
}

/**
 * Formats department codes into the pipe-separated `interests` column value.
 * `[1, 5, 17]` → `"01|05|17|"`
 */
export function formatInterestCodes(codes: number[]): string {
  return (
    codes.map((code) => String(code).padStart(2, "0")).join("|") +
    (codes.length ? "|" : "")
  );
}

/**
 * Parses the pipe-separated `interests` column into department codes.
 * `"01|05|17|"` → `[1, 5, 17]`
 */
export function parseInterestCodes(raw: string | null | undefined): number[] {
  if (!raw?.trim()) return [];
  return raw
    .split("|")
    .map((segment) => parseInt(segment.trim(), 10))
    .filter((code) => !Number.isNaN(code) && code > 0);
}
