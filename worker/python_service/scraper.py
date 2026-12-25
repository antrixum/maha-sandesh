import argparse
import json
import re
import time

from playwright.sync_api import sync_playwright

from database import get_existing_reference_ids, save_labels, save_resolutions, unlabelled
from list_rules import FixedPages, TodayPages, split_for_alerts, today_ist

GOVERNMENT_RESOLUTIONS_LIST_URL = "https://gr.maharashtra.gov.in/1145/Government-Resolutions"
DOCUMENTS_TABLE_SELECTOR = "#SitePH_dgvDocuments"
PAUSE_SECONDS = 2.0  # between list pages, to go easy on the GR site
SWEEP_PAGES = 15
LABEL_LIMIT = 60  # GRs labelled in one run; the rest wait for the next

def get_canonical_reference_id(reference_number: str, pdf_link: str = ""):
    """The GR's 18-digit number, from its own column or else from the PDF's file name."""
    match = re.search(r'\b(\d{18})\b', reference_number or "") or re.search(r'/(\d{18})\.+pdf', pdf_link or "", re.IGNORECASE)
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
    language_button.wait_for(state="attached", timeout=60000)
    
    val = language_button.get_attribute("value")
    if val and val.strip() == "English":
        print("Switching page language to English")
        language_button.click(force=True, timeout=60000)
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
            ref_id = get_canonical_reference_id(row["referenceNumber"], row["pdfLink"])
            if not ref_id:
                print(f"Skipped a row without a GR number: {row['referenceNumber']!r} {row['pdfLink']}")
            else:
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


def run_scraper(mode: str = "today", pages: int = SWEEP_PAGES, alerts: bool = True) -> dict:
    """mode "today": the regular scrape (until past today's GRs, plus a page); "sweep": `pages` pages.

    New GRs are saved at once. The recent ones are then labelled with Gemini, together with any
    whose labelling failed before, and (unless alerts are off) wait in pending_alerts for the Node
    side to send; older ones are saved without an alert. Returns the figures for the health page."""
    from classifier import ClassificationTelemetry, label

    today = today_ist()
    reader = TodayPages(today) if mode == "today" else FixedPages(pages)
    print(f"=== {mode}: reading the GR list (today is {today:%d-%m-%Y} IST) ===", flush=True)
    with sync_playwright() as p:
        browser, page = open_list(p)
        try:
            scraped, pages_visited = read_list(page, reader)
        finally:
            browser.close()
    if not scraped:
        raise RuntimeError("The GR list page showed no GRs")

    existing = get_existing_reference_ids([r["reference_id"] for r in scraped])
    new_rows = [r for r in scraped if r["reference_id"] not in existing]
    recent, older = split_for_alerts(new_rows, today)
    quiet = save_resolutions(older)
    new_ids = save_resolutions(recent, alert=alerts)
    print(f"Saved {len(new_ids)} recent and {len(quiet)} older new GR(s) of {len(scraped)} read", flush=True)

    telemetry = ClassificationTelemetry()
    unlabelled_left = label(unlabelled(new_ids, LABEL_LIMIT), telemetry, save_labels)
    return {
        "newCount": len(new_ids),
        "savedQuietly": len(quiet),
        "totalScraped": len(scraped),
        "pagesVisited": pages_visited,
        "unlabelled": unlabelled_left,
        "llmCallsCount": telemetry.llm_calls_count,
        "failedCallsCount": telemetry.failed_calls_count,
        "regexBypassCount": telemetry.regex_bypass_count,
        "modelsUsed": telemetry.models_used,
        "audienceCounts": telemetry.audience_counts,
    }


if __name__ == "__main__":
    # Started by the Node side for each scrape (src/services/scraper.ts), which reads the last line
    # and stops this process when it takes too long.
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["today", "sweep"])
    parser.add_argument("--pages", type=int, default=SWEEP_PAGES)
    parser.add_argument("--no-alerts", action="store_true", help="save the new GRs without queueing alerts")
    args = parser.parse_args()
    result = run_scraper(args.mode, max(1, min(args.pages, 200)), alerts=not args.no_alerts)
    print("RESULT " + json.dumps(result), flush=True)
