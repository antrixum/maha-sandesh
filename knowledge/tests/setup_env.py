"""Import first in every test file: fixed settings, so no test reads a real .env or key."""
import os
import sys
from pathlib import Path

os.environ.update(APP_ENV="staging", KNOWLEDGE_API_KEY="secret", GOOGLE_CLOUD_PROJECT="test",
                  GOOGLE_CLOUD_LOCATION="global", SUPABASE_URL="", SUPABASE_SERVICE_ROLE_KEY="",
                  QDRANT_URL="", QDRANT_API_KEY="")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
