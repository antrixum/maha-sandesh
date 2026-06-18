import "dotenv/config";
import { chromium, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalRefNum, type ResolutionRow } from "./types.js";
import {
  findExistingRefIds,
  readSupabaseConfigForScrape,
  resolutionToGovResRow,
  syncNewGovResRows,
  syncScrapedRowsToSupabase,
  type GovResRow,
} from "./supabaseSync.js";
import { ensureWhatsAppReady, waitAfterScrapeBeforeWhatsApp } from "./whatsapp.js";

const LIST_URL = "https://gr.maharashtra.gov.in/1145/Government-Resolutions";
const DATA_TABLE = "#SitePH_dgvDocuments";
const OUTPUT_FILE =
  process.env.OUTPUT_FILE?.trim() || "government-resolutions.json";

// Tuned for slow VMs (e.g. GCP e2-micro). Playwright default is 30s.
const GOTO_TIMEOUT_MS = 240_000;
const NETWORK_IDLE_TIMEOUT_MS = 120_000;
const TABLE_VISIBLE_TIMEOUT_MS = 120_000;
const LANGUAGE_SWITCH_DELAY_MS = 3_000;
const PAGE_SETTLE_DELAY_MS = 2_000;

/**
 * Stop after N consecutive pages where every ref_id is already in the DB.
 * Does not assume ref_id sort order (refs are YYYYMMDD + random + dept).
 */
const SCRAPE_EARLY_STOP = process.env.SCRAPE_EARLY_STOP !== "0";
const SCRAPE_EARLY_STOP_STREAK =
  Number(process.env.SCRAPE_EARLY_STOP_STREAK || 2) || 2;
/** Safety cap on pages per run (0 = unlimited). */
const SCRAPE_MAX_PAGES =
  Number(process.env.SCRAPE_MAX_PAGES || 0) || 0;

function log(message: string, ...args: unknown[]): void {
  console.log(`[scraper] ${message}`, ...args);
}

// ── Browser helpers ───────────────────────────────────────────────────────────

function cultureButton(page: Page) {
  return page
    .locator("#HeaderMain1_SetCulture1_btn_Language")
    .or(
      page.locator(
        'input[type="submit"][name*="btn_Language"][name*="SetCulture"]'
      )
    );
}

async function clickEnglishIfNeeded(page: Page): Promise<void> {
  const btn = cultureButton(page);
  await btn.waitFor({ state: "attached", timeout: 0 });
  if ((await btn.getAttribute("value").catch(() => null))?.trim() !== "English") {
    log("Page already in English — skipping language switch");
    return;
  }
  log("Switching page language to English …");
  await btn.click({ force: true, timeout: 0 });
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(LANGUAGE_SWITCH_DELAY_MS);
  log("Language switched to English");
}

/**
 * Single `evaluate` call to extract all grid rows — avoids per-cell locators.
 * No nested arrow functions; tsx injects `__name` transforms that break browser context.
 */
async function extractGrid(page: Page): Promise<ResolutionRow[]> {
  const origin = page.url();
  return page.evaluate(
    ({ tableSelector, origin: o }) => {
      const grid = document.querySelector(tableSelector);
      if (!grid) return [];
      const nbsp = /\u00a0/g;
      const rows: {
        serialNumber: string;
        departmentName: string;
        title: string;
        referenceNumber: string;
        grDate: string;
        sizeKB: string;
        pdfLink: string;
      }[] = [];
      for (const tr of Array.from(grid.querySelectorAll("tr"))) {
        const tds = tr.querySelectorAll("td");
        if (tds.length < 7) continue;
        const serialNumber = (
          (tds[0] as HTMLElement).innerText ?? ""
        )
          .replace(nbsp, " ")
          .trim();
        if (!serialNumber || Number.isNaN(parseInt(serialNumber, 10))) continue;
        let pdfLink = (
          tds[6].querySelector("a")?.getAttribute("href") ?? ""
        ).trim();
        if (pdfLink && !/^https?:\/\//i.test(pdfLink)) {
          pdfLink = new URL(pdfLink, o).href;
        }
        rows.push({
          serialNumber,
          departmentName: (
            (tds[1] as HTMLElement).innerText ?? ""
          )
            .replace(nbsp, " ")
            .trim(),
          title: ((tds[2] as HTMLElement).innerText ?? "")
            .replace(nbsp, " ")
            .trim(),
          referenceNumber: (
            (tds[3] as HTMLElement).innerText ?? ""
          )
            .replace(nbsp, " ")
            .trim(),
          grDate: ((tds[4] as HTMLElement).innerText ?? "")
            .replace(nbsp, " ")
            .trim(),
          sizeKB: ((tds[5] as HTMLElement).innerText ?? "")
            .replace(nbsp, " ")
            .trim(),
          pdfLink,
        });
      }
      return rows;
    },
    { tableSelector: DATA_TABLE, origin }
  );
}

