"""MahaSandesh knowledge service: the search index and cited answers behind the chat.

Internal only: the API calls it, nginx never does.

  GET /health            is the process up (no key; used by Docker)
  GET /internal/status   database, search index and AI settings (X-Knowledge-Key)
  GET /pipeline          indexing runs, stage by stage, and the queue (the admin Indexing page)
  POST /pipeline/pause, /pipeline/resume, /pipeline/queue, /pipeline/documents/{id}/run,
       /pipeline/settings (auto_queue on or off)
  POST /search           {"question", "limit"}: the GRs and passages that answer it (search.py)
  POST /answer           {"question"}: a cited answer, checked before it is returned (answer.py)
"""
import hmac
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from fastapi import Body, Depends, FastAPI, Header, HTTPException
from fastapi.concurrency import run_in_threadpool

import config
import db
import index
import pipeline
import answer
import search
from genai_client import describe_backend, gemini_configured

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per Qdrant call otherwise
log = logging.getLogger("knowledge")
STARTED = time.monotonic()

CHECK_SECONDS = 5  # the API waits 8 seconds for /internal/status
_checks = ThreadPoolExecutor(max_workers=4, thread_name_prefix="status")

worker = pipeline.Worker()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if config.INDEXER and config.DATABASE_URL and config.QDRANT_URL:
        worker.start()
    yield
    worker.stop.set()  # a run in progress is canceled at its next stage


app = FastAPI(title="MahaSandesh knowledge", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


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


# ---- indexing pipeline (admin Indexing page, through the API) ----------------------

@app.get("/pipeline", dependencies=[Depends(require_key)])
async def pipeline_overview(status: str | None = None, before: int | None = None, limit: int = 50) -> dict:
    if status and status not in pipeline.RUN_STATUSES:
        raise HTTPException(400, "unknown status")
    result = await run_in_threadpool(pipeline.overview, status, before, max(1, min(limit, 200)))
    result["enabled"] = worker_running()
    return result


def worker_running() -> bool:
    return bool(config.INDEXER and config.DATABASE_URL and config.QDRANT_URL)


@app.post("/pipeline/pause", dependencies=[Depends(require_key)])
async def pipeline_pause() -> dict:
    await run_in_threadpool(pipeline.set_paused, True)
    return {"paused": True}


@app.post("/pipeline/resume", dependencies=[Depends(require_key)])
async def pipeline_resume() -> dict:
    await run_in_threadpool(pipeline.set_paused, False)
    worker.wake.set()
    return {"paused": False}


@app.post("/pipeline/queue", dependencies=[Depends(require_key)])
async def pipeline_queue(latest: int | None = Body(None, embed=True), ref_ids: list[str] | None = Body(None, embed=True)) -> dict:
    """Queues GRs from v2's grs table: the newest `latest`, or the given numbers."""
    if ref_ids:
        ref_ids = [r.strip() for r in ref_ids if r.strip().isdigit()][:500]
    if not ref_ids and not (latest and 1 <= latest <= 1000):
        raise HTTPException(400, "give latest (1-1000) or ref_ids")
    added = await run_in_threadpool(pipeline.queue_grs, ref_ids or None, None if ref_ids else latest)
    worker.wake.set()
    return {"added": added}


@app.post("/pipeline/settings", dependencies=[Depends(require_key)])
async def pipeline_settings(auto_queue: bool = Body(..., embed=True)) -> dict:
    """Turns auto-queue on or off. On: new GRs are queued at once, then every minute."""
    await run_in_threadpool(pipeline.set_setting, pipeline.AUTO_QUEUE, auto_queue)
    added = await run_in_threadpool(pipeline.auto_queue, True) if auto_queue else None
    worker.wake.set()
    return {"auto_queue": auto_queue, "added": added or 0}


@app.post("/pipeline/documents/{doc_id}/run", dependencies=[Depends(require_key)])
async def pipeline_run_again(doc_id: str) -> dict:
    try:
        uuid.UUID(doc_id)
    except ValueError:
        raise HTTPException(404, "no such document") from None
    if not await run_in_threadpool(pipeline.run_again, doc_id):
        raise HTTPException(409, "That document is being indexed now, or does not exist.")
    worker.wake.set()
    return {"queued": True}


# ---- search (C.10) -------------------------------------------------------------------

@app.post("/search", dependencies=[Depends(require_key)])
async def search_route(question: str = Body(..., embed=True, min_length=2, max_length=1000),
                       limit: int = Body(5, embed=True, ge=1, le=20)) -> dict:
    return await run_in_threadpool(search.search, question.strip(), limit)


@app.post("/answer", dependencies=[Depends(require_key)])
async def answer_route(question: str = Body(..., embed=True, min_length=2, max_length=1000)) -> dict:
    return await run_in_threadpool(answer.answer, question.strip())
