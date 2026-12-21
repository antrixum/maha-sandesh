"""Settings, read from the environment (and from knowledge/.env or the repo's .env locally)."""
import os
from pathlib import Path

from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")
load_dotenv(HERE.parent / ".env")


def env(name: str, default: str = "") -> str:
    return os.getenv(name, "").strip() or default


APP_ENV = env("APP_ENV", "development").lower()
IS_PRODUCTION = APP_ENV in ("prod", "production")
API_KEY = env("KNOWLEDGE_API_KEY")
DATABASE_URL = env("DATABASE_URL")  # v2's own Postgres
VERSION = env("GIT_SHA")[:7]

QDRANT_URL = env("QDRANT_URL")
QDRANT_API_KEY = env("QDRANT_API_KEY")

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 1536  # vector size for a new collection; to be confirmed by the C.06 tests
FAST_MODEL = "gemini-3.1-flash-lite"
OCR_MODEL = env("OCR_MODEL", FAST_MODEL)  # reads page images when a PDF's own text is unusable (C.04)

# Our copy of each original file (C.04), until it moves to object storage (X4).
STORAGE_DIR = env("STORAGE_DIR", str(HERE / "data" / "originals"))

