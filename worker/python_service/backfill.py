"""Saves the newest GRs on the GR site to the grs table, page by page (task C.09).

  python backfill.py --pages 50        the newest 50 list pages (10 GRs each)

The site's search form needs a captcha, so its date filter cannot be used: this reads the
public list as a visitor sees it, newest first (by date, then grouped by department), with
a pause between pages. GRs already in grs are left alone. Nothing is classified and no
WhatsApp alert is sent: alerts only go out for GRs the regular scrape finds. The knowledge
service's auto-queue then indexes the new rows for the chat.
"""
import argparse
import time

from playwright.sync_api import sync_playwright

from database import save_resolutions
from scraper import (DOCUMENTS_TABLE_SELECTOR, GOVERNMENT_RESOLUTIONS_LIST_URL, extract_resolutions_from_grid,
                     get_canonical_reference_id, go_to_next_page, switch_to_english_if_needed)

PAUSE_SECONDS = 2.0  # between list pages, to go easy on the GR site


def backfill(pages: int) -> dict:
    found: dict[str, dict] = {}
    visited = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"])
        page = browser.new_page()
        page.set_default_timeout(120000)
        try:
            page.goto(GOVERNMENT_RESOLUTIONS_LIST_URL, wait_until="domcontentloaded")
            switch_to_english_if_needed(page)
            page.wait_for_load_state("networkidle")
            page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible")
            while visited < pages:
                visited += 1
                rows = extract_resolutions_from_grid(page)
                for row in rows:
                    ref_id = get_canonical_reference_id(row["referenceNumber"])
                    if ref_id:
                        found.setdefault(ref_id, {"reference_id": ref_id, "title": row["title"], "department": row["departmentName"],
                                                  "date": row["grDate"], "url": row["pdfLink"]})
                dates = sorted({r["grDate"] for r in rows})
                print(f"Page {visited}: {len(rows)} GRs ({', '.join(dates)}), {len(found)} so far", flush=True)
                if visited >= pages or not go_to_next_page(page):
                    break
                try:
                    page.wait_for_load_state("networkidle", timeout=30000)
                except Exception:  # noqa: BLE001 - the table check below decides
                    pass
                page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible", timeout=30000)
                time.sleep(PAUSE_SECONDS)
        finally:
            browser.close()
    saved = save_resolutions(list(found.values()))
    result = {"pages": visited, "found": len(found), "saved": saved}
    print(f"Done: {result['found']} GRs on {visited} page(s), {saved} new in the database", flush=True)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pages", type=int, required=True, help="how many list pages to read, newest first")
    backfill(max(1, parser.parse_args().pages))
