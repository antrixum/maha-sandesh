import { deptCodeToName, parseInterestCodes } from "./departments.js";
import type { GovResRow, GovUserRow } from "./supabaseSync.js";
import { ensureWhatsAppReady, sendWhatsAppMessage } from "./whatsapp.js";

// ── Matching logic ────────────────────────────────────────────────────────────

/**
 * True if the GR's department code appears in the user's pipe-separated
 * interest codes, e.g. interests `"01|05|17|"` matches dept code 5.
 */
function userInterestsMatchResolution(u: GovUserRow, gr: GovResRow): boolean {
  if (gr.department_name == null) return false;
  return parseInterestCodes(u.interests).includes(gr.department_name);
}

/**
 * True when the user's enrolled department code equals the GR's department code.
 */
function userDepartmentMatchesResolution(
  u: GovUserRow,
  gr: GovResRow
): boolean {
  if (u.department_name == null || gr.department_name == null) return false;
  return u.department_name === gr.department_name;
}

/**
 * A user matches a GR when either their interest list contains the GR's
 * department code, or their own department equals the GR's department.
 */
export function userMatchesResolution(u: GovUserRow, gr: GovResRow): boolean {
  return (
    userInterestsMatchResolution(u, gr) ||
    userDepartmentMatchesResolution(u, gr)
  );
}

// ── Message formatting ────────────────────────────────────────────────────────

function normalizePhone(p: number | null): string {
  return p == null ? "" : String(p);
}

function formatGrMessage(gr: GovResRow): string {
  const deptLabel =
    gr.department_name != null
      ? deptCodeToName(gr.department_name) ??
        `Department #${gr.department_name}`
      : "Unknown Department";
  const lines = [
    `📋 New GR by ${deptLabel}`,
    "",
    gr.title ? `Title: ${gr.title}` : null,
    gr.gr_date ? `Date: ${gr.gr_date}` : null,
    gr.pdf_link ? `PDF: ${gr.pdf_link}` : null,
  ].filter((l): l is string => l !== null);
  return lines.join("\n");
}

// ── Notification ──────────────────────────────────────────────────────────────

/**
 * Describes a single user ↔ GR match.
 */
export type GrMatch = {
  phone: string;
  pdf_link: string | null;
  ref_id: string;
  department_code: number | null;
  department_name: string | null;
};

/**
 * For each new GR row, finds all matching users and sends each one a WhatsApp
 * message. Falls back to console logging when the WhatsApp client is not ready.
 */
export async function reportMatchesForNewGrs(
  govUsers: GovUserRow[],
  newGrRows: GovResRow[]
): Promise<void> {
  if (!newGrRows.length) return;

  let whatsappAvailable = false;
  try {
    await ensureWhatsAppReady();
    whatsappAvailable = true;
  } catch {
    console.warn(
      "[matcher] WhatsApp client not ready — matches will be logged only"
    );
  }

  console.log("[matcher] Processing matches for new GRs …");

  for (const gr of newGrRows) {
    const matches = govUsers.filter((u) => userMatchesResolution(u, gr));

    if (matches.length === 0) {
      console.log(`[matcher]   ref_id=${gr.ref_id} — no matching user found`);
      continue;
    }

    const message = formatGrMessage(gr);

    for (const u of matches) {
      const phone = normalizePhone(u.phone);
      const match: GrMatch = {
        phone,
        pdf_link: gr.pdf_link,
        ref_id: gr.ref_id,
        department_code: gr.department_name,
        department_name:
          gr.department_name != null
            ? deptCodeToName(gr.department_name)
            : null,
      };

      console.log(`[matcher]   match → ${JSON.stringify(match)}`);

      if (whatsappAvailable && phone) {
        await sendWhatsAppMessage(phone, message);
      }
    }
  }
}
