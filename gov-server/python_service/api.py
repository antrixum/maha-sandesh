import datetime
from fastapi import FastAPI
from scraper import run_scraper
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

@app.get("/api/scrape/today")
def scrape_today():
    print("=== API: Starting Sprinter (Today's GRs) ===")
    today = datetime.date.today()
    try:
        result = run_scraper(
            early_stop_streak=999,
            from_date=today,
            to_date=today,
            return_stats=True
        )
        return {
            "resolutions": format_for_node(result["resolutions"]),
            "stats": result["stats"]
        }
    except Exception as e:
        import traceback
        print("ERROR in scrape_today:", e)
        traceback.print_exc()
        raise e

@app.get("/api/scrape/sweeper")
def scrape_sweeper():
    print("=== API: Starting Sweeper (Last 4 days) ===")
    today = datetime.date.today()
    four_days_ago = today - datetime.timedelta(days=4)
    try:
        result = run_scraper(
            early_stop_streak=999,
            from_date=four_days_ago,
            to_date=today,
            return_stats=True
        )
        return {
            "resolutions": format_for_node(result["resolutions"]),
            "stats": result["stats"]
        }
    except Exception as e:
        import traceback
        print("ERROR in scrape_sweeper:", e)
        traceback.print_exc()
        raise e
