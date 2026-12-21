from playwright.sync_api import sync_playwright
import time
import re
import datetime
from database import save_resolutions
from list_rules import FixedPages, TodayPages, split_for_alerts, today_ist

GOVERNMENT_RESOLUTIONS_LIST_URL = "https://gr.maharashtra.gov.in/1145/Government-Resolutions"
DOCUMENTS_TABLE_SELECTOR = "#SitePH_dgvDocuments"
PAUSE_SECONDS = 2.0  # between list pages, to go easy on the GR site
SWEEP_PAGES = 15

def get_canonical_reference_id(reference_number: str):
    """
    Extracts the 18-digit reference ID from the raw string.
    """
    if not reference_number:
        return None
    match = re.search(r'\b(\d{18})\b', reference_number)
    return match.group(1) if match else None

def extract_resolutions_from_grid(page):
    """
    Evaluates JavaScript on the page to extract table rows.
    """
    return page.evaluate('''({ tableSelector, origin }) => {
        const grid = document.querySelector(tableSelector);
        if (!grid) return [];
        const nonBreakingSpace = /\u00a0/g;
        const rows = [];

        for (const tableRow of Array.from(grid.querySelectorAll("tr"))) {
            const cells = tableRow.querySelectorAll("td");
            if (cells.length < 7) continue;

            const serialNumber = (cells[0].innerText || "").replace(nonBreakingSpace, " ").trim();
            if (!serialNumber || isNaN(parseInt(serialNumber, 10))) continue;

            let pdfLink = (cells[6].querySelector("a")?.getAttribute("href") || "").trim();
            if (pdfLink && !/^https?:\\/\\//i.test(pdfLink)) {
                pdfLink = new URL(pdfLink, origin).href;
            }

            rows.push({
                serialNumber,
                departmentName: (cells[1].innerText || "").replace(nonBreakingSpace, " ").trim(),
                title: (cells[2].innerText || "").replace(nonBreakingSpace, " ").trim(),
                referenceNumber: (cells[3].innerText || "").replace(nonBreakingSpace, " ").trim(),
                grDate: (cells[4].innerText || "").replace(nonBreakingSpace, " ").trim(),
                sizeKB: (cells[5].innerText || "").replace(nonBreakingSpace, " ").trim(),
                pdfLink,
            });
        }
        return rows;
    }''', {"tableSelector": DOCUMENTS_TABLE_SELECTOR, "origin": page.url})

def go_to_next_page(page):
    """
    Clicks the next page button if available.
    """
    try:
        next_english = page.get_by_role("link", name=re.compile(r'\bNext\b', re.IGNORECASE)).first
        next_marathi = page.get_by_role("link", name=re.compile(r'पुढचा')).first
        
        if next_english.is_visible():
            next_english.click(timeout=10000)
            return True
        if next_marathi.is_visible():
            next_marathi.click(timeout=10000)
            return True
    except Exception as e:
        print(f"Next page click skipped: {e}")
        return False
        
    return False

def switch_to_english_if_needed(page):
    """
    Switches the page language to English if it's currently in Marathi.
    """
    language_button = page.locator("#HeaderMain1_SetCulture1_btn_Language").or_(
        page.locator('input[type="submit"][name*="btn_Language"][name*="SetCulture"]')
    )
    language_button.wait_for(state="attached", timeout=0)
    
    val = language_button.get_attribute("value")
    if val and val.strip() == "English":
        print("Switching page language to English")
        language_button.click(force=True, timeout=0)
        try:
            page.wait_for_load_state("domcontentloaded")
            time.sleep(3)
        except Exception:
            pass
    else:
        print("Page already in English")

def open_list(playwright):
    """A browser on the GR list, in English, as a visitor sees it (no search, no date filter:
    those need a captcha, which we never work around). Returns (browser, page)."""
    browser = playwright.chromium.launch(
        headless=True,
        args=[
            "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
            "--disable-software-rasterizer", "--js-flags=--max-old-space-size=512", "--no-zygote",
            "--disable-background-networking", "--disable-default-apps", "--disable-extensions",
        ],
    )
    page = browser.new_page()
    page.set_default_timeout(120000)
    page.set_viewport_size({"width": 1400, "height": 900})
    print("Navigating to list page...")
    page.goto(GOVERNMENT_RESOLUTIONS_LIST_URL, wait_until="domcontentloaded")
    switch_to_english_if_needed(page)
    try:
        page.wait_for_load_state("networkidle", timeout=120000)
    except Exception:  # noqa: BLE001 - the table check below decides
        pass
    page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible", timeout=120000)
    return browser, page


