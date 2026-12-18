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
SUPABASE_URL = env("SUPABASE_URL")
SUPABASE_KEY = env("SUPABASE_SERVICE_ROLE_KEY")
VERSION = env("GIT_SHA")[:7]

EMBED_MODEL = "gemini-embedding-001"
FAST_MODEL = "gemini-3.1-flash-lite"


def table(name: str) -> str:
    """The table for this environment: <name> in production, <name>-staging otherwise."""
    return name if IS_PRODUCTION else f"{name}-staging"
