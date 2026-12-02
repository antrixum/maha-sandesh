from database import init_db
from scraper import run_scraper

if __name__ == "__main__":
    print("Initializing Database...")
    init_db()
    
    print("Starting full database backfill... (This will scrape ALL pages and ignore early stopping)")
    print("Webhook notifications are DISABLED so we don't spam the Node.js server.")
    
    # We set early_stop_streak to a massive number so it never stops early
    # We set ping_webhook=False so it just saves to SQLite silently
    run_scraper(early_stop_streak=999999, ping_webhook=False)
    
    print("Backfill complete!")
