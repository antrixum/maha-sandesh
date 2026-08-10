import os
from dotenv import load_dotenv

load_dotenv()

# Webhook configuration
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://localhost:3000/webhook/new-resolution")

# Supabase configuration
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY")
SUPABASE_GOVT_RES_TABLE = os.getenv("SUPABASE_GOVT_RES_TABLE", "government_resolutions")

# Scraper configuration
SCRAPER_INTERVAL_MINUTES = int(os.getenv("SCRAPER_INTERVAL_MINUTES", "10"))