async function goToNextPage(page: Page): Promise<boolean> {
  const nextEn = page.getByRole("link", { name: /\bNext\b/i }).first();
  const nextMr = page.getByRole("link", { name: /पुढचा/ }).first();
  if (await nextEn.isVisible().catch(() => false)) {
    await nextEn.click();
    return true;
  }
  if (await nextMr.isVisible().catch(() => false)) {
    await nextMr.click();
    return true;
  }
  return false;
}

// ── Incremental scrape ──────────────────────────────────────────────────────────

type ScrapeResult = {
  /** Rows not yet stored in the DB (when early-stop uses DB checks). */
  resolutions: ResolutionRow[];
  pagesVisited: number;
  earlyStopped: boolean;
  /** True when per-page DB existence checks ran during the scrape. */
  usedDbEarlyStop: boolean;
};

/**
 * Scrapes list pages and keeps only rows whose ref_id is not in the DB.
 * Early-stop: after `streakTarget` consecutive pages with zero new ref_ids,
 * assuming the portal lists recent GRs first (ref_id order is not relied on).
 */
async function scrapeResolutions(opts: {
  earlyStop: boolean;
  streakTarget: number;
}): Promise<ScrapeResult> {
  const startedAt = Date.now();
  const resolutions: ResolutionRow[] = [];
  const seen = new Set<string>();
  let pagesVisited = 0;
  let earlyStopped = false;
  let consecutiveKnownPages = 0;
  const canUseDbEarlyStop = opts.earlyStop && readSupabaseConfigForScrape();

  log(`Launching browser (headless) — target: ${LIST_URL}`);
  if (canUseDbEarlyStop) {
    log(
      `Early-stop enabled — stop after ${opts.streakTarget} consecutive page(s) ` +
        "with no ref_ids new to the DB"
    );
  } else if (opts.earlyStop) {
    log(
      "Early-stop requested but Supabase is not configured — scanning all pages"
    );
  }

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(TABLE_VISIBLE_TIMEOUT_MS);
  await page.setViewportSize({ width: 1400, height: 900 });

  try {
    log("Navigating to list page …");
    await page.goto(LIST_URL, {
      waitUntil: "domcontentloaded",
      timeout: GOTO_TIMEOUT_MS,
    });
    await clickEnglishIfNeeded(page);
    await page
      .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
      .catch(() => {});
    await page
      .locator(DATA_TABLE)
      .waitFor({ state: "visible", timeout: TABLE_VISIBLE_TIMEOUT_MS });
    log("Document table ready — starting pagination");

    for (;;) {
      pagesVisited += 1;
      const pageRows = await extractGrid(page);

      const refsOnPage: string[] = [];
      for (const row of pageRows) {
        const ref = canonicalRefNum(row);
        if (ref && !seen.has(ref)) refsOnPage.push(ref);
      }

      let existingInDb = new Set<string>();
      if (canUseDbEarlyStop && refsOnPage.length > 0) {
        try {
          existingInDb = await findExistingRefIds(refsOnPage);
        } catch (err) {
          log(
            "DB existence check failed — continuing without early-stop for remaining pages:",
            err
          );
        }
      }

      let newOnPage = 0;
      let knownOnPage = 0;

      for (const row of pageRows) {
        const ref = canonicalRefNum(row);
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);

        if (canUseDbEarlyStop && existingInDb.has(ref)) {
          knownOnPage += 1;
          continue;
        }

        resolutions.push(row);
        newOnPage += 1;
      }

      log(
        `Page ${pagesVisited}: ${pageRows.length} row(s) on page, ` +
          `${newOnPage} new, ${knownOnPage} already in DB — running total ${resolutions.length}`
      );

      if (canUseDbEarlyStop && refsOnPage.length > 0) {
        const allRefsAlreadyStored = refsOnPage.every((ref) =>
          existingInDb.has(ref)
        );
        if (allRefsAlreadyStored && newOnPage === 0) {
          consecutiveKnownPages += 1;
          if (consecutiveKnownPages >= opts.streakTarget) {
            log(
              `Early-stop: ${consecutiveKnownPages} consecutive page(s) with no new ref_ids`
            );
            earlyStopped = true;
            break;
          }
        } else if (newOnPage > 0) {
          consecutiveKnownPages = 0;
        }
      }

      if (SCRAPE_MAX_PAGES > 0 && pagesVisited >= SCRAPE_MAX_PAGES) {
        log(`Reached SCRAPE_MAX_PAGES=${SCRAPE_MAX_PAGES} — stopping`);
        break;
      }

      if (!(await goToNextPage(page))) {
        log(`No next-page link — finished after ${pagesVisited} page(s)`);
        break;
      }

      log(`Moving to page ${pagesVisited + 1} …`);
      await page
        .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
        .catch(() => {});
      await page
        .locator(DATA_TABLE)
        .waitFor({ state: "visible", timeout: TABLE_VISIBLE_TIMEOUT_MS });
      await page.waitForTimeout(PAGE_SETTLE_DELAY_MS);
    }
  } finally {
    await browser.close();
    log("Browser closed");
  }

  log(
    `Scrape complete in ${((Date.now() - startedAt) / 1000).toFixed(1)}s — ` +
      `${pagesVisited} page(s), ${resolutions.length} new row(s)` +
      (earlyStopped ? " (early-stop)" : "")
  );

  return {
    resolutions,
    pagesVisited,
    earlyStopped,
    usedDbEarlyStop: canUseDbEarlyStop,
  };
}

