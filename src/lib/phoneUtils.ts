/** Indian mobile WhatsApp: 91 + 10 digits starting with 6–9. */
const INDIAN_WHATSAPP_PATTERN = /^91[6-9]\d{9}$/;

export function digitsOnly(phone: string): string {
  return phone.replace(/\D/g, "");
}

/**
 * Normalizes to `91XXXXXXXXXX` when possible.
 * Accepts 10-digit local numbers or full 12-digit with country code.
 */
export function normalizeIndianWhatsAppPhone(
  phone: string
): string | null {
  const digits = digitsOnly(phone);
  if (!digits) return null;

  if (/^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (INDIAN_WHATSAPP_PATTERN.test(digits)) {
    return digits;
  }
  return null;
}

export type PhoneValidationResult =
  | { ok: true; digits: string }
  | { ok: false; reason: string };

/** Validates and normalizes a phone for WhatsApp delivery. */
export function validateIndianWhatsAppPhone(
  phone: string
): PhoneValidationResult {
  const normalized = normalizeIndianWhatsAppPhone(phone);
  if (!normalized) {
    const digits = digitsOnly(phone);
    if (!digits) {
      return { ok: false, reason: "empty phone" };
    }
    return {
      ok: false,
      reason: `invalid format "${digits}" — expected 91 + 10-digit mobile`,
    };
  }
  return { ok: true, digits: normalized };
}
