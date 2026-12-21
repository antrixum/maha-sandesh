import "dotenv/config";
import { chromium, type Page } from "playwright";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";
import {
  getCanonicalReferenceId,
  type ScrapedResolution,
} from "../domain/resolution.js";
import {
  findExistingReferenceIds,
  isDatabaseConfigured,
  syncNewResolutionRecords,
  syncScrapedResolutions,
  toGovernmentResolutionRecord,
  type GovernmentResolutionRecord,
} from "../repositories/resolutionRepository.js";
import {
  waitAfterScrapeBeforeWhatsApp,
} from "./whatsappClient.js";
import { ensureAlertSenderReady } from "./messageSender.js";

const log = createLogger("resolutionScraper");

const GOVERNMENT_RESOLUTIONS_LIST_URL =
  "https://gr.maharashtra.gov.in/1145/Government-Resolutions";
const DOCUMENTS_TABLE_SELECTOR = "#SitePH_dgvDocuments";

const PAGE_GOTO_TIMEOUT_MS = 240_000;
const NETWORK_IDLE_TIMEOUT_MS = 120_000;
const TABLE_VISIBLE_TIMEOUT_MS = 120_000;
const LANGUAGE_SWITCH_DELAY_MS = 3_000;
const PAGE_SETTLE_DELAY_MS = 2_000;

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

