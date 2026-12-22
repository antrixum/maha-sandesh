import { DEPT_BY_CODE } from "../data/reference";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** DD-MM-YYYY as "7 Dec 2026". */
export function grDate(ddmmyyyy: string | null): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(ddmmyyyy ?? "");
  return m ? `${Number(m[1])} ${MONTHS[Number(m[2]) - 1]} ${m[3]}` : ddmmyyyy ?? "";
}

export const mask = (p10: string): string => `+91 ${p10.slice(0, 2)}XXX XX${p10.slice(-3)}`;
export const clock = (d: Date): string => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
export const deptName = (code: number | null): string => (code != null && DEPT_BY_CODE[code]?.name) || "Other department";
export const deptNameMr = (code: number | null): string => (code != null && DEPT_BY_CODE[code]?.mr) || deptName(code);
export const translatePath = (code: string): string => `/translate?code=${encodeURIComponent(code)}`;
