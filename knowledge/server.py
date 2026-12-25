"""MahaSandesh knowledge service: the search index and cited answers behind the chat.

Internal only: the API calls it, nginx never does.

  GET /health            is the process up (no key; used by Docker)
  GET /internal/status   database, search index and AI settings (X-Knowledge-Key)
  GET /pipeline          indexing runs, stage by stage, and the queue (the admin Indexing page)
  POST /pipeline/pause, /pipeline/resume, /pipeline/queue, /pipeline/documents/{id}/run,
       /pipeline/settings (auto_queue on or off)
  POST /search           {"question", "limit"}: the GRs and passages that answer it (search.py)
  POST /answer           {"question"}: a cited answer, checked before it is returned (answer.py)
  GET /documents         what is indexed, waiting, failed or removed, by source (admin Knowledge page)
  POST /documents        the body is a PDF, its details in the query: upload it and queue it (documents.py)
  POST /sources/{id}     {"enabled"}: switch an outside source on (and check it now) or off (connectors/)
  POST /sources/{id}/check   look for new documents now; a source that is off is only counted
  POST /documents/{id}/remove   take it out of the chat; /pipeline/documents/{id}/run brings it back
  GET /departments       the city departments a question can be limited to (Ask's picker, Settings)
  GET /links             links between documents and departments or Acts: waiting for a person, or a
                         random sample of those in use (?sample=true); how linking is going (links.py)
  POST /documents/{id}/links   {"node", "relation", "review": "accepted" | "rejected"}: a person's decision
  GET /documents/{id}/file   our copy of a document's PDF (citations open it at the page)
  POST /chat             {"question", "history", "ref", "scope", "profile"}: the same for the chat (C.13), as lines of
                         JSON: {"type": "step", "step": "search|write|check|rewrite"} while it works,
                         then {"type": "answer", "answer": {..., "usage"}} or {"type": "error", "usage"}.
                         scope = only this organisation or department ('pmc', 'pmc/water');
                         profile = {"unit", "districts"}, what the person says of their work (search.asker).
                         usage = the AI calls it made, with their cost; all are logged with `ref`
"""
import hmac
import asyncio
import json
import logging
import threading
import time
import uuid
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse

import ai
import budget
import config
import db
import documents
import extract
import index
import pipeline
import answer
import connectors
import graph
import links
import search
from genai_client import describe_backend, gemini_configured

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per Qdrant call otherwise
log = logging.getLogger("knowledge")
STARTED = time.monotonic()

CHECK_SECONDS = 5  # the API waits 8 seconds for /internal/status
_checks = ThreadPoolExecutor(max_workers=4, thread_name_prefix="status")

worker = pipeline.Worker()


def _start_sources() -> None:
    """Loads the graph's departments and Acts, then checks the outside sources as they fall due."""
    while not worker.stop.is_set():
        try:
            graph.ensure_loaded()
            break
        except Exception as err:  # noqa: BLE001 - the API may not have applied the migration yet
            log.warning("The knowledge graph is not loaded yet; trying again in a minute: %s", err)
            worker.stop.wait(60)
    connectors.run(worker.stop, worker.wake)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if config.INDEXER and config.DATABASE_URL and config.QDRANT_URL:
        worker.start()
        threading.Thread(target=_start_sources, name="connectors", daemon=True).start()
        threading.Thread(target=links.run, args=(worker.stop,), name="links", daemon=True).start()
    yield
    await run_in_threadpool(worker.shut_down)  # runs in progress are queued again at the next start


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
async def pipeline_settings(auto_queue: bool | None = Body(None, embed=True), daily_usd: float | None = Body(None, embed=True, ge=0, le=1000)) -> dict:
    """Turns auto-queue on or off (on: new GRs are queued at once, then every minute), or sets what
    indexing may cost per day."""
    if daily_usd is not None:
        await run_in_threadpool(budget.set_limit, daily_usd)
        worker.wake.set()
    if auto_queue is None:
        return {"daily_usd": daily_usd}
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


# ---- documents ----------------------------------------------------------------------

