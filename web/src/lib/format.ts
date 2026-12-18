export const onlyDigits = (v: unknown): string => String(v ?? "").replace(/\D/g, "");
export const digits10 = (v: unknown): string => onlyDigits(v).slice(-10);

export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
