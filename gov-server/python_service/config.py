import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# Webhook configuration
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://localhost:3000/webhook/new-resolution")

# Supabase configuration
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY")
APP_ENV = os.getenv("APP_ENV", os.getenv("NODE_ENV", "development")).lower()
DEFAULT_TABLE = "gov-res" if APP_ENV in ["prod", "production"] else "gov-res-staging"
SUPABASE_GOVT_RES_TABLE = os.getenv("SUPABASE_GOVT_RES_TABLE", DEFAULT_TABLE)

# Scraper configuration
SCRAPER_INTERVAL_MINUTES = int(os.getenv("SCRAPER_INTERVAL_MINUTES", "10"))
