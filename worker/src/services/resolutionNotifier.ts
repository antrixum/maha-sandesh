import {
  getDepartmentNameFromCode,
  getRelatedDepartmentCodes,
  parseInterestCodes,
} from "../domain/departments.js";
import {
  isDistrictInDivision,
  isDistrictInRegion,
} from "../domain/geography.js";
import { createLogger } from "../lib/logger.js";
import {
  normalizeUserPhone,
  type GovernmentResolutionRecord,
  type GovernmentUserRecord,
} from "../repositories/resolutionRepository.js";
import {
  areAlertsEnabled,
  ensureAlertSenderReady,
  logDeliveryFailures,
  sendGrAlert,
} from "./messageSender.js";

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

export type MatchResult = {
  matched: boolean;
  reason?: string;
};

export function checkUserMatch(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): MatchResult {
  // 1. Inactive account check
  if (user.is_active === false) {
    return { matched: false, reason: "user account inactive" };
  }

  // A profile made with a password and never confirmed by a WhatsApp code gets no
  // alerts (C.28). Rows from before the column existed have no such field.
  if (user.phone_verified_at === null) {
    return { matched: false, reason: "number not confirmed" };
  }

  // 2. Corrigendum / Amendment filter
  if (user.exclude_amendments !== false && resolution.classification?.is_amendment) {
    return { matched: false, reason: "corrigendum/amendment excluded by user preference" };
  }

  // 3. User explicitly wants ALL kinds of GRs (Firehose / Full Feed)
  // If user selected "ALL_RESOLUTIONS" preset, they get every single resolution!
  if (user.role_preset === "ALL_RESOLUTIONS") {
    return { matched: true };
  }

  // Check if user has configured any 5D dimensions
  const hasDeptPref = Boolean(user.preferred_departments && user.preferred_departments.length > 0);
  const hasIntentPref = Boolean(user.preferred_intents && user.preferred_intents.length > 0);
  const hasAudiencePref = Boolean(user.preferred_audiences && user.preferred_audiences.length > 0);
  const hasBeneficiaryPref = Boolean(user.preferred_beneficiaries && user.preferred_beneficiaries.length > 0);
  const hasDistrictPref = Boolean(user.preferred_districts && user.preferred_districts.length > 0);
  const hasDivisionPref = Boolean(user.preferred_divisions && user.preferred_divisions.length > 0);
  const hasRegionPref = Boolean(user.preferred_regions && user.preferred_regions.length > 0);
  const hasGeoPref = hasDistrictPref || hasDivisionPref || hasRegionPref;

  const is5DConfigured = hasDeptPref || hasIntentPref || hasAudiencePref || hasBeneficiaryPref || hasGeoPref;

  // 4. Backward Compatibility: Only check legacy interests if the user is truly an old legacy v1 record
  // (i.e. no role_preset, and has legacy numeric pipe string or non-null department_name)
  const isLegacyUser = !user.role_preset && (
    user.department_name != null ||
    (typeof user.interests === "string" && /^\d{1,2}(\|\d{1,2})*\|?$/.test(user.interests.trim()))
  );

  if (isLegacyUser && !is5DConfigured) {
    const legacyMatched =
      userInterestsMatchResolution(user, resolution) ||
      userDepartmentMatchesResolution(user, resolution);
    return legacyMatched
      ? { matched: true }
      : { matched: false, reason: "legacy interest/department mismatch" };
  }

  // 5. If modern user has NO 5D filters set (all dimensions wildcarded), they want ALL resolutions!
  if (!is5DConfigured) {
    return { matched: true };
  }

  // 6. 5D Progressive Filtering (AND across active dimensions, OR within dimension, wildcard if unset)
  const intent = resolution.classification?.intent;

  // Semantic intent-driven rules:
  // 1. Banking & Finance: Personal Deposit (PD) accounts, credit guarantees, treasury banking,
  // and court deposit accounts can be issued by ANY ministry (Law, Finance, Co-op, Revenue, etc.)
  // and may target bureaucracy (court/treasury), commercial banks, or citizens.
  const isBankingMatch =
    (user.role_preset === "BANKING_FINANCE" || user.preferred_intents?.includes("BANKING_AND_FINANCE")) &&
    intent === "BANKING_AND_FINANCE";

  // 2. Tenders & Procurement: E-tenders and contracts are published across ALL ministries
  // (PWD, Health, Tribal, Water Resources, etc.) and should reach contractors regardless of department.
  const isTenderMatch =
    (user.role_preset === "COMMERCIAL_VENDOR" || user.preferred_intents?.includes("TENDER_AND_PROCUREMENT")) &&
    intent === "TENDER_AND_PROCUREMENT";

  // Extract Department Code
  let deptCode = resolution.department_name;
  // Fallback: If department_name is null, try inferring from referenceId suffix
  if (deptCode == null && resolution.ref_id && /^\d{18}$/.test(resolution.ref_id)) {
    const suffixCode = parseInt(resolution.ref_id.slice(16, 18), 10);
    if (!Number.isNaN(suffixCode) && suffixCode > 0 && suffixCode <= 60) {
      deptCode = suffixCode;
    }
  }

  // Dimension 1: Department (Strict Boundary - never bypassed even if intent matches)
  if (hasDeptPref) {
    // If user selected 45+ departments (effectively all ministries), wildcard
    if (user.preferred_departments!.length < 45) {
      if (deptCode != null) {
        const candidateCodes = [deptCode, ...getRelatedDepartmentCodes(deptCode)];
        const hasMatch = candidateCodes.some((c) =>
          user.preferred_departments!.includes(c)
        );
        if (!hasMatch) {
          return {
            matched: false,
            reason: `department mismatch (GR is Dept #${deptCode}, user prefers [${user.preferred_departments!.join(",")}])`,
          };
        }
      } else {
        return {
          matched: false,
          reason: "department not identified and user has specific department filter",
        };
      }
    }
  }

  // Dimension 2: Intent (with Per-Department Intent Customisation)
  const deptIntentsMap = user.department_intents || (
    typeof user.interests === "string"
      ? (() => {
          try {
            return JSON.parse(user.interests)?.department_intents;
          } catch {
            return null;
          }
        })()
      : (typeof user.interests === "object" && user.interests !== null
          ? (user.interests as any).department_intents
          : null)
  );

  let specificDeptIntents =
    deptCode != null && deptIntentsMap && typeof deptIntentsMap === "object"
      ? deptIntentsMap[String(deptCode)] || deptIntentsMap[deptCode]
      : null;

  // Fallback for related split department customization (e.g. customized 21 covers 49)
  if (!specificDeptIntents && deptCode != null && deptIntentsMap && typeof deptIntentsMap === "object") {
    for (const relCode of getRelatedDepartmentCodes(deptCode)) {
      const match = deptIntentsMap[String(relCode)] || deptIntentsMap[relCode];
      if (match) {
        specificDeptIntents = match;
        break;
      }
    }
  }

  if (Array.isArray(specificDeptIntents) && specificDeptIntents.length > 0) {
    // User specifically customized intents for THIS department!
    if (!intent || !specificDeptIntents.includes(intent)) {
      return {
        matched: false,
        reason: `department-intent mismatch for Dept #${deptCode} (GR intent: '${intent ?? "unknown"}', user customized for this dept: [${specificDeptIntents.join(",")}])`,
      };
    }
  } else if (hasIntentPref) {
    // Fall back to global intent filter if no per-department customization was set for this department
    if (user.preferred_intents!.length < 10) {
      if (!intent || !user.preferred_intents!.includes(intent)) {
        return {
          matched: false,
          reason: `intent mismatch (GR intent: '${intent ?? "unknown"}', user prefers [${user.preferred_intents!.join(",")}])`,
        };
      }
    }
  }

  // Dimension 3: Audience Scope
  if (hasAudiencePref && !isBankingMatch) {
    const audience = resolution.classification?.audience_scope;
    const userAudiences = new Set(user.preferred_audiences || []);
    // Political leadership (Cabinet, Ministers, MLAs) oversees citizen public welfare and civil service bureaucracy
    if (userAudiences.has("POLITICAL_LEADERSHIP") || user.role_preset === "POLITICAL_LEADERSHIP") {
      userAudiences.add("CITIZEN_PUBLIC");
      userAudiences.add("BUREAUCRACY_OFFICIALS");
    }

    if (userAudiences.size < 4 && audience && !userAudiences.has(audience)) {
      return {
        matched: false,
        reason: `audience mismatch (GR audience: '${audience}', user allows [${Array.from(userAudiences).join(",")}])`,
      };
    }
  }

  // Dimension 4: Beneficiary Group
  if (hasBeneficiaryPref && !isBankingMatch && !isTenderMatch) {
    const beneficiaries = resolution.classification?.beneficiaries || [];
    if (!beneficiaries.length) {
      return { matched: false, reason: "beneficiary group mismatch (GR has no specific beneficiary tag)" };
    }
    const matchesBeneficiary = beneficiaries.some((b) => user.preferred_beneficiaries!.includes(b));
    if (!matchesBeneficiary) {
      return {
        matched: false,
        reason: `beneficiary mismatch (GR: [${beneficiaries.join(",")}], user: [${user.preferred_beneficiaries!.join(",")}])`,
      };
    }
  }

  // Dimension 5: Geography (Districts, Divisions, Macro-Regions)
  if (hasGeoPref) {
    const geo = resolution.classification?.geography;
    const resDistricts = geo?.districts || [];
    const resDivisions = geo?.divisions || [];
    const resRegions = geo?.regions || [];

    // If resolution has no localized geography tags or is marked STATEWIDE with no specific local bounds,
    // it affects all citizens across Maharashtra and passes geographic filters
    const isLocalized = resDistricts.length > 0 || resDivisions.length > 0 || resRegions.length > 0;
    if (isLocalized) {
      let matchesGeography = false;

      // Direct District match
      if (hasDistrictPref && resDistricts.some((d) => user.preferred_districts!.includes(d))) {
        matchesGeography = true;
      }

      // Division match: GR's division in user's divisions, OR GR's district belongs to user's division
      if (!matchesGeography && hasDivisionPref) {
        if (resDivisions.some((div) => user.preferred_divisions!.includes(div))) {
          matchesGeography = true;
        } else if (resDistricts.some((d) => user.preferred_divisions!.some((div) => isDistrictInDivision(d, div)))) {
          matchesGeography = true;
        }
      }

      // Macro-Region match: GR's region in user's regions, OR GR's district belongs to user's region
      if (!matchesGeography && hasRegionPref) {
        if (resRegions.some((r) => user.preferred_regions!.includes(r))) {
          matchesGeography = true;
        } else if (resDistricts.some((d) => user.preferred_regions!.some((r) => isDistrictInRegion(d, r)))) {
          matchesGeography = true;
        }
      }

      if (!matchesGeography) {
        return {
          matched: false,
          reason: `geography mismatch (GR localized to ${resDistricts.join(",") || resDivisions.join(",") || resRegions.join(",")})`,
        };
      }
    }
  }

  return { matched: true };
}