def _uuid(doc_id: str) -> str:
    try:
        return str(uuid.UUID(doc_id))
    except ValueError:
        raise HTTPException(404, "no such document") from None


@app.get("/documents", dependencies=[Depends(require_key)])
async def documents_overview(source: str | None = None, status: str | None = None, q: str | None = None,
                             limit: int = 50, offset: int = 0) -> dict:
    if status and status not in documents.STATUSES:
        raise HTTPException(400, "unknown status")
    out = await run_in_threadpool(documents.overview, source, status, (q or "").strip()[:100] or None,
                                  max(1, min(limit, 200)), max(0, offset))
    checking = connectors.checking()
    for row in out["sources"]:  # outside sources have a switch and a check; GRs and uploads do not
        row.update(outside=row["source_id"] in connectors.SOURCES, checking=row["source_id"] in checking)
    return out


def _outside_source(source_id: str) -> str:
    if source_id not in connectors.SOURCES:
        raise HTTPException(404, "no such source")
    return source_id


@app.post("/sources/{source_id}", dependencies=[Depends(require_key)])
async def source_switch(source_id: str, enabled: bool = Body(..., embed=True, strict=True)) -> dict:
    _outside_source(source_id)
    try:
        await run_in_threadpool(connectors.set_enabled, source_id, enabled)
    except LookupError:
        raise HTTPException(404, "no such source") from None
    if enabled:
        connectors.start_check(source_id, worker.wake)
        worker.wake.set()  # documents left waiting when it was switched off
    return {"enabled": enabled}


@app.post("/sources/{source_id}/check", status_code=202, dependencies=[Depends(require_key)])
async def source_check(source_id: str) -> dict:
    connectors.start_check(_outside_source(source_id), worker.wake)
    return {"started": True}


@app.post("/documents", dependencies=[Depends(require_key)])
async def documents_upload(request: Request, title: str = "", doc_type: str = "circular", licence: str = "", lang: str = "mr",
                           external_id: str | None = None, published_at: str | None = None, title_en: str | None = None,
                           issuer: str | None = None) -> dict:
    data = await request.body()
    if len(data) > extract.MAX_PDF_BYTES:
        raise HTTPException(413, f"The file is larger than {extract.MAX_PDF_BYTES // 2**20} MB.")
    try:
        added = await run_in_threadpool(lambda: documents.upload(
            data, title=title, doc_type=doc_type, licence=licence, lang=lang, external_id=external_id,
            published_at=published_at, title_en=title_en, issuer=issuer))
    except documents.Conflict as err:
        raise HTTPException(409, str(err)) from None
    except documents.Refused as err:
        raise HTTPException(400, str(err)) from None
    worker.wake.set()
    return added


@app.post("/documents/{doc_id}/remove", dependencies=[Depends(require_key)])
async def documents_remove(doc_id: str) -> dict:
    try:
        return await run_in_threadpool(documents.remove, _uuid(doc_id))
    except LookupError:
        raise HTTPException(404, "no such document") from None
    except documents.Conflict as err:
        raise HTTPException(409, str(err)) from None


@app.get("/departments", dependencies=[Depends(require_key)])
async def departments_route() -> dict:
    return {"organisations": await run_in_threadpool(graph.organisations)}


@app.get("/links", dependencies=[Depends(require_key)])
async def links_route(sample: bool = False, limit: int = 50) -> dict:
    limit = max(1, min(limit, 200))
    out = await run_in_threadpool(graph.links_to_review, "accepted" if sample else "waiting", limit, sample)
    return {**out, **await run_in_threadpool(links.progress)}


@app.post("/documents/{doc_id}/links", dependencies=[Depends(require_key)])
async def links_review(doc_id: str, node: str = Body(..., embed=True, max_length=200), relation: str = Body(..., embed=True, max_length=20),
                       review: str = Body(..., embed=True)) -> dict:
    if review not in ("accepted", "rejected"):
        raise HTTPException(400, "review must be accepted or rejected")
    if not await run_in_threadpool(links.decide, _uuid(doc_id), node, relation, review):
        raise HTTPException(404, "no such link")
    return {"review": review}


