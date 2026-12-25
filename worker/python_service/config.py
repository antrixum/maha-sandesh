import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# v2's own Postgres; the tables come from db/migrations
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
