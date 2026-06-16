import "dotenv/config";
import { chromium, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalRefNum, type ResolutionRow } from "./types.js";
import {
  fetchMaxRefIdFromDb,
  resolutionToGovResRow,
  syncNewGovResRows,
  syncScrapedRowsToSupabase,
  type GovResRow,
} from "./supabaseSync.js";
import { ensureWhatsAppReady } from "./whatsapp.js";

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

/** Stop pagination once a page has no rows newer than the DB high-water mark. */
const SCRAPE_EARLY_STOP = process.env.SCRAPE_EARLY_STOP !== "0";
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
  /** Raw scraped rows (only new when early-stop is on). */
  resolutions: ResolutionRow[];
  pagesVisited: number;
  earlyStopped: boolean;
};

/**
 * Scrapes list pages newest-first. When `maxRefId` is set and early-stop is
 * enabled, stops once a full page has no rows newer than the DB high-water mark.
 * Only matching rows are kept — not the entire catalog.
 */
async function scrapeResolutions(opts: {
  maxRefId: string | null;
  earlyStop: boolean;
}): Promise<ScrapeResult> {
  const startedAt = Date.now();
  const resolutions: ResolutionRow[] = [];
  const seen = new Set<string>();
  let pagesVisited = 0;
  let earlyStopped = false;

  log(`Launching browser (headless) — target: ${LIST_URL}`);
  if (opts.earlyStop && opts.maxRefId) {
    log(`Early-stop enabled — DB high-water ref_id=${opts.maxRefId}`);
  } else if (opts.earlyStop) {
    log("Early-stop enabled — empty DB, will scan all pages this run");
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
      let newOnPage = 0;

      for (const row of pageRows) {
        const ref = canonicalRefNum(row);
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);
        if (opts.earlyStop && opts.maxRefId && ref <= opts.maxRefId) continue;
        resolutions.push(row);
        newOnPage += 1;
      }

      log(
        `Page ${pagesVisited}: ${pageRows.length} row(s) on page, ` +
          `${newOnPage} new — running total ${resolutions.length}`
      );

      if (
        opts.earlyStop &&
        opts.maxRefId &&
        pageRows.length > 0 &&
        newOnPage === 0
      ) {
        log(
          `Early-stop: page ${pagesVisited} has no rows newer than ${opts.maxRefId}`
        );
        earlyStopped = true;
        break;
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

  return { resolutions, pagesVisited, earlyStopped };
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
  meta: { maxRefId: string | null; earlyStopped: boolean; pagesVisited: number }
): Promise<void> {
  const payload = {
    scrapedAt: new Date().toISOString(),
    maxRefId: meta.maxRefId,
    earlyStopped: meta.earlyStopped,
    pagesVisited: meta.pagesVisited,
    resolutions,
  };
  log(`Writing ${resolutions.length} row(s) → ${OUTPUT_FILE}`);
  await mkdir(dirname(OUTPUT_FILE), { recursive: true });
  // Compact JSON — pretty-print doubles memory and disk for large catalogs.
  await writeFile(OUTPUT_FILE, `${JSON.stringify(payload)}\n`, "utf-8");
}

async function prepareWhatsAppForNotifications(): Promise<void> {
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

  let maxRefId: string | null = null;
  if (SCRAPE_EARLY_STOP) {
    try {
      maxRefId = await fetchMaxRefIdFromDb();
    } catch (err) {
      log("Could not read DB high-water ref_id — scraping all pages:", err);
    }
  }

  const { resolutions, pagesVisited, earlyStopped } = await scrapeResolutions({
    maxRefId,
    earlyStop: SCRAPE_EARLY_STOP,
  });

  await writeScrapeOutput(resolutions, {
    maxRefId,
    earlyStopped,
    pagesVisited,
  });

  await prepareWhatsAppForNotifications();

  log("Starting Supabase sync …");
  if (SCRAPE_EARLY_STOP && maxRefId !== null) {
    const payloads = toGovResRows(resolutions);
    await syncNewGovResRows(payloads);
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