function toGovResRows(rows: ResolutionRow[]): GovResRow[] {
  const out: GovResRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const payload = resolutionToGovResRow(row);
    if (!payload || seen.has(payload.ref_id)) continue;
    seen.add(payload.ref_id);
    out.push(payload);
  }
  return out;
}

// ── File I/O ──────────────────────────────────────────────────────────────────

async function loadResolutionsJson(filePath: string): Promise<ResolutionRow[]> {
  const raw = JSON.parse(await readFile(filePath, "utf-8")) as {
    resolutions?: unknown;
  };
  if (!Array.isArray(raw.resolutions)) {
    throw new Error(`${filePath}: expected { resolutions: [...] }`);
  }
  return raw.resolutions as ResolutionRow[];
}

async function writeScrapeOutput(
  resolutions: ResolutionRow[],
  meta: {
    earlyStopped: boolean;
    pagesVisited: number;
    usedDbEarlyStop: boolean;
  }
): Promise<void> {
  const payload = {
    scrapedAt: new Date().toISOString(),
    earlyStopped: meta.earlyStopped,
    pagesVisited: meta.pagesVisited,
    usedDbEarlyStop: meta.usedDbEarlyStop,
    resolutions,
  };
  log(`Writing ${resolutions.length} row(s) → ${OUTPUT_FILE}`);
  await mkdir(dirname(OUTPUT_FILE), { recursive: true });
  await writeFile(OUTPUT_FILE, `${JSON.stringify(payload)}\n`, "utf-8");
}

async function prepareWhatsAppForNotifications(): Promise<void> {
  await waitAfterScrapeBeforeWhatsApp();
  try {
    await ensureWhatsAppReady();
    log("WhatsApp ready — notifications will be sent");
  } catch (err) {
    log("WhatsApp not ready — matches will be logged only:", err);
  }
}

// ── Public entry points ───────────────────────────────────────────────────────

/** Scrape (incrementally when possible), write JSON, then sync to Supabase. */
export async function run(): Promise<void> {
  log("Starting full scrape run …");

  const { resolutions, pagesVisited, earlyStopped, usedDbEarlyStop } =
    await scrapeResolutions({
      earlyStop: SCRAPE_EARLY_STOP,
      streakTarget: SCRAPE_EARLY_STOP_STREAK,
    });

  await writeScrapeOutput(resolutions, {
    earlyStopped,
    pagesVisited,
    usedDbEarlyStop,
  });

  await prepareWhatsAppForNotifications();

  log("Starting Supabase sync …");
  if (usedDbEarlyStop) {
    await syncNewGovResRows(toGovResRows(resolutions));
  } else {
    await syncScrapedRowsToSupabase(resolutions);
  }
  log("Run complete");
}

/** Skip scraping — load the existing JSON file and re-sync to Supabase. */
export async function syncOnly(): Promise<void> {
  log(`Sync-only mode — loading ${OUTPUT_FILE}`);
  const rows = await loadResolutionsJson(OUTPUT_FILE);
  log(`Loaded ${rows.length} row(s) from ${OUTPUT_FILE}`);

  await prepareWhatsAppForNotifications();

  log("Starting Supabase sync …");
  await syncScrapedRowsToSupabase(rows);
  log("Sync-only run complete");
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
  (syncOnlyFlag ? syncOnly() : run()).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