export function userMatchesResolution(
  user: GovernmentUserRecord,
  resolution: GovernmentResolutionRecord
): boolean {
  return checkUserMatch(user, resolution).matched;
}

function toTitleCase(text: string): string {
  return text
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatAudience(scope?: string): string | null {
  if (!scope) return null;
  const map: Record<string, string> = {
    POLITICAL_LEADERSHIP: "Cabinet & Public Policy",
    BUREAUCRACY_OFFICIALS: "Govt Officers & Civil Service",
    COMMERCIAL_VENDOR: "Contractors & Business",
    CITIZEN_PUBLIC: "Citizens & General Public",
  };
  return map[scope] ?? toTitleCase(scope);
}

function formatIntent(intent?: string): string | null {
  if (!intent) return null;
  const map: Record<string, string> = {
    FUND_SANCTION_AND_BUDGET: "Budget Allocation & Fund Sanction",
    BANKING_AND_FINANCE: "Banking & Institutional Credit",
    BANKING: "Banking & Institutional Credit",
    WELFARE_AND_SUBSIDY: "Welfare Scheme & Subsidy",
    POLICY_AND_REGULATION: "Policy & Regulation",
    INFRASTRUCTURE_PROJECT: "Infrastructure & Public Works",
    TRANSFER_AND_POSTING: "Transfer & Posting",
    TENDER_AND_PROCUREMENT: "Tender & Procurement",
    SERVICE_RULES_AND_CADRE: "Service Rules & Cadre",
    RECRUITMENT_AND_VACANCY: "Recruitment & Vacancy",
    COMMITTEE_AND_INQUIRY: "Committee & Inquiry",
    GENERAL_ADMINISTRATIVE: "General Administrative",
  };
  return map[intent] ?? toTitleCase(intent);
}

function formatBeneficiary(b: string): string | null {
  if (!b) return null;
  const upper = b.trim().toUpperCase();
  if (upper === "NOT_APPLICABLE" || upper === "NONE" || upper === "N/A") {
    return null;
  }
  const map: Record<string, string> = {
    GOVT_EMPLOYEES: "Government Employees",
    FARMERS: "Farmers & Agriculture",
    STUDENTS: "Students & Youth",
    STUDENTS_AND_YOUTH: "Students & Youth",
    TEACHERS: "Teachers & Educators",
    WOMEN: "Women & Children",
    WOMEN_AND_CHILDREN: "Women & Children",
    TRIBAL: "Tribal Communities",
    CONTRACTORS: "Contractors & Businesses",
    BUSINESS_AND_INDUSTRY: "Business & MSMEs",
    BACKWARD_CLASSES_SC_ST_OBC: "SC / ST / OBC & Backward Classes",
    HEALTHCARE_WORKERS: "Healthcare Staff & Doctors",
    POLICE_AND_SECURITY: "Police & Security Personnel",
    GENERAL_PUBLIC: "General Public",
  };
  if (map[upper] !== undefined) return map[upper];
  return toTitleCase(b);
}

const MAX_TITLE_LENGTH = 180;

export function truncateTitle(title: string, maxLength: number = MAX_TITLE_LENGTH): string {
  const clean = title.trim().replace(/\s+/g, " ");
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > maxLength * 0.7) {
    return `${slice.slice(0, lastSpace).trim()}...`;
  }
  return `${slice.trim()}...`;
}