def read_list(page, reader) -> tuple[list[dict], int]:
    """Reads list pages while reader.read_another(rows of the page) says so.
    Returns (rows, each GR once, in list order; pages read)."""
    found: dict[str, dict] = {}
    pages = 0
    while True:
        pages += 1
        rows = []
        for row in extract_resolutions_from_grid(page):
            ref_id = get_canonical_reference_id(row["referenceNumber"])
            if ref_id:
                rows.append({"reference_id": ref_id, "title": row["title"], "department": row["departmentName"],
                             "date": row["grDate"], "url": row["pdfLink"]})
                found.setdefault(ref_id, rows[-1])
        print(f"Page {pages}: {len(rows)} GRs ({', '.join(sorted({r['date'] for r in rows}))}), {len(found)} so far", flush=True)
        if not reader.read_another(rows):
            break
        try:
            if not go_to_next_page(page):
                print(f"No next-page link after page {pages}")
                break
            try:
                page.wait_for_load_state("networkidle", timeout=30000)
            except Exception:  # noqa: BLE001 - the table check below decides
                pass
            page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible", timeout=30000)
            time.sleep(PAUSE_SECONDS)
        except Exception as page_err:  # noqa: BLE001 - keep what was read
            print(f"Pagination stopped after page {pages}: {page_err}")
            break
    return list(found.values()), pages


def run_scraper(mode: str = "today", pages: int = SWEEP_PAGES, return_stats: bool = False):
    """mode "today": the regular scrape (until past today's GRs, plus a page); "sweep": `pages` pages.
    Returns the new GRs to alert, classified; older new GRs are saved here without an alert."""
    from classifier import ClassificationTelemetry
    from database import get_existing_reference_ids, is_database_configured

    today = today_ist()
    reader = TodayPages(today) if mode == "today" else FixedPages(pages)
    print(f"=== {mode}: reading the GR list (today is {today:%d-%m-%Y} IST) ===")
    with sync_playwright() as p:
        browser, page = open_list(p)
        try:
            scraped, pages_visited = read_list(page, reader)
        finally:
            browser.close()
            print("Browser closed.")

    telemetry = ClassificationTelemetry()
    saved_quietly = 0
    if not is_database_configured():
        print("[Classifier] DATABASE_URL NOT configured — skipping classification to prevent redundant token consumption.")
        to_alert = scraped
    else:
        try:
            existing = get_existing_reference_ids([r["reference_id"] for r in scraped])
            new_rows = [r for r in scraped if r["reference_id"] not in existing]
        except Exception as e:  # noqa: BLE001 - try again next time rather than alert twice
            print(f"[Classifier] Database check error ({e}) — skipping this run.")
            new_rows = []
        to_alert, quiet = split_for_alerts(new_rows, today)
        print(f"Found {len(new_rows)} new GR(s) among {len(scraped)}: {len(to_alert)} recent enough to alert, {len(quiet)} older.")
        if quiet:
            saved_quietly = save_resolutions(quiet)
            print(f"Saved {saved_quietly} older GR(s) without alerts: {', '.join(r['reference_id'] for r in quiet[:20])}")
        if to_alert:
            try:
                from classifier import process_resolution_batch
                to_alert = process_resolution_batch(to_alert, telemetry=telemetry)
            except Exception as e:  # noqa: BLE001 - alert unclassified rather than not at all
                print(f"Classifier/Discord broadcast error: {e}", flush=True)
        else:
            print("[Classifier] 0 new rows to classify — zero LLM tokens used.")

    print(f"Scrape complete: {len(to_alert)} new row(s) to alert, {saved_quietly} saved quietly, {pages_visited} page(s)")
    stats = {
        "mode": mode,
        "total_scraped": len(scraped),
        "new_count": len(to_alert),
        "saved_quietly": saved_quietly,
        "already_known_count": len(scraped) - len(to_alert) - saved_quietly,
        "pages_visited": pages_visited,
        "llm_calls_count": telemetry.llm_calls_count,
        "regex_bypass_count": telemetry.regex_bypass_count,
        "failed_calls_count": telemetry.failed_calls_count,
        "models_used": telemetry.models_used,
        "audience_counts": telemetry.audience_counts,
    }
    return {"resolutions": to_alert, "stats": stats} if return_stats else to_alert


if __name__ == "__main__":
    from database import init_db
    init_db()
    res = run_scraper("today", return_stats=True)
    from classifier import send_discord_heartbeat
    send_discord_heartbeat(res["stats"])
