import "dotenv/config";
import { chromium, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalRefNum, type ResolutionRow } from "./types.js";
import { syncScrapedRowsToSupabase } from "./supabaseSync.js";
import { initWhatsApp, isWhatsAppReady } from "./whatsapp.js";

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

// ── Deduplication ─────────────────────────────────────────────────────────────

function collectUniqueResolutions(rows: ResolutionRow[]): ResolutionRow[] {
  const seen = new Set<string>();
  const out: ResolutionRow[] = [];
  for (const row of rows) {
    const k =
      canonicalRefNum(row) ?? row.referenceNumber.replace(/\s+/g, "").trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(row);
  }
  const duplicates = rows.length - out.length;
  if (duplicates > 0) {
    log(`Removed ${duplicates} duplicate row(s) — ${out.length} unique remaining`);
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

// ── Scraping ──────────────────────────────────────────────────────────────────

async function scrapeAllPages(): Promise<ResolutionRow[]> {
  const startedAt = Date.now();
  const resolutions: ResolutionRow[] = [];

  log(`Launching browser (headless) — target: ${LIST_URL}`);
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

    let pageNum = 1;
    for (;;) {
      const pageRows = await extractGrid(page);
      resolutions.push(...pageRows);
      log(
        `Page ${pageNum}: extracted ${pageRows.length} row(s) — running total ${resolutions.length}`
      );

      if (!(await goToNextPage(page))) {
        log(`No next-page link — finished after ${pageNum} page(s)`);
        break;
      }

      log(`Moving to page ${pageNum + 1} …`);
      pageNum += 1;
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

  const unique = collectUniqueResolutions(resolutions);
  log(
    `Scrape complete in ${((Date.now() - startedAt) / 1000).toFixed(1)}s — ` +
      `${resolutions.length} raw row(s), ${unique.length} unique`
  );
  return unique;
}

// ── Public entry points ───────────────────────────────────────────────────────

/** Start WhatsApp after Playwright closes so both Chromiums don't compete for RAM. */
async function ensureWhatsAppReady(): Promise<void> {
  if (isWhatsAppReady()) return;
  log("WhatsApp not ready — initialising before notifications …");
  try {
    await initWhatsApp();
    log("WhatsApp ready — notifications will be sent");
  } catch (err) {
    log("WhatsApp init failed — matches will be logged only:", err);
  }
}

/** Scrape all pages, write to JSON, then sync to Supabase. */
export async function run(): Promise<void> {
  log("Starting full scrape run …");
  const resolutions = await scrapeAllPages();

  const payload = { resolutions, scrapedAt: new Date().toISOString() };
  log(`Writing ${resolutions.length} row(s) → ${OUTPUT_FILE}`);
  await mkdir(dirname(OUTPUT_FILE), { recursive: true });
  await writeFile(
    OUTPUT_FILE,
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf-8"
  );
  log(`Saved ${resolutions.length} unique row(s) → ${OUTPUT_FILE}`);

  await ensureWhatsAppReady();
  log("Starting Supabase sync …");
  await syncScrapedRowsToSupabase(resolutions);
  log("Run complete");
}

/** Skip scraping — load the existing JSON file and re-sync to Supabase. */
export async function syncOnly(): Promise<void> {
  log(`Sync-only mode — loading ${OUTPUT_FILE}`);
  const rows = await loadResolutionsJson(OUTPUT_FILE);
  log(`Loaded ${rows.length} row(s) from ${OUTPUT_FILE}`);

  await ensureWhatsAppReady();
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