def _document_file(doc_id: str) -> tuple[Path, str] | None:
    with db.connection() as conn:
        row = conn.execute("SELECT storage_path, external_id FROM kb_documents WHERE id = %s AND removed_at IS NULL",
                           (doc_id,)).fetchone()
    if not row or not row[0]:
        return None
    root = Path(config.STORAGE_DIR).resolve()
    path = (root / row[0]).resolve()
    if root not in path.parents or not path.is_file():  # never a path outside our copies
        return None
    return path, row[1]


@app.get("/documents/{doc_id}/file", dependencies=[Depends(require_key)])
async def document_file(doc_id: str):
    try:
        uuid.UUID(doc_id)
    except ValueError:
        raise HTTPException(404, "no such document") from None
    found = await run_in_threadpool(_document_file, doc_id)
    if not found:
        raise HTTPException(404, "We have no copy of that document.")
    path, external_id = found
    safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in external_id)[:80] or "document"
    return FileResponse(path, media_type="application/pdf", filename=f"{safe}.pdf", content_disposition_type="inline")


# ---- chat (C.13) ---------------------------------------------------------------------

def usage_of(tally: ai.Tally) -> dict:
    return {"cost_usd": round(tally.cost, 6), "calls": tally.calls, "input_tokens": tally.input_tokens,
            "output_tokens": tally.output_tokens, "models": dict(tally.models), "prompts": sorted(tally.prompts)}


def _turns(history) -> list[dict]:
    """Earlier turns as given by the API, kept only if they are plain text."""
    turns = []
    for turn in history if isinstance(history, list) else []:
        if isinstance(turn, dict) and isinstance(turn.get("question"), str):
            turns.append({"question": turn["question"][:1000], "answer": str(turn.get("answer") or "")[:4000]})
    return turns[-answer.HISTORY_TURNS:]


ANSWERS_AT_ONCE = 8  # each makes up to three Gemini calls at a time
ANSWER_QUEUE_SECONDS = 45  # how long a question waits for its turn
_answers = threading.BoundedSemaphore(ANSWERS_AT_ONCE)


@app.post("/chat", dependencies=[Depends(require_key)])
async def chat_route(question: str = Body(..., embed=True, min_length=2, max_length=1000),
                     history: list = Body([], embed=True), scope: str | None = Body(None, embed=True, max_length=80),
                     profile: dict | None = Body(None, embed=True), ref: str | None = Body(None, embed=True, max_length=100)):
    # Filled from the answer's own thread. Waiting on it holds no thread, so many open chats cannot
    # keep the service from answering /health or anything else.
    events: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def put(event: dict | None) -> None:
        try:
            loop.call_soon_threadsafe(events.put_nowait, event)
        except RuntimeError:  # the service is stopping
            pass

    turns = _turns(history)
    if scope and not await run_in_threadpool(graph.is_scope, scope):
        raise HTTPException(400, "no such organisation or department")

    def run() -> None:
        tally = ai.Tally(ref)
        if not _answers.acquire(timeout=ANSWER_QUEUE_SECONDS):
            put({"type": "error", "error": "Too many questions at once", "usage": usage_of(tally)})
            put(None)
            return
        try:
            with ai.track(ref) as tally:
                out = answer.answer(question.strip(), turns, progress=lambda step: put({"type": "step", "step": step}),
                                    scope=scope, profile=profile)
            out["usage"] = usage_of(tally)
            put({"type": "answer", "answer": out})
        except Exception as err:  # noqa: BLE001 - the API records it and tells the person
            log.exception("Chat answer failed: %s", err)
            put({"type": "error", "error": f"{type(err).__name__}: {err}"[:300], "usage": usage_of(tally)})
        finally:
            _answers.release()
            put(None)

    # Its own thread, so the answer is finished and returned even if the caller goes away.
    threading.Thread(target=run, name="chat", daemon=True).start()

    async def lines():
        while (item := await events.get()) is not None:
            yield json.dumps(item, ensure_ascii=False, default=str) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})
