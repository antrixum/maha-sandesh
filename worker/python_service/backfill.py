"""Saves the newest GRs on the GR site to the grs table, page by page (task C.09).

  python backfill.py --pages 50        the newest 50 list pages (10 GRs each)

The site's search form needs a captcha, so its date filter cannot be used: this reads the
public list as a visitor sees it, newest first (by date, then grouped by department), with
a pause between pages. GRs already in grs are left alone. Nothing is classified and no
WhatsApp alert is sent: alerts only go out for GRs the regular scrape finds. The knowledge
service's auto-queue then indexes the new rows for the chat.
"""
import argparse

from playwright.sync_api import sync_playwright

from database import save_resolutions
from list_rules import FixedPages
from scraper import open_list, read_list


def backfill(pages: int) -> dict:
    with sync_playwright() as p:
        browser, page = open_list(p)
        try:
            found, visited = read_list(page, FixedPages(pages))
        finally:
            browser.close()
    saved = len(save_resolutions(found))
    result = {"pages": visited, "found": len(found), "saved": saved}
    print(f"Done: {result['found']} GRs on {visited} page(s), {saved} new in the database", flush=True)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pages", type=int, required=True, help="how many list pages to read, newest first")
    backfill(max(1, parser.parse_args().pages))
