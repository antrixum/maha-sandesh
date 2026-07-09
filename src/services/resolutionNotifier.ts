import {
  getDepartmentNameFromCode,
  parseInterestCodes,
} from "../domain/departments.js";
import { createLogger } from "../lib/logger.js";
import type {
  GovernmentResolutionRecord,
  GovernmentUserRecord,
} from "../repositories/resolutionRepository.js";
import {
  ensureWhatsAppReady,
  sendWhatsAppMessage,
} from "./whatsappClient.js";

const log = createLogger("resolutionNotifier");

// ── Matching logic ────────────────────────────────────────────────────────────

/**
 * True if the resolution's department code appears in the user's interest list.
 * Example: interests `"01|05|17|"` matches department code 5.
 */
function userInterestsMatchResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  if (resolution.department_name == null) return false;
  return parseInterestCodes(user.interests).includes(
    resolution.department_name
  );
}

/**
 * True when the user's enrolled department equals the resolution's department.
 */
function userDepartmentMatchesResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  if (user.department_name == null || resolution.department_name == null) {
    return false;
  }
  return user.department_name === resolution.department_name;
}

/**
 * A user matches a resolution when either their interests include the
 * department, or their enrolled department equals the resolution department.
 */
export function userMatchesResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  return (
    userInterestsMatchResolution(user, resolution) ||
    userDepartmentMatchesResolution(user, resolution)
  );
}

// ── Message formatting ────────────────────────────────────────────────────────

function normalizePhoneNumber(phone: number | null): string {
  return phone == null ? "" : String(phone);
}

function formatResolutionMessage(
  resolution: GovernmentResolutionRecord
): string {
  const departmentLabel =
    resolution.department_name != null
      ? getDepartmentNameFromCode(resolution.department_name) ??
        `Department #${resolution.department_name}`
      : "Unknown Department";

  const lines = [
    `📋 New GR by ${departmentLabel}`,
    "",
    resolution.title ? `Title: ${resolution.title}` : null,
    resolution.gr_date ? `Date: ${resolution.gr_date}` : null,
    resolution.pdf_link ? `PDF: ${resolution.pdf_link}` : null,
  ].filter((line): line is string => line !== null);

  return lines.join("\n");
}

// ── Notification ──────────────────────────────────────────────────────────────

/**
 * For each new resolution, finds matching users and sends WhatsApp messages.
 * Falls back to logging when WhatsApp is unavailable.
 */
export async function notifyUsersOfNewResolutions(
  users: GovernmentUserRecord[],
  newResolutions: GovernmentResolutionRecord[]
): Promise<void> {
  if (!newResolutions.length) return;

  let isWhatsAppAvailable = false;
  try {
    await ensureWhatsAppReady();
    isWhatsAppAvailable = true;
  } catch (error) {
    log.unsent(
      `WhatsApp not ready — no messages will be sent: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  log.info(
    `Processing matches: ${newResolutions.length} GR(s), ${users.length} user(s)`
  );

  let messagesSent = 0;
  let matchCount = 0;
  let skipped = 0;

  for (const resolution of newResolutions) {
    const matchingUsers = users.filter((user) =>
      userMatchesResolution(user, resolution)
    );

    if (matchingUsers.length === 0) {
      log.info(`No match for ${resolution.ref_id}`);
      continue;
    }

    const message = formatResolutionMessage(resolution);

    for (const user of matchingUsers) {
      const phone = normalizePhoneNumber(user.phone);
      matchCount += 1;
      log.info(`Match → ${phone || "(no phone)"} (${resolution.ref_id})`);

      if (!phone) {
        log.unsent(`empty phone for GR ${resolution.ref_id}`);
        skipped += 1;
        continue;
      }

      if (!isWhatsAppAvailable) {
        log.unsent(`${phone} — WhatsApp not ready (GR ${resolution.ref_id})`);
        skipped += 1;
        continue;
      }

      const sent = await sendWhatsAppMessage(phone, message, resolution.ref_id);
      if (sent) messagesSent += 1;
      else skipped += 1;
    }
  }

  if (skipped > 0) {
    log.unsent(
      `${skipped} of ${matchCount} match(es) not delivered (${messagesSent} sent)`
    );
  } else {
    log.info(
      `Match run complete: ${matchCount} match(es), ${messagesSent} sent`
    );
  }
}
