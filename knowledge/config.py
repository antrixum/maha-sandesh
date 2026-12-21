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
# The indexing worker (pipeline.py) runs inside the service unless INDEXER=off.
INDEXER = env("INDEXER", "on").lower() not in ("off", "false", "0")
QDRANT_API_KEY = env("QDRANT_API_KEY")
# How many documents the worker indexes at once. Each one already reads 4 pages and embeds
# 4 batches at a time, so 3 documents can mean about 12 Gemini calls at once.
try:
    INDEX_PARALLEL = max(1, int(env("INDEX_PARALLEL", "3")))
except ValueError:
    INDEX_PARALLEL = 3

EMBED_MODEL = "gemini-embedding-001"
# 768 found the right passages as well as 1536 and 3072 in the C.06 tests, at a quarter of
# the memory. Changing it needs a re-index (reindex.py), which creates a collection of the new size.
EMBED_DIMS = 768
FAST_MODEL = "gemini-3.1-flash-lite"
# Writes the cited answers (C.11); the citation check runs on FAST_MODEL.
ANSWER_MODEL = env("ANSWER_MODEL", "gemini-3.5-flash")
OCR_MODEL = env("OCR_MODEL", FAST_MODEL)  # reads page images when a PDF's own text is unusable (C.04)

# Our copy of each original file (C.04), until it moves to object storage (X4).
STORAGE_DIR = env("STORAGE_DIR", str(HERE / "data" / "originals"))