function getDepartmentLabel(resolution: GovernmentResolutionRecord): string {
  return resolution.department_name != null
    ? getDepartmentNameFromCode(resolution.department_name) ??
        `Department #${resolution.department_name}`
    : "Unknown Department";
}

// WhatsApp limits a template message to 1024 characters, fixed text included.
const MAX_TEMPLATE_SUMMARY_LENGTH = 350;

/**
 * Variables of the Twilio template mahasandesh_gr_update: 1 summary, 2 title,
 * 3 department, 4 date, 5 PDF link. WhatsApp rejects empty values and line
 * breaks. The header is fixed, so a corrigendum is marked in the summary.
 */
export function formatResolutionTemplateVariables(
  resolution: GovernmentResolutionRecord
): Record<string, string> {
  const value = (text: string | null | undefined, maxLength = MAX_TITLE_LENGTH) =>
    truncateTitle(text ?? "", maxLength) || "-";
  const c = resolution.classification;
  const summary = c?.summary_en?.trim() || "See the title below.";
  return {
    "1": value(
      c?.is_amendment ? `Corrigendum (शुद्धीपत्रक): ${summary}` : summary,
      MAX_TEMPLATE_SUMMARY_LENGTH
    ),
    "2": value(resolution.title),
    "3": value(getDepartmentLabel(resolution)),
    "4": value(resolution.gr_date),
    "5": resolution.pdf_link?.trim() || "-", // never shortened: it would break the link
  };
}