type ScrapeResult = {
  resolutions: ScrapedResolution[];
  pagesVisited: number;
  earlyStopped: boolean;
  usedDatabaseEarlyStop: boolean;
};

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
    options.earlyStopEnabled && isDatabaseConfigured();

  log.info("Launching browser");
  if (canUseDatabaseEarlyStop) {
    log.info(`Early-stop enabled (streak ${options.earlyStopStreak})`);
  } else if (options.earlyStopEnabled) {
    log.warn("Early-stop requested but the database is not configured");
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
            `Database existence check failed — continuing without early-stop: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }

      let newOnPage = 0;

      for (const row of pageRows) {
        const referenceId = getCanonicalReferenceId(row);
        if (!referenceId || seenReferenceIds.has(referenceId)) continue;
        seenReferenceIds.add(referenceId);

        if (
          canUseDatabaseEarlyStop &&
          existingReferenceIds.has(referenceId)
        ) {
          continue;
        }

        resolutions.push(row);
        newOnPage += 1;
      }

      log.info(
        `Page ${pagesVisited}: ${newOnPage} new (total ${resolutions.length})`
      );

      if (canUseDatabaseEarlyStop && referenceIdsOnPage.length > 0) {
        const allReferencesAlreadyStored = referenceIdsOnPage.every(
          (referenceId) => existingReferenceIds.has(referenceId)
        );
        if (allReferencesAlreadyStored && newOnPage === 0) {
          consecutiveKnownPages += 1;
          if (consecutiveKnownPages >= options.earlyStopStreak) {
            log.info("Early-stop triggered");
            earlyStopped = true;
            break;
          }
        } else if (newOnPage > 0) {
          consecutiveKnownPages = 0;
        }
      }

      if (options.maxPages > 0 && pagesVisited >= options.maxPages) {
        log.info(`Reached max pages (${options.maxPages})`);
        break;
      }

      if (!(await goToNextPage(page))) {
        log.info(`No next-page link — finished after ${pagesVisited} page(s)`);
        break;
      }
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

  log.info(
    `Scrape complete: ${resolutions.length} new row(s) in ${pagesVisited} page(s)` +
      ` (${((Date.now() - startedAt) / 1000).toFixed(1)}s)` +
      (earlyStopped ? " [early-stop]" : "")
  );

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
  log.info(`Writing ${resolutions.length} row(s) to ${outputFile}`);
  await mkdir(dirname(outputFile), { recursive: true });
  await writeFile(outputFile, `${JSON.stringify(payload)}\n`, "utf-8");
}

async function prepareWhatsAppForNotifications(): Promise<void> {
  await waitAfterScrapeBeforeWhatsApp();
  try {
    await ensureAlertSenderReady();
    log.info("WhatsApp ready — notifications will be sent");
  } catch (error) {
    log.warn(
      `WhatsApp not ready — matches will be logged only: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/** Which read of the GR list (worker/python_service/list_rules.py): the regular scrape, or a sweep of N pages. */
export type ScrapeKind = { name: string; pages?: number };
export const REGULAR_SCRAPE: ScrapeKind = { name: "scrape" };

export type ScrapeSyncResult = {
  newCount: number;
  /** Older new GRs saved without an alert. */
  savedQuietly: number;
  totalScraped: number;
  pagesVisited: number;
  llmCallsCount: number;
  regexBypassCount: number;
  audienceCounts?: Record<string, number>;
  modelsUsed?: Record<string, number>;
};

export async function scrapeAndSyncResolutions(kind: ScrapeKind = REGULAR_SCRAPE): Promise<ScrapeSyncResult> {
  const config = loadConfig();
  log.info(`Starting ${kind.name} via Python Microservice (${config.environment})`);

  log.info(`Starting Python server...`);
  const pythonDir = resolve(process.cwd(), "python_service");
  const isWin = process.platform === "win32";
  const binDir = isWin ? "Scripts" : "bin";
  const uvicornBin = isWin ? "uvicorn.exe" : "uvicorn";

  const candidateUvicornPaths = [
    resolve(pythonDir, ".venv", binDir, uvicornBin),
    resolve(process.cwd(), ".venv", binDir, uvicornBin),
    ...(process.env.VIRTUAL_ENV ? [resolve(process.env.VIRTUAL_ENV, binDir, uvicornBin)] : []),
    "uvicorn",
  ];

  const uvicornPath = candidateUvicornPaths.find(p => p === "uvicorn" || existsSync(p)) || candidateUvicornPaths[0];
  log.info(`Using uvicorn executable at: ${uvicornPath}`);

  const pythonEnv: Record<string, string | undefined> = {
    ...process.env,
    PYTHONUNBUFFERED: "1",
    APP_ENV: config.environment,
    DATABASE_URL: config.database?.url || "",
  };

  const serverProcess = spawn(uvicornPath, ["api:app", "--port", "8000"], {
    cwd: pythonDir,
    env: pythonEnv
  });

  let serverReady = false;

  try {
    const pythonLog = createLogger("python-api");
    const capturedStderr: string[] = [];

    await new Promise<void>((resolvePromise, rejectPromise) => {
      const timeout = setTimeout(() => {
        if (!serverReady) {
          const stderrSummary = capturedStderr.length ? `\nStderr output:\n${capturedStderr.slice(-10).join("\n")}` : "";
          rejectPromise(new Error(`Python server took too long to start (15s). Path: ${uvicornPath}${stderrSummary}`));
        }
      }, 15000);

      serverProcess.on("error", (err) => {
        clearTimeout(timeout);
        rejectPromise(new Error(`Failed to launch uvicorn process (${uvicornPath}): ${err.message}`));
      });

      serverProcess.stdout?.on("data", (data: Buffer) => {
        const text = data.toString();
        text.split("\n").forEach(line => {
          if (line.trim()) pythonLog.info(line.trim());
        });
        if (text.includes("Application startup complete.")) {
          serverReady = true;
          clearTimeout(timeout);
          resolvePromise();
        }
      });
      serverProcess.stderr?.on("data", (data: Buffer) => {
        const text = data.toString();
        text.split("\n").forEach(line => {
          if (line.trim()) {
            capturedStderr.push(line.trim());
            pythonLog.info(line.trim());
          }
        });
        if (text.includes("Application startup complete.")) {
          serverReady = true;
          clearTimeout(timeout);
          resolvePromise();
        }
      });
      serverProcess.on("exit", (code) => {
        if (!serverReady) {
          clearTimeout(timeout);
          const stderrSummary = capturedStderr.length ? `\nStderr:\n${capturedStderr.slice(-10).join("\n")}` : "";
          rejectPromise(new Error(`Python server exited early with code ${code}.${stderrSummary}`));
        }
      });
    });

    log.info(`Fetching data from Python server...`);
    const path = kind.pages ? `/api/scrape/sweep?pages=${kind.pages}` : "/api/scrape/today";
    const response = await fetch(`http://127.0.0.1:8000${path}`);
    if (!response.ok) {
      throw new Error(`Python API failed with status ${response.status}`);
    }
    const rawData = await response.json();
    let resolutions: ScrapedResolution[] = [];
    let stats: {
      total_scraped?: number;
      new_count?: number;
      already_known_count?: number;
      pages_visited?: number;
      saved_quietly?: number;
      llm_calls_count?: number;
      regex_bypass_count?: number;
      failed_calls_count?: number;
      audience_counts?: Record<string, number>;
      models_used?: Record<string, number>;
    } | null = null;

    if (Array.isArray(rawData)) {
      resolutions = rawData as ScrapedResolution[];
    } else if (rawData && typeof rawData === "object" && "resolutions" in rawData) {
      resolutions = ((rawData as any).resolutions as ScrapedResolution[]) || [];
      stats = (rawData as any).stats || null;
    }
    
    log.info(`Received ${resolutions.length} new resolution(s) from Python API`);

    let fallbackLlmCalls = 0;
    let fallbackRegexBypasses = 0;
    for (const r of resolutions) {
      if (r.classification?.source === "PHASE_0_REGEX") {
        fallbackRegexBypasses += 1;
      } else if (r.classification?.source) {
        fallbackLlmCalls += 1;
      }
    }

    const llmCallsCount = stats?.llm_calls_count ?? fallbackLlmCalls;
    const regexBypassCount = stats?.regex_bypass_count ?? fallbackRegexBypasses;
    const totalScraped = stats?.total_scraped ?? resolutions.length;
    const pagesVisited = stats?.pages_visited ?? 1;
    const audienceCounts = stats?.audience_counts;
    const modelsUsed = stats?.models_used;

    await writeScrapeOutput(config.scrapeOutputFile, resolutions, {
      earlyStopped: false,
      pagesVisited,
      usedDatabaseEarlyStop: true,
    });

    await prepareWhatsAppForNotifications();

    log.info("Starting database sync");
    const newCount = await syncNewResolutionRecords(toResolutionRecords(resolutions));
    log.info("Run complete");
    return {
      newCount,
      savedQuietly: stats?.saved_quietly ?? 0,
      totalScraped,
      pagesVisited,
      llmCallsCount,
      regexBypassCount,
      audienceCounts,
      modelsUsed
    };
  } catch (error) {
    log.error("Failed to scrape using Python API", error);
    throw error;
  } finally {
    log.info(`Shutting down Python server...`);
    serverProcess.kill();
  }
}

export async function syncResolutionsFromFile(): Promise<ScrapeSyncResult> {
  const config = loadConfig();
  log.info(`Sync-only mode — loading ${config.scrapeOutputFile}`);
  const resolutions = await loadResolutionsFromJson(config.scrapeOutputFile);
  log.info(`Loaded ${resolutions.length} row(s) from file`);

  await prepareWhatsAppForNotifications();

  log.info("Starting database sync");
  const newCount = await syncScrapedResolutions(resolutions);
  log.info("Sync-only run complete");
  return {
    newCount,
    savedQuietly: 0,
    totalScraped: resolutions.length,
    pagesVisited: 1,
    llmCallsCount: 0,
    regexBypassCount: 0
  };
}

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
