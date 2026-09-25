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

function userInterestsMatchResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  if (resolution.department_name == null) return false;
  return parseInterestCodes(user.interests).includes(
    resolution.department_name
  );
}

function userDepartmentMatchesResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  if (user.department_name == null || resolution.department_name == null) {
    return false;
  }
  return user.department_name === resolution.department_name;
}

export function userMatchesResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  return (
    userInterestsMatchResolution(user, resolution) ||
    userDepartmentMatchesResolution(user, resolution)
  );
}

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
    `🚨 *NEW GOVERNMENT RESOLUTION* 🚨`,
    "",
    `🏢 *Department:* ${departmentLabel}`,
    resolution.gr_date ? `📅 *Date:* ${resolution.gr_date}` : null,
    "",
    resolution.title ? `📝 *Title:*\n_${resolution.title}_` : null,
    "",
    resolution.pdf_link ? `🔗 *Download PDF:*\n${resolution.pdf_link}` : null,
  ].filter((line): line is string => line !== null);

  return lines.join("\n");
}

export async function notifyUsersOfNewResolutions(
  users: GovernmentUserRecord[],
  newResolutions: GovernmentResolutionRecord[]
): Promise<void> {
  if (!newResolutions.length) return;

  let isWhatsAppAvailable = false;
  try {
    await ensureWhatsAppReady();
    isWhatsAppAvailable = true;
    log.info("WhatsApp confirmed ready for notifications");
  } catch (err) {
    log.warn(`WhatsApp not ready — matches will be logged only: ${err instanceof Error ? err.message : String(err)}`);
  }

  log.info(
    `Processing matches: ${newResolutions.length} GR(s), ${users.length} user(s)`
  );

  let messagesSent = 0;
  let matchCount = 0;
  const sent = new Set<string>();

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
      const deliveryKey = `${phone}|${resolution.ref_id}`;
      if (sent.has(deliveryKey)) {
        log.warn(`Skipping duplicate send for ${deliveryKey}`);
        continue;
      }
      sent.add(deliveryKey);

      log.info(`Match → ${phone} (${resolution.ref_id})`);

      if (isWhatsAppAvailable && phone) {
        await sendWhatsAppMessage(phone, message);
        messagesSent += 1;
      }
    }
  }

  log.info(`Match run complete: ${matchCount} match(es), ${messagesSent} sent, ${matchCount - messagesSent} skipped`);
}
