from fastapi import FastAPI, Query
from scraper import SWEEP_PAGES, run_scraper
from database import init_db

app = FastAPI(title="GR Scraper API")

@app.on_event("startup")
def startup_event():
    init_db()

def format_for_node(resolutions):
    formatted = []
    for r in resolutions:
        item = {
            "serialNumber": "1", # Dummy value for node scraper interface compatibility
            "departmentName": r["department"],
            "title": r["title"],
            "referenceNumber": r["reference_id"], # Passing the canonical 18-digit ID
            "grDate": r["date"],
            "sizeKB": "0",
            "pdfLink": r["url"]
        }
        if "classification" in r:
            item["classification"] = r["classification"]
        formatted.append(item)
    return formatted

def scrape(mode: str, pages: int = SWEEP_PAGES):
    try:
        result = run_scraper(mode, pages=pages, return_stats=True)
        return {"resolutions": format_for_node(result["resolutions"]), "stats": result["stats"]}
    except Exception as e:
        import traceback
        print(f"ERROR in scrape ({mode}):", e)
        traceback.print_exc()
        raise


@app.get("/api/scrape/today")
def scrape_today():
    """The regular scrape: the list until past today's GRs, plus one page (list_rules.py)."""
    return scrape("today")


@app.get("/api/scrape/sweep")
def scrape_sweep(pages: int = Query(SWEEP_PAGES, ge=1, le=200)):
    """A deeper read of the newest `pages` list pages, for GRs listed late."""
    return scrape("sweep", pages)
