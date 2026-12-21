"""MahaSandesh knowledge service: the search index and cited answers behind the chat.

Internal only: the API calls it, nginx never does.

  GET /health            is the process up (no key; used by Docker)
  GET /internal/status   database, search index and AI settings (X-Knowledge-Key)
"""
import hmac
import logging
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi import Depends, FastAPI, Header, HTTPException

import config
import db
import index
from genai_client import describe_backend, gemini_configured

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per Qdrant call otherwise
log = logging.getLogger("knowledge")
STARTED = time.monotonic()

CHECK_SECONDS = 5  # the API waits 8 seconds for /internal/status
_checks = ThreadPoolExecutor(max_workers=4, thread_name_prefix="status")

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
    deadline = time.monotonic() + CHECK_SECONDS
    documents, passages = _checks.submit(db.document_counts), _checks.submit(index.passage_count)  # side by side
    try:
        database = {"ok": True, "table": "kb_documents", "documents": documents.result(deadline - time.monotonic())}
    except Exception as err:  # noqa: BLE001
        log.error("Knowledge tables not readable: %s", err or type(err).__name__)
        missing = isinstance(err, db.MissingTable)
        database = {"ok": False, "error": "The knowledge tables are missing: the API creates them when it starts (db/migrations/002_knowledge.sql)." if missing else "The database did not answer."}
    try:
        search = {"ok": True, "passages": passages.result(max(0, deadline - time.monotonic()))}
    except Exception as err:  # noqa: BLE001
        log.error("Search index not readable: %s", err or type(err).__name__)
        search = {"ok": False, "error": "The search index (Qdrant) did not answer." if config.QDRANT_URL else "QDRANT_URL is not set."}
    return {
        "environment": config.APP_ENV,
        "version": config.VERSION or None,
        "uptime": time.monotonic() - STARTED,
        "database": database,
        "index": search,
        "ai": {"ok": gemini_configured(), "backend": describe_backend() if gemini_configured() else None},
    }
