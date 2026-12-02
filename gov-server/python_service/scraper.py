from playwright.sync_api import sync_playwright
import time
import re
import datetime
from database import get_reference_ids_by_department, save_resolutions

GOVERNMENT_RESOLUTIONS_LIST_URL = "https://gr.maharashtra.gov.in/1145/Government-Resolutions"
DOCUMENTS_TABLE_SELECTOR = "#SitePH_dgvDocuments"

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

def run_scraper(
    early_stop_streak=3,
    max_pages=999999,
    from_date: datetime.date = None,
    to_date: datetime.date = None,
    sync_db: bool = False,
    return_stats: bool = False
):
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--disable-software-rasterizer",
                "--js-flags=--max-old-space-size=512",
                "--no-zygote",
                "--disable-background-networking",
                "--disable-default-apps",
                "--disable-extensions",
            ]
        )
        page = browser.new_page()
        page.set_default_timeout(120000)
        page.set_viewport_size({"width": 1400, "height": 900})
        
        try:
            print("Navigating to list page...")
            page.goto(GOVERNMENT_RESOLUTIONS_LIST_URL, wait_until="domcontentloaded")
            switch_to_english_if_needed(page)
            
            try:
                page.wait_for_load_state("networkidle", timeout=120000)
            except Exception:
                pass
                
            if from_date and to_date:
                print(f"Applying date filter: {from_date.strftime('%d/%m/%Y')} to {to_date.strftime('%d/%m/%Y')}")
                page.evaluate(f'document.getElementById("SitePH_txtFromDate").value = "{from_date.strftime("%d/%m/%Y")}"')
                page.evaluate(f'document.getElementById("SitePH_txtToDate").value = "{to_date.strftime("%d/%m/%Y")}"')
                # 1 = GR Date, 2 = Upload Date
                page.evaluate('document.getElementById("SitePH_rblDateFilter_1").checked = true')
                page.locator("#SitePH_btnSearch").click()
                try:
                    page.wait_for_load_state("networkidle", timeout=120000)
                    time.sleep(3)
                except Exception:
                    pass
                
            page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible", timeout=120000)
            print("Document table ready — starting pagination")
            
            pages_visited = 0
            
            # Phase 1: Scrape blindly
            all_scraped_rows = []
            
            while True:
                pages_visited += 1
                page_rows = extract_resolutions_from_grid(page)
                
                print(f"Scraping page {pages_visited}...")
                
                for row in page_rows:
                    ref_id = get_canonical_reference_id(row['referenceNumber'])
                    if not ref_id:
                        continue
                    
                    all_scraped_rows.append({
                        "reference_id": ref_id,
                        "title": row["title"],
                        "department": row["departmentName"],
                        "date": row["grDate"],
                        "url": row["pdfLink"]
                    })
                
                if pages_visited >= max_pages:
                    print(f"Reached max pages ({max_pages})")
                    break
                    
                try:
                    if not go_to_next_page(page):
                        print(f"No next-page link — finished scraping after {pages_visited} page(s)")
                        break
                        
                    try:
                        page.wait_for_load_state("networkidle", timeout=25000)
                    except Exception:
                        pass
                    page.locator(DOCUMENTS_TABLE_SELECTOR).wait_for(state="visible", timeout=25000)
                    time.sleep(2)
                except Exception as page_err:
                    print(f"Pagination stopped after page {pages_visited}: {page_err}")
                    break
                
            from classifier import ClassificationTelemetry
            telemetry = ClassificationTelemetry()

            if not sync_db:
                print(f"Scraped {len(all_scraped_rows)} row(s) — checking for new records")
                from database import is_supabase_configured
                if not is_supabase_configured():
                    print("[Classifier] Supabase credentials NOT configured — skipping classification to prevent redundant token consumption.")
                    all_new_resolutions = all_scraped_rows
                else:
                    try:
                        from database import get_existing_reference_ids
                        ref_ids = [r['reference_id'] for r in all_scraped_rows]
                        existing = get_existing_reference_ids(ref_ids)
                        new_rows = [r for r in all_scraped_rows if r['reference_id'] not in existing]
                        print(f"Found {len(new_rows)} brand new resolution(s) among {len(all_scraped_rows)} scraped.")
                    except Exception as e:
                        print(f"[Classifier] Database check error ({e}) — skipping classification to prevent redundancy.")
                        new_rows = []
                    
                    # Phase 6: 5D Waterfall Classifier & Discord Logging (Only for genuinely new rows)
                    if new_rows:
                        try:
                            from classifier import process_resolution_batch
                            new_rows = process_resolution_batch(new_rows, telemetry=telemetry)
                        except Exception as e:
                            print(f"Classifier/Discord broadcast error: {e}", flush=True)
                    else:
                        print("[Classifier] 0 new rows to classify — zero LLM tokens used.")
                    all_new_resolutions = new_rows
            else:
                # Phase 2: Group by department
                print("Grouping extracted GRs by department...")
                grouped_grs = {}
                for row in all_scraped_rows:
                    dept = row['department']
                    if dept not in grouped_grs:
                        grouped_grs[dept] = []
                    grouped_grs[dept].append(row)
                    
                # Phase 3 & 4: Check DB by department and extract completely new ones
                final_new_grs = []
                try:
                    for dept, rows in grouped_grs.items():
                        known_ids = get_reference_ids_by_department(dept)
                        
                        for row in rows:
                            if row['reference_id'] not in known_ids:
                                final_new_grs.append(row)
                                known_ids.add(row['reference_id'])
                                
                    print(f"Found {len(final_new_grs)} completely new GR(s) after DB reconciliation.")
                    
                    # Phase 6: 5D Waterfall Classifier & Discord Logging
                    if final_new_grs:
                        try:
                            from classifier import process_resolution_batch
                            final_new_grs = process_resolution_batch(final_new_grs, telemetry=telemetry)
                        except Exception as e:
                            print(f"Classifier/Discord broadcast error: {e}", flush=True)

                    # Phase 5: Save
                    if final_new_grs:
                        save_resolutions(final_new_grs)
                    all_new_resolutions = final_new_grs
                except Exception as e:
                    print(f"Database check/sync skipped ({e}). Returning all scraped rows.")
                    all_new_resolutions = all_scraped_rows
                
        finally:
            browser.close()
            print("Browser closed.")
            
        print(f"Scrape complete: {len(all_new_resolutions)} total new row(s) in {pages_visited} page(s)")

        stats = {
            "total_scraped": len(all_scraped_rows),
            "new_count": len(all_new_resolutions),
            "already_known_count": len(all_scraped_rows) - len(all_new_resolutions),
            "pages_visited": pages_visited,
            "llm_calls_count": telemetry.llm_calls_count,
            "regex_bypass_count": telemetry.regex_bypass_count,
            "failed_calls_count": telemetry.failed_calls_count,
            "models_used": telemetry.models_used,
            "audience_counts": telemetry.audience_counts,
        }

        if return_stats:
            return {
                "resolutions": all_new_resolutions,
                "stats": stats
            }
        return all_new_resolutions

if __name__ == "__main__":
    from database import init_db
    init_db()
    today = datetime.date.today()
    res = run_scraper(early_stop_streak=999, from_date=today, to_date=today, return_stats=True)
    from classifier import send_discord_heartbeat
    send_discord_heartbeat(res["stats"])
