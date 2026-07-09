import "dotenv/config";
import { chromium, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";
import {
  getCanonicalReferenceId,
  type ScrapedResolution,
} from "../domain/resolution.js";
import {
  findExistingReferenceIds,
  isSupabaseConfigured,
  syncNewResolutionRecords,
  syncScrapedResolutions,
  toGovernmentResolutionRecord,
  type GovernmentResolutionRecord,
} from "../repositories/resolutionRepository.js";
import {
  ensureWhatsAppReady,
  waitAfterScrapeBeforeWhatsApp,
} from "./whatsappClient.js";

const log = createLogger("resolutionScraper");

const GOVERNMENT_RESOLUTIONS_LIST_URL =
  "https://gr.maharashtra.gov.in/1145/Government-Resolutions";
const DOCUMENTS_TABLE_SELECTOR = "#SitePH_dgvDocuments";

// Tuned for slow VMs (e.g. GCP e2-micro). Playwright default is 30s.
const PAGE_GOTO_TIMEOUT_MS = 240_000;
const NETWORK_IDLE_TIMEOUT_MS = 120_000;
const TABLE_VISIBLE_TIMEOUT_MS = 120_000;
const LANGUAGE_SWITCH_DELAY_MS = 3_000;
const PAGE_SETTLE_DELAY_MS = 2_000;

// ── Browser helpers ───────────────────────────────────────────────────────────

function getLanguageToggleButton(page: Page) {
  return page
    .locator("#HeaderMain1_SetCulture1_btn_Language")
    .or(
      page.locator(
        'input[type="submit"][name*="btn_Language"][name*="SetCulture"]'
      )
    );
}

async function switchToEnglishIfNeeded(page: Page): Promise<void> {
  const languageButton = getLanguageToggleButton(page);
  await languageButton.waitFor({ state: "attached", timeout: 0 });
  if (
    (await languageButton.getAttribute("value").catch(() => null))?.trim() !==
    "English"
  ) {
    log.info("Page already in English — skipping language switch");
    return;
  }
  log.info("Switching page language to English");
  await languageButton.click({ force: true, timeout: 0 });
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(LANGUAGE_SWITCH_DELAY_MS);
  log.info("Language switched to English");
}

/**
 * Single `evaluate` call to extract all grid rows — avoids per-cell locators.
 * No nested arrow functions; tsx injects `__name` transforms that break browser context.
 */
async function extractResolutionsFromGrid(
  page: Page
): Promise<ScrapedResolution[]> {
  const origin = page.url();
  return page.evaluate(
    ({ tableSelector, origin: pageOrigin }) => {
      const grid = document.querySelector(tableSelector);
      if (!grid) return [];
      const nonBreakingSpace = /\u00a0/g;
      const rows: {
        serialNumber: string;
        departmentName: string;
        title: string;
        referenceNumber: string;
        grDate: string;
        sizeKB: string;
        pdfLink: string;
      }[] = [];

      for (const tableRow of Array.from(grid.querySelectorAll("tr"))) {
        const cells = tableRow.querySelectorAll("td");
        if (cells.length < 7) continue;

        const serialNumber = ((cells[0] as HTMLElement).innerText ?? "")
          .replace(nonBreakingSpace, " ")
          .trim();
        if (!serialNumber || Number.isNaN(parseInt(serialNumber, 10))) continue;

        let pdfLink = (
          cells[6].querySelector("a")?.getAttribute("href") ?? ""
        ).trim();
        if (pdfLink && !/^https?:\/\//i.test(pdfLink)) {
          pdfLink = new URL(pdfLink, pageOrigin).href;
        }

        rows.push({
          serialNumber,
          departmentName: ((cells[1] as HTMLElement).innerText ?? "")
            .replace(nonBreakingSpace, " ")
            .trim(),
          title: ((cells[2] as HTMLElement).innerText ?? "")
            .replace(nonBreakingSpace, " ")
            .trim(),
          referenceNumber: ((cells[3] as HTMLElement).innerText ?? "")
            .replace(nonBreakingSpace, " ")
            .trim(),
          grDate: ((cells[4] as HTMLElement).innerText ?? "")
            .replace(nonBreakingSpace, " ")
            .trim(),
          sizeKB: ((cells[5] as HTMLElement).innerText ?? "")
            .replace(nonBreakingSpace, " ")
            .trim(),
          pdfLink,
        });
      }
      return rows;
    },
    { tableSelector: DOCUMENTS_TABLE_SELECTOR, origin }
  );
}

async function goToNextPage(page: Page): Promise<boolean> {
  const nextEnglish = page.getByRole("link", { name: /\bNext\b/i }).first();
  const nextMarathi = page.getByRole("link", { name: /पुढचा/ }).first();
  if (await nextEnglish.isVisible().catch(() => false)) {
    await nextEnglish.click();
    return true;
  }
  if (await nextMarathi.isVisible().catch(() => false)) {
    await nextMarathi.click();
    return true;
  }
  return false;
}

// ── Incremental scrape ──────────────────────────────────────────────────────────

type ScrapeResult = {
  resolutions: ScrapedResolution[];
  pagesVisited: number;
  earlyStopped: boolean;
  usedDatabaseEarlyStop: boolean;
};

/**
 * Scrapes list pages and keeps only rows whose reference id is not in the DB.
 * Early-stop after `earlyStopStreak` consecutive pages with zero new reference ids.
 */
async function scrapeResolutions(options: {
  earlyStopEnabled: boolean;
  earlyStopStreak: number;
  maxPages: number;
}): Promise<ScrapeResult> {
  const startedAt = Date.now();
  const resolutions: ScrapedResolution[] = [];
  const seenReferenceIds = new Set<string>();
  let pagesVisited = 0;
  let earlyStopped = false;
  let consecutiveKnownPages = 0;
  const canUseDatabaseEarlyStop =
    options.earlyStopEnabled && isSupabaseConfigured();

  log.info("Launching browser", { target: GOVERNMENT_RESOLUTIONS_LIST_URL });
  if (canUseDatabaseEarlyStop) {
    log.info("Early-stop enabled", {
      earlyStopStreak: options.earlyStopStreak,
    });
  } else if (options.earlyStopEnabled) {
    log.warn("Early-stop requested but Supabase is not configured");
  }

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(TABLE_VISIBLE_TIMEOUT_MS);
  await page.setViewportSize({ width: 1400, height: 900 });

  try {
    log.info("Navigating to list page");
    await page.goto(GOVERNMENT_RESOLUTIONS_LIST_URL, {
      waitUntil: "domcontentloaded",
      timeout: PAGE_GOTO_TIMEOUT_MS,
    });
    await switchToEnglishIfNeeded(page);
    await page
      .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
      .catch(() => {});
    await page
      .locator(DOCUMENTS_TABLE_SELECTOR)
      .waitFor({ state: "visible", timeout: TABLE_VISIBLE_TIMEOUT_MS });
    log.info("Document table ready — starting pagination");

    for (;;) {
      pagesVisited += 1;
      const pageRows = await extractResolutionsFromGrid(page);

      const referenceIdsOnPage: string[] = [];
      for (const row of pageRows) {
        const referenceId = getCanonicalReferenceId(row);
        if (referenceId && !seenReferenceIds.has(referenceId)) {
          referenceIdsOnPage.push(referenceId);
        }
      }

      let existingReferenceIds = new Set<string>();
      if (canUseDatabaseEarlyStop && referenceIdsOnPage.length > 0) {
        try {
          existingReferenceIds =
            await findExistingReferenceIds(referenceIdsOnPage);
        } catch (error) {
          log.warn(
            "Database existence check failed — continuing without early-stop",
            { error: error instanceof Error ? error.message : String(error) }
          );
        }
      }

      let newOnPage = 0;
      let knownOnPage = 0;

      for (const row of pageRows) {
        const referenceId = getCanonicalReferenceId(row);
        if (!referenceId || seenReferenceIds.has(referenceId)) continue;
        seenReferenceIds.add(referenceId);

        if (
          canUseDatabaseEarlyStop &&
          existingReferenceIds.has(referenceId)
        ) {
          knownOnPage += 1;
          continue;
        }

        resolutions.push(row);
        newOnPage += 1;
      }

      log.info("Page scraped", {
        page: pagesVisited,
        onPage: pageRows.length,
        newCount: newOnPage,
        knownCount: knownOnPage,
        totalNew: resolutions.length,
      });

      if (canUseDatabaseEarlyStop && referenceIdsOnPage.length > 0) {
        const allReferencesAlreadyStored = referenceIdsOnPage.every(
          (referenceId) => existingReferenceIds.has(referenceId)
        );
        if (allReferencesAlreadyStored && newOnPage === 0) {
          consecutiveKnownPages += 1;
          if (consecutiveKnownPages >= options.earlyStopStreak) {
            log.info("Early-stop triggered", { consecutiveKnownPages });
            earlyStopped = true;
            break;
          }
        } else if (newOnPage > 0) {
          consecutiveKnownPages = 0;
        }
      }

      if (options.maxPages > 0 && pagesVisited >= options.maxPages) {
        log.info("Reached max pages", { maxPages: options.maxPages });
        break;
      }

      if (!(await goToNextPage(page))) {
        log.info("No next-page link — finished", { pagesVisited });
        break;
      }

      log.info("Moving to next page", { next: pagesVisited + 1 });
      await page
        .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
        .catch(() => {});
      await page
        .locator(DOCUMENTS_TABLE_SELECTOR)
        .waitFor({ state: "visible", timeout: TABLE_VISIBLE_TIMEOUT_MS });
      await page.waitForTimeout(PAGE_SETTLE_DELAY_MS);
    }
  } finally {
    await browser.close();
    log.info("Browser closed");
  }

  log.info("Scrape complete", {
    seconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    pagesVisited,
    newRows: resolutions.length,
    earlyStopped,
  });

  return {
    resolutions,
    pagesVisited,
    earlyStopped,
    usedDatabaseEarlyStop: canUseDatabaseEarlyStop,
  };
}

function toResolutionRecords(
  resolutions: ScrapedResolution[]
): GovernmentResolutionRecord[] {
  const records: GovernmentResolutionRecord[] = [];
  const seenReferenceIds = new Set<string>();

  for (const resolution of resolutions) {
    const record = toGovernmentResolutionRecord(resolution);
    if (!record || seenReferenceIds.has(record.ref_id)) continue;
    seenReferenceIds.add(record.ref_id);
    records.push(record);
  }

  return records;
}

// ── File I/O ──────────────────────────────────────────────────────────────────

async function loadResolutionsFromJson(
  filePath: string
): Promise<ScrapedResolution[]> {
  const raw = JSON.parse(await readFile(filePath, "utf-8")) as {
    resolutions?: unknown;
  };
  if (!Array.isArray(raw.resolutions)) {
    throw new Error(`${filePath}: expected { resolutions: [...] }`);
  }
  return raw.resolutions as ScrapedResolution[];
}

async function writeScrapeOutput(
  outputFile: string,
  resolutions: ScrapedResolution[],
  metadata: {
    earlyStopped: boolean;
    pagesVisited: number;
    usedDatabaseEarlyStop: boolean;
  }
): Promise<void> {
  const payload = {
    scrapedAt: new Date().toISOString(),
    earlyStopped: metadata.earlyStopped,
    pagesVisited: metadata.pagesVisited,
    usedDatabaseEarlyStop: metadata.usedDatabaseEarlyStop,
    resolutions,
  };
  log.info("Writing scrape output", {
    count: resolutions.length,
    file: outputFile,
  });
  await mkdir(dirname(outputFile), { recursive: true });
  await writeFile(outputFile, `${JSON.stringify(payload)}\n`, "utf-8");
}

async function prepareWhatsAppForNotifications(): Promise<void> {
  await waitAfterScrapeBeforeWhatsApp();
  try {
    await ensureWhatsAppReady();
    log.info("WhatsApp ready — notifications will be sent");
  } catch (error) {
    log.warn("WhatsApp not ready — matches will be logged only", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Public entry points ───────────────────────────────────────────────────────

/** Scrape (incrementally when possible), write JSON, then sync to Supabase. */
export async function scrapeAndSyncResolutions(): Promise<void> {
  const config = loadConfig();
  log.info("Starting full scrape run", { environment: config.environment });

  const {
    resolutions,
    pagesVisited,
    earlyStopped,
    usedDatabaseEarlyStop,
  } = await scrapeResolutions({
    earlyStopEnabled: config.scrape.earlyStopEnabled,
    earlyStopStreak: config.scrape.earlyStopStreak,
    maxPages: config.scrape.maxPages,
  });

  await writeScrapeOutput(config.scrapeOutputFile, resolutions, {
    earlyStopped,
    pagesVisited,
    usedDatabaseEarlyStop,
  });

  await prepareWhatsAppForNotifications();

  log.info("Starting Supabase sync");
  if (usedDatabaseEarlyStop) {
    await syncNewResolutionRecords(toResolutionRecords(resolutions));
  } else {
    await syncScrapedResolutions(resolutions);
  }
  log.info("Run complete");
}

/** Skip scraping — load the existing JSON file and re-sync to Supabase. */
export async function syncResolutionsFromFile(): Promise<void> {
  const config = loadConfig();
  log.info("Sync-only mode", { file: config.scrapeOutputFile });
  const resolutions = await loadResolutionsFromJson(config.scrapeOutputFile);
  log.info("Loaded rows from file", { count: resolutions.length });

  await prepareWhatsAppForNotifications();

  log.info("Starting Supabase sync");
  await syncScrapedResolutions(resolutions);
  log.info("Sync-only run complete");
}

// ── Standalone invocation ─────────────────────────────────────────────────────

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const syncOnlyFlag = process.argv.includes("--sync-only");
  (syncOnlyFlag ? syncResolutionsFromFile() : scrapeAndSyncResolutions()).catch(
    (error) => {
      createLogger("resolutionScraper").error("Fatal scrape error", error);
      process.exit(1);
    }
  );
}