export function formatResolutionMessage(
  resolution: GovernmentResolutionRecord
): string {
  const departmentLabel = getDepartmentLabel(resolution);

  const c = resolution.classification;

  const header = c?.is_amendment
    ? `⚠️ *GOVERNMENT RESOLUTION (CORRIGENDUM / शुद्धीपत्रक)*`
    : `🚨 *NEW GOVERNMENT RESOLUTION*`;

  const summary = c?.summary_en?.trim();

  const sections: string[] = [header, ""];

  if (summary) {
    sections.push(`📌 *Summary:*`);
    sections.push(summary);
    sections.push("");
  }

  if (resolution.title) {
    sections.push(`*Title / विषय:*`);
    sections.push(`*_${truncateTitle(resolution.title)}_*`);
    sections.push("");
  }

  sections.push(`🏢 *Department:* ${departmentLabel}`);

  if (resolution.gr_date) {
    sections.push(`📅 *Date:* '${resolution.gr_date}'`);
  }

  if (resolution.pdf_link) {
    sections.push("");
    sections.push(`PDF Link👉:${resolution.pdf_link.trim()}`);
  }

  return sections.join("\n");
}

/** Sends the alerts for new GRs. Returns false when alerts are on but the sender was not
 *  ready, so nothing was sent: the caller keeps them in pending_alerts for later. */
