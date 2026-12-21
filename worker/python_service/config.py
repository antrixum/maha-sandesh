import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# Webhook configuration
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://localhost:3000/webhook/new-resolution")

# v2's own Postgres; the table names match db/migrations/001_core.sql
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
APP_ENV = os.getenv("APP_ENV", os.getenv("NODE_ENV", "development")).lower()
GR_TABLE = "grs"

# Scraper configuration
SCRAPER_INTERVAL_MINUTES = int(os.getenv("SCRAPER_INTERVAL_MINUTES", "10"))
