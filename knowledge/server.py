"""MahaSandesh knowledge service: the search index and cited answers behind the chat.

Internal only: the API calls it, nginx never does.

  GET /health            is the process up (no key; used by Docker)
  GET /internal/status   database, AI settings and index counts (X-Knowledge-Key)
"""
import hmac
import logging
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi import Depends, FastAPI, Header, HTTPException

import config
import db
from genai_client import describe_backend, gemini_configured

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per database call otherwise
log = logging.getLogger("knowledge")
STARTED = time.monotonic()

DB_ANSWER_SECONDS = 5  # the API waits 8 seconds for /internal/status
_checks = ThreadPoolExecutor(max_workers=2, thread_name_prefix="status")

app = FastAPI(title="MahaSandesh knowledge", docs_url=None, redoc_url=None, openapi_url=None)


def require_key(x_knowledge_key: str = Header(default="")) -> None:
    if not config.API_KEY:
        raise HTTPException(503, "KNOWLEDGE_API_KEY is not set")
    if not hmac.compare_digest(x_knowledge_key.encode(), config.API_KEY.encode()):
        raise HTTPException(401, "unauthorized")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "mahasandesh-knowledge"}


@app.get("/internal/status", dependencies=[Depends(require_key)])
def status() -> dict:
    try:
        database = {"ok": True, "table": config.table("kb_documents"), "documents": _checks.submit(db.document_counts).result(DB_ANSWER_SECONDS)}
    except Exception as err:  # noqa: BLE001
        log.error("Knowledge tables not readable: %s", err or type(err).__name__)
        missing = "PGRST205" in str(err)  # PostgREST: no such table
        database = {"ok": False, "error": "The knowledge tables are missing: run db/migrations/001_knowledge.sql." if missing else "The database did not answer."}
    return {
        "environment": config.APP_ENV,
        "version": config.VERSION or None,
        "uptime": time.monotonic() - STARTED,
        "database": database,
        "ai": {"ok": gemini_configured(), "backend": describe_backend() if gemini_configured() else None},
    }