export async function notifyUsersOfNewResolutions(
  users: GovernmentUserRecord[],
  newResolutions: GovernmentResolutionRecord[]
): Promise<boolean> {
  if (!newResolutions.length) return true;

  let isWhatsAppAvailable = false;
  if (!areAlertsEnabled()) {
    log.info("GR alerts are turned off (admin switch or GR_ALERTS_ENABLED): matches will be logged only");
  } else {
    try {
      await ensureAlertSenderReady();
      isWhatsAppAvailable = true;
      log.info("WhatsApp confirmed ready for notifications");
    } catch (err) {
      log.warn(`WhatsApp not ready — matches will be logged only: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  log.info(
    `Processing matches: ${newResolutions.length} GR(s), ${users.length} user(s)`
  );

  let messagesSent = 0;
  let matchCount = 0;
  const sent = new Set<string>();
  const twilioSids: string[] = [];

  for (const resolution of newResolutions) {
    const matchingUsers: GovernmentUserRecord[] = [];
    const mismatchReasons: string[] = [];

    for (const user of users) {
      const match = checkUserMatch(user, resolution);
      if (match.matched) {
        matchingUsers.push(user);
      } else {
        const phone = normalizeUserPhone(user.phone) || user.id || "anonymous";
        mismatchReasons.push(`${phone}: ${match.reason}`);
      }
    }

    if (matchingUsers.length === 0) {
      const reasonSummary = mismatchReasons.length ? ` — [${mismatchReasons.join("; ")}]` : "";
      log.info(`No match for ${resolution.ref_id}${reasonSummary}`);
      continue;
    }

    const alert = {
      text: formatResolutionMessage(resolution),
      variables: formatResolutionTemplateVariables(resolution),
    };

    for (const user of matchingUsers) {
      const phone = normalizeUserPhone(user.phone) || "";
      matchCount += 1;
      const deliveryKey = `${phone}|${resolution.ref_id}`;
      if (sent.has(deliveryKey)) {
        log.warn(`Skipping duplicate send for ${deliveryKey}`);
        continue;
      }
      sent.add(deliveryKey);

      log.info(`Match → ${phone} (${resolution.ref_id})`);

      if (isWhatsAppAvailable && phone) {
        const result = await sendGrAlert(phone, alert);
        if (result.sent) messagesSent += 1;
        if (result.sid) twilioSids.push(result.sid);
      }
    }
  }

  logDeliveryFailures(twilioSids);
  log.info(`Match run complete: ${matchCount} match(es), ${messagesSent} sent, ${matchCount - messagesSent} skipped`);
  return isWhatsAppAvailable || !areAlertsEnabled();
}
