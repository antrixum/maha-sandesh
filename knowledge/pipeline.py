"""The indexing pipeline (C.07): turns a queued document into searchable, cited passages.

Five stages. Each run is recorded in kb_runs, stage by stage, for the admin Indexing page:
  download   fetch the PDF and keep our copy. If it has not changed since it was indexed,
             the other stages are skipped
  read       its text, page by page (extract.py: the PDF's own text, or OCR)
  split      cited passages (passages.py)
  embed      a meaning vector for each passage (embedding.py)
  index      replace the document's pages and passages in Postgres and Qdrant, in one go,
             under the index lock

New GRs: while the setting knowledge.auto_queue is on (app_settings, switched on the admin
Indexing page), the worker queues every GR in grs that is not queued yet, once a minute (C.08).

A failed document is tried again after 10 and then 20 minutes (MAX_ATTEMPTS in all), then
waits for someone to press "Run again". Pausing, or stopping the service, cancels the run
between stages, and the document goes back in the queue. On start, a run that a stop cut
short is marked canceled. Only one worker runs at a time (a Postgres lock); it works on
INDEX_PARALLEL documents at once (config.py, default 3).

A run cut short by a deploy does not count as an attempt. A document that was being worked on when
the service crashed goes to the end of the queue, and is given up after MAX_CRASHES crashes: it may
be what crashes it. New work also stops for the day once budget.py's daily limit is spent.

  python pipeline.py resplit [--dry-run]    splits every indexed document again from its stored
                                            text, after a change to the splitter (no OCR; pays only
                                            for embedding the documents whose passages change)
  python pipeline.py queue <GR number>...   queue GRs from v2's grs table
  python pipeline.py queue --latest 20      queue the newest 20 GRs
  python pipeline.py run                    work through the queue, then stop
                                            (only while the service's own worker is off)
  python pipeline.py status
"""
import logging
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from urllib.parse import urlparse

from psycopg.types.json import Jsonb

import acts
import budget
import charters
import config
import db
import embedding
import extract
import graph
import index
import passages
import paylists

log = logging.getLogger("knowledge.pipeline")

GR_SOURCE = "maharashtra-gr"
UPLOAD_SOURCE = "admin-upload"  # documents uploaded on the admin Knowledge page (documents.py)
STAGES = ("download", "read", "split", "embed", "index")
MAX_ATTEMPTS = 3
MAX_CRASHES = 3
RETRY_MINUTES = 10  # times the attempts made so far
IDLE_SECONDS = 30
CANCELED_SECONDS = 5  # after a canceled run, so that pausing can never become a tight loop
ERROR_SECONDS = 60  # a worker thread's pause after an unexpected error
AUTO_QUEUE_SECONDS = 60  # how often new GRs in grs are looked for
AUTO_QUEUE = "knowledge.auto_queue"
WORKER_LOCK = 20_907  # held by the one process working through the queue
SAVE_EVERY = 2.0  # seconds between progress saves while reading pages


class Canceled(Exception):
    pass


class AlreadyRunning(Exception):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def describe(err: BaseException) -> str:
    """The error as an operator should read it."""
    text = str(err).strip()
    if isinstance(err, (extract.ExtractError, ValueError)) and text:
        return (text[0].upper() + text[1:])[:600]
    return f"{type(err).__name__}: {text}"[:600] if text else type(err).__name__


# ---- runs ----------------------------------------------------------------------

class Run:
    """One kb_runs row; saved after every change, so the admin page shows it live."""

    def __init__(self, doc_id: str, trigger: str):
        self.stages = [{"name": name, "status": "pending"} for name in STAGES]
        self._lock = threading.Lock()
        self._saved = 0.0
        with db.connection() as conn:
            self.id = conn.execute("INSERT INTO kb_runs (doc_id, trigger, stages) VALUES (%s, %s, %s) RETURNING id",
                                   (doc_id, trigger, Jsonb(self.stages))).fetchone()[0]

    def save(self, status: str | None = None, error: str | None = None) -> None:
        with self._lock, db.connection() as conn:
            self._saved = time.monotonic()
            if status:
                conn.execute("UPDATE kb_runs SET stages = %s, status = %s, error = %s, finished_at = now() WHERE id = %s",
                             (Jsonb(self.stages), status, error, self.id))
            else:
                conn.execute("UPDATE kb_runs SET stages = %s WHERE id = %s", (Jsonb(self.stages), self.id))

    def save_soon(self) -> None:
        if time.monotonic() - self._saved >= SAVE_EVERY:
            self.save()

    @contextmanager
    def stage(self, name: str, halt=lambda: False):
        if halt():
            raise Canceled()
        stage = next(s for s in self.stages if s["name"] == name)
        stage.update(status="running", started_at=_now())
        self.save()
        try:
            yield stage
        except Canceled:
            stage.update(status="canceled", finished_at=_now())
            raise
        except BaseException as err:
            stage.update(status="failed", finished_at=_now(), error=describe(err))
            raise
        stage.update(status="passed", finished_at=_now())
        self.save()

    def close(self, status: str, error: str | None = None, rest: str = "skipped") -> None:
        """Ends the run; stages that never ran are marked `rest` (GitLab shows them skipped)."""
        for stage in self.stages:
            if stage["status"] in ("pending", "running"):
                stage["status"] = "canceled" if stage["status"] == "running" else rest
        self.save(status, error)


# ---- the queue -----------------------------------------------------------------

DOC_FIELDS = ("id::text AS id, source_id, external_id, title, title_en, url, storage_path, checksum, indexed_at, index_attempts, "
              "processing_meta, pillar, doc_type, status, lang, departments, districts, published_at")


def claim() -> dict | None:
    """Takes the next document to work on: waiting ones first, then failed ones due a retry."""
    fields = ", ".join(f"d.{f}" for f in DOC_FIELDS.split(", "))
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        return cur.execute(f"""
            UPDATE kb_documents d SET index_status = 'processing', index_attempts = d.index_attempts + 1
            FROM (SELECT k.id, k.index_status AS was FROM kb_documents k JOIN kb_sources s ON s.id = k.source_id
                  WHERE s.enabled AND k.removed_at IS NULL AND (k.index_status = 'waiting' OR (k.index_status = 'failed' AND k.index_attempts < %(max)s
                        AND k.updated_at < now() - make_interval(mins => %(mins)s * k.index_attempts)))
                  ORDER BY coalesce((k.processing_meta->>'crashes')::int, 0), k.index_status = 'failed', k.published_at DESC NULLS LAST, k.created_at
                  LIMIT 1 FOR UPDATE OF k SKIP LOCKED) pick
            WHERE d.id = pick.id
            RETURNING {fields}, pick.was""",
            {"max": MAX_ATTEMPTS, "mins": RETRY_MINUTES}).fetchone()


def _set_document(doc_id: str, status: str, error: str | None = None, undo_attempt: bool = False) -> None:
    """`force` (index it although the file has not changed) stays until the document is indexed."""
    with db.connection() as conn:
        conn.execute(
            "UPDATE kb_documents SET index_status = %s, index_error = %s, "
            "processing_meta = CASE WHEN %s = 'indexed' THEN processing_meta - 'trigger' - 'force' - 'crashes' ELSE processing_meta END, "
            "index_attempts = CASE WHEN %s THEN greatest(index_attempts - 1, 0) ELSE index_attempts END WHERE id = %s",
            (status, error, status, undo_attempt, doc_id))


CRASHED = ("The knowledge service crashed {n} times while it was working on this document, so it was given up. "
           "Other documents may have caused it: run it again to see.")


def recover(crashed: bool = True) -> int:
    """After a stop: runs still marked running are canceled, their documents queued again. `crashed`:
    this process has only just started, so what was being worked on was cut short by the last one's
    end: a crash, unless shut_down() marked the document."""
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        runs = cur.execute("SELECT id, stages FROM kb_runs WHERE status = 'running'").fetchall()
        for run in runs:
            for stage in run["stages"]:
                if stage["status"] in ("pending", "running"):
                    stage["status"] = "canceled"
            cur.execute("UPDATE kb_runs SET status = 'canceled', stages = %s, finished_at = now(), "
                        "error = 'The knowledge service stopped during this run; the document was queued again.' WHERE id = %s",
                        (Jsonb(run["stages"]), run["id"]))
        cur.execute("""
            WITH cut AS (SELECT id, coalesce((processing_meta->>'crashes')::int, 0)
                                + CASE WHEN %(crashed)s AND NOT processing_meta ? 'stopped' THEN 1 ELSE 0 END AS crashes
                         FROM kb_documents WHERE index_status = 'processing' FOR UPDATE)
            UPDATE kb_documents d SET
                index_status = CASE WHEN cut.crashes >= %(max)s THEN 'failed' ELSE 'waiting' END,
                index_attempts = CASE WHEN cut.crashes >= %(max)s THEN %(gave_up)s ELSE greatest(d.index_attempts - 1, 0) END,
                index_error = CASE WHEN cut.crashes >= %(max)s THEN %(message)s ELSE NULL END,
                processing_meta = (d.processing_meta - 'stopped' - 'crashes')
                    || CASE WHEN cut.crashes BETWEEN 1 AND %(max)s - 1 THEN jsonb_build_object('crashes', cut.crashes) ELSE '{}' END
            FROM cut WHERE d.id = cut.id""",
            {"crashed": crashed, "max": MAX_CRASHES, "gave_up": MAX_ATTEMPTS, "message": CRASHED.format(n=MAX_CRASHES)})
    return len(runs)


def paused(source_id: str = GR_SOURCE) -> bool:
    with db.connection() as conn:
        row = conn.execute("SELECT enabled FROM kb_sources WHERE id = %s", (source_id,)).fetchone()
    return bool(row) and not row[0]


def set_paused(value: bool, source_id: str = GR_SOURCE) -> None:
    _ensure_gr_source()
    with db.connection() as conn:
        conn.execute("UPDATE kb_sources SET enabled = %s WHERE id = %s", (not value, source_id))


def _ensure_gr_source() -> None:
    with db.connection() as conn:
        conn.execute("""INSERT INTO kb_sources (id, name, pillar, base_url, enabled)
                        VALUES (%s, 'Government Resolutions (GRs), Government of Maharashtra', 'legal', 'https://gr.maharashtra.gov.in', true)
                        ON CONFLICT (id) DO NOTHING""", (GR_SOURCE,))


def queue_grs(ref_ids: list[str] | None = None, latest: int | None = None, only_new: bool = False) -> int:
    """Adds GRs from v2's grs table to the queue; ones already there are left alone. Returns how many were added.
    only_new: look only at GRs not queued yet (what auto-queue does)."""
    _ensure_gr_source()
    where, params = ("g.ref_id = ANY(%(ids)s)", {"ids": ref_ids}) if ref_ids else ("true", {})
    if only_new:
        where += " AND NOT EXISTS (SELECT 1 FROM kb_documents k WHERE k.source_id = %(source)s AND k.external_id = g.ref_id)"
    params["limit"] = latest if latest else None
    with db.connection() as conn:
        added = conn.execute(f"""
            INSERT INTO kb_documents (source_id, external_id, pillar, doc_type, title, title_en, lang, issuer, jurisdiction,
                                      authority_level, departments, published_at, url)
            SELECT %(source)s, g.ref_id, 'legal', 'gr', coalesce(nullif(g.title_mr, ''), nullif(g.title, ''), g.ref_id),
                   nullif(g.title, ''), 'mr', 'Government of Maharashtra', 'Maharashtra', 2,
                   CASE WHEN g.department_name IS NULL THEN '{{}}'::integer[] ELSE ARRAY[g.department_name] END,
                   coalesce(g.gr_date_iso, CASE WHEN g.gr_date ~ '^\\d{{2}}-\\d{{2}}-\\d{{4}}$' THEN to_date(g.gr_date, 'DD-MM-YYYY') END),
                   g.pdf_link
            FROM (SELECT * FROM grs g WHERE {where} ORDER BY g.ref_id DESC LIMIT %(limit)s) g
            ON CONFLICT (source_id, external_id) DO NOTHING""", {**params, "source": GR_SOURCE}).rowcount
    return added


def setting(key: str, default=None):
    with db.connection() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = %s", (key,)).fetchone()
    return default if row is None else row[0]


def set_setting(key: str, value) -> None:
    with db.connection() as conn:
        conn.execute("INSERT INTO app_settings (key, value, updated_at) VALUES (%s, %s, now()) "
                     "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", (key, Jsonb(value)))


def auto_queue_on() -> bool:
    return bool(setting(AUTO_QUEUE, True))


def run_again(doc_id: str) -> bool:
    """Queues a document for a full run, even if its file has not changed."""
    with db.connection() as conn:
        return conn.execute(
            "UPDATE kb_documents SET index_status = 'waiting', index_attempts = 0, removed_at = NULL, "
            "processing_meta = (processing_meta - 'crashes') || '{\"trigger\": \"manual\", \"force\": true}' "
            "WHERE id = %s AND index_status <> 'processing'", (doc_id,)).rowcount == 1


# ---- one document ----------------------------------------------------------------

def _size(n: int) -> str:
    return f"{n / 1_048_576:.1f} MB" if n >= 1_048_576 else f"{max(1, round(n / 1024))} KB"


def process(doc: dict, halt=lambda: False) -> str:
    """Runs the stages for a claimed document. Returns the run's status."""
    meta = doc.get("processing_meta") or {}
    trigger = "retry" if doc.get("was") == "failed" else "manual" if meta.get("trigger") == "manual" else "new"
    ref = doc["external_id"]
    run = Run(doc["id"], trigger)
    log.info("Run %s: %s (%s)", run.id, ref, trigger)
    try:
        with run.stage("download", halt) as s:
            web_page = meta.get("page")  # a page of PMC's site instead of a PDF (connectors/pmc.py)
            text = None
            if web_page:
                from connectors import pmc
                (text, checksum), url, path = pmc.read_page(web_page), doc["url"], None
                data, where = text.encode(), urlparse(url).netloc
            elif doc["source_id"] == UPLOAD_SOURCE:  # uploaded: our copy is the original
                data, url = extract.read_original(doc.get("storage_path")), doc["url"]
                where = "the upload"
            else:
                urls = extract.gr_pdf_urls(ref, doc["url"]) if doc["source_id"] == GR_SOURCE else [doc["url"]]
                data, url = extract.download(urls)
                where = urlparse(url).netloc
            if not web_page:
                path, checksum = extract.keep_original(data, doc["source_id"], ref)
            unchanged = checksum == doc["checksum"] and doc["indexed_at"] is not None and not meta.get("force")
            s["summary"] = f"{_size(len(data))} from {where}" + (" · unchanged since it was indexed" if unchanged else "")
            s["facts"] = {"url": url, "size": _size(len(data)), "sha256": checksum[:16], "copy": path}
        if unchanged:
            run.close("skipped")
            _set_document(doc["id"], "indexed")
            return "skipped"

        with run.stage("read", halt) as s:
            s["summary"] = "Reading the pages"
            run.save()

            def progress(done: int, total: int) -> None:
                s["summary"] = f"Reading page {done} of {total} with OCR"
                run.save_soon()
                if halt():  # what has been read is kept
                    raise Canceled()
            if web_page:
                pages, why = [extract.Page(1, extract.clean(text), "text")], "web page"
            elif paylists.applies_to(doc):  # may name employees with their pay: only kept once those rows are out
                pages, why = extract.extract(data, ref=ref, progress=progress, needs_ocr=paylists.looks_like_one)
            else:
                pages, why = extract.extract(data, ref=ref, progress=progress, known=read_before(checksum),
                                             keep=lambda no, page: keep_read(checksum, no, page))
            ocr = sum(p.method == "ocr" for p in pages)
            blank = sum(not p.text.strip() for p in pages)
            if blank == len(pages):
                raise extract.ExtractError("No text was found on any page.")
            pages, pay_rows = paylists.strip(pages) if paylists.applies_to(doc) else (pages, 0)
            how = "a web page" if web_page else "the PDF's own text" if not ocr else f"OCR of {ocr} page{'s' * (ocr != 1)}" + (", the rest from the PDF's own text" if ocr < len(pages) else "")
            s["summary"] = f"{len(pages)} page{'s' * (len(pages) != 1)} · {how}"
            s["facts"] = {"pages": len(pages), "method": "text layer" if not ocr else "OCR" if ocr == len(pages) else "text layer, OCR for scanned pages", "why": why,
                          "blank pages": blank, "characters": sum(len(p.text) for p in pages)}
            if pay_rows:
                s["summary"] += f" · {pay_rows} rows of employees' pay left out"
                s["facts"]["pay rows left out"] = pay_rows

        with run.stage("split", halt) as s:
            parts = split(doc, pages)
            # A GR's title comes from its text (its subject line); other documents keep the one their source gives.
            title = (doc["source_id"] == GR_SOURCE and passages.title_of(parts)) or doc["title"]
            sections = list(dict.fromkeys(p.section for p in parts if p.section))
            s["summary"] = f"{len(parts)} passages in {len(sections)} section{'s' * (len(sections) != 1)}"
            s["facts"] = {"passages": len(parts), "sections": ", ".join(sections[:30]) + (f" and {len(sections) - 30} more" if len(sections) > 30 else ""), "title": title[:200],
                          "longest passage": f"{max(len(p.text) for p in parts)} characters"}

        with run.stage("embed", halt) as s:
            vectors = embedding.passages([embedding.passage_text(title, p.section, p.text) for p in parts], ref=ref)
            s["summary"] = f"{len(vectors)} vectors · {embedding.MODEL}, {embedding.DIMS} dimensions"

        with run.stage("index", halt) as s:
            replaced = store(doc, pages, parts, vectors, title=title, url=url, path=path, checksum=checksum)
            s["summary"] = f"{len(parts)} passages searchable" + (f" · {replaced} earlier ones replaced" if replaced else "")
            s["facts"] = {"collection": index.live_collection() or index.COLLECTION}
        run.close("passed")
        return "passed"
    except Canceled:
        run.close("canceled", "Stopped between stages: indexing was paused or the service stopped. The document is queued again.", rest="canceled")
        _set_document(doc["id"], "waiting", undo_attempt=True)
        return "canceled"
    except Exception as err:  # noqa: BLE001 - recorded on the run and the document
        message = describe(err)
        log.warning("Run %s: %s failed: %s", run.id, ref, message)
        run.close("failed", message)
        _set_document(doc["id"], "failed", message)
        return "failed"


def _reader() -> str:
    return f"{config.OCR_MODEL}/{extract.OCR_PROMPT_VERSION}"


def read_before(checksum: str) -> dict[int, str]:
    """Pages of this file that an unfinished run has already paid to read."""
    with db.connection() as conn:
        return dict(conn.execute("SELECT page_no, text FROM kb_page_reads WHERE checksum = %s AND reader = %s", (checksum, _reader())).fetchall())


def keep_read(checksum: str, page_no: int, text: str) -> None:
    try:
        with db.connection() as conn:
            conn.execute("INSERT INTO kb_page_reads (checksum, reader, page_no, text) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                         (checksum, _reader(), page_no, text))
    except Exception as err:  # noqa: BLE001 - only a saving is lost
        log.warning("A page that was read could not be kept: %s", describe(err))


def split(doc: dict, pages: list) -> list:
    """The document's passages. An Act or a set of regulations is cited by section, a charter by
    service; other documents by heading and clause."""
    numbered = [(p.no, p.text) for p in pages]
    by_kind = {"act": acts.split, "rule": acts.split, "charter": charters.split}.get(doc["doc_type"])
    parts = (by_kind(numbered) if by_kind else []) or passages.split(numbered)
    if not parts:
        raise ValueError("The text did not split into any passages.")
    return parts


class Changed(Exception):
    """The document was indexed again or removed meanwhile."""


def store(doc: dict, pages: list, parts: list, vectors: list, *, title: str, url: str, path: str, checksum: str,
          same_text: bool = False) -> int:
    """Replaces the document's pages and passages, in Postgres and the index together. Returns how many
    passages it replaced. same_text (resplit): the text is what is stored already, so the links found in
    it stay, and the document must still be as it was read (doc["indexed_at"])."""
    ids = [str(uuid.uuid4()) for _ in parts]  # new ids, so a re-index (reindex.py) sees the change
    payload = index.payload({**doc, "doc_id": doc["id"], "nodes": graph.nodes_of(doc["id"])})
    with db.index_lock():
        try:
            old = _store(doc, pages, parts, vectors, ids, payload, title, url, path, checksum, same_text)
        except BaseException:
            _forget(ids)  # Postgres is as it was, and the old passages are still in the index
            raise
        _forget(old)
    return len(old)


def _forget(ids: list[str]) -> None:
    """Takes passages out of the index. If that fails they stay there unseen: search reads every
    passage it finds from Postgres, where they are gone."""
    try:
        if ids and index.live_collection():
            index.remove(ids)
    except Exception as err:  # noqa: BLE001
        log.warning("%d old passages stay in the search index: %s", len(ids), describe(err))


def _store(doc, pages, parts, vectors, ids, payload, title, url, path, checksum, same_text) -> list[str]:
    """Returns the ids of the passages it replaced, which are still in the index."""
    with db.connection() as conn, conn.transaction():
        if same_text:
            now = conn.execute("SELECT index_status, indexed_at, removed_at FROM kb_documents WHERE id = %s FOR UPDATE", (doc["id"],)).fetchone()
            if not now or now[0] != "indexed" or now[1] != doc["indexed_at"] or now[2]:
                raise Changed(doc["external_id"])
        old = [row[0] for row in conn.execute("DELETE FROM kb_chunks WHERE doc_id = %s RETURNING id::text", (doc["id"],)).fetchall()]
        conn.execute("DELETE FROM kb_page_reads WHERE checksum = %s OR created_at < now() - interval '30 days'", (checksum,))
        conn.execute("DELETE FROM kb_pages WHERE doc_id = %s", (doc["id"],))
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO kb_pages (doc_id, page_no, text, method) VALUES (%s, %s, %s, %s)",
                            [(doc["id"], p.no, p.text, p.method) for p in pages])
            cur.executemany(
                "INSERT INTO kb_chunks (id, doc_id, chunk_no, page_from, page_to, section, para, text, token_count, "
                "embed_model, embed_dims, embedded_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())",
                [(i, doc["id"], p.chunk_no, p.page_from, p.page_to, p.section, p.para, p.text, None,
                  embedding.MODEL, embedding.DIMS) for i, p in zip(ids, parts)])
        conn.execute(
            "UPDATE kb_documents SET title = %s, url = %s, storage_path = %s, checksum = %s, page_count = %s, "
            "index_status = 'indexed', index_error = NULL, indexed_at = now(), retrieved_at = now(), "
            "processing_meta = CASE WHEN %s THEN processing_meta ELSE processing_meta - 'trigger' - 'force' - 'links' - 'link_tries' - 'crashes' END "
            "WHERE id = %s",
            (title, url, path, checksum, len(pages), same_text, doc["id"]))
        # The index last, and the old passages leave it only once this is saved: if anything fails,
        # the document stays searchable as it was.
        index.ensure_collection()
        index.put([index.Passage(i, p.text, v, payload) for i, p, v in zip(ids, parts, vectors)])
    return old


def resplit(dry_run: bool = False, say=print) -> int:
    """Splits every indexed document again from its stored pages, and embeds the ones whose passages
    change. Search keeps working meanwhile. Returns how many changed."""
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        docs = cur.execute(f"SELECT {DOC_FIELDS} FROM kb_documents WHERE index_status = 'indexed' AND removed_at IS NULL "
                           "ORDER BY published_at DESC NULLS LAST").fetchall()
    changed = characters = failed = 0
    for n, doc in enumerate(docs, start=1):
        try:
            with db.connection() as conn:
                pages = [extract.Page(*row) for row in conn.execute(
                    "SELECT page_no, text, method FROM kb_pages WHERE doc_id = %s ORDER BY page_no", (doc["id"],)).fetchall()]
                have = [tuple(row) for row in conn.execute(
                    "SELECT section, para, text, page_from, page_to FROM kb_chunks WHERE doc_id = %s ORDER BY chunk_no", (doc["id"],)).fetchall()]
            parts = split(doc, pages)
            if have == [(p.section, p.para, p.text, p.page_from, p.page_to) for p in parts]:
                continue
            title = (doc["source_id"] == GR_SOURCE and passages.title_of(parts)) or doc["title"]
            texts = [embedding.passage_text(title, p.section, p.text) for p in parts]
            if not dry_run:
                store(doc, pages, parts, embedding.passages(texts, ref=doc["external_id"]), title=title, url=doc["url"],
                      path=doc["storage_path"], checksum=doc["checksum"], same_text=True)
            changed += 1
            characters += sum(map(len, texts))
            say(f"{n}/{len(docs)} {doc['external_id']}: {len(have)} passages, now {len(parts)}")
        except Changed:
            say(f"{n}/{len(docs)} {doc['external_id']}: indexed again meanwhile, left alone")
        except Exception as err:  # noqa: BLE001 - the others go on
            failed += 1
            say(f"{n}/{len(docs)} {doc['external_id']}: failed, left as it was: {describe(err)}")
    say(f"{changed} of {len(docs)} documents {'would change' if dry_run else 'changed'} ({characters:,} characters to embed); {failed} failed")
    return changed


# ---- the worker ------------------------------------------------------------------

state = {"worker": "off", "run": None, "error": None,  # for the admin page
         "auto_queue": {"checked_at": None, "added": 0, "added_at": None, "error": None}}
_next_auto_queue = [0.0]
_auto_queue_lock = threading.Lock()

# What each of work()'s threads is doing, for state: thread name -> GR number, or -> error.
_working: dict[str, str] = {}
_errors: dict[str, str] = {}
_state_lock = threading.Lock()


def _show(name: str, ref: str | None = None, error: str | None = None, check_paused: bool = False) -> None:
    """Records what one thread is doing (ref: the document it works on; error: why it is waiting)
    and sums all threads up in state: "working" while any thread works, run = their GR numbers."""
    is_paused = check_paused and paused()  # a database call, so outside the lock
    with _state_lock:
        for table, value in ((_working, ref), (_errors, error)):
            if value:
                table[name] = value
            else:
                table.pop(name, None)
        state.update(worker="working" if _working else "error" if _errors else "paused" if is_paused else "idle",
                     run=", ".join(sorted(_working.values())) or None, error="; ".join(_errors.values()) or None)


def auto_queue(force: bool = False) -> int | None:
    """Queues GRs from grs that are not queued yet, if the setting is on; at most once a minute.
    Returns how many were added, or None when it did not look."""
    with _auto_queue_lock:  # several threads call this; only one of them looks
        if not force and time.monotonic() < _next_auto_queue[0]:
            return None
        _next_auto_queue[0] = time.monotonic() + AUTO_QUEUE_SECONDS
    record = state["auto_queue"]
    try:
        if not auto_queue_on():
            return None
        added = queue_grs(only_new=True)
        record.update(checked_at=_now(), error=None)
        if added:
            record.update(added=added, added_at=_now())
            log.info("Auto-queue: %s new GR(s) queued", added)
        return added
    except Exception as err:  # noqa: BLE001 - shown on the admin page; indexing goes on
        record.update(checked_at=_now(), error=describe(err))
        log.warning("Auto-queue failed: %s", describe(err))
        return None


_recovered = [False]  # this process has gone through recover() once


def work(stop: threading.Event, wake: threading.Event | None = None, until_empty: bool = False,
         parallel: int | None = None) -> None:
    """Works through the queue until `stop` (or, with until_empty, until nothing is due), on
    `parallel` documents at once (INDEX_PARALLEL), one thread each. Returns when all have ended."""
    wake = wake or threading.Event()
    with db.connection() as lock:
        if not lock.execute("SELECT pg_try_advisory_lock(%s)", (WORKER_LOCK,)).fetchone()[0]:
            raise AlreadyRunning("Another process is working through the queue.")
        canceled = recover(crashed=not _recovered[0])
        _recovered[0] = True
        if canceled:
            log.info("Canceled %s run(s) that a stop cut short", canceled)
        with _state_lock:
            _working.clear()
            _errors.clear()
            state.update(worker="idle", run=None, error=None)
        threads = [threading.Thread(target=_work_thread, args=(stop, wake, until_empty), name=f"pipeline-{n + 1}", daemon=True)
                   for n in range(max(1, parallel or config.INDEX_PARALLEL))]
        for thread in threads:
            thread.start()
        for thread in threads:
            while thread.is_alive():
                thread.join(0.5)
                if stop.is_set():
                    wake.set()  # so threads waiting for work see the stop
    with _state_lock:
        state.update(worker="off", run=None)


def _put_back(doc: dict, message: str, stop: threading.Event) -> None:
    """Marks a document failed after an unexpected error, however long Postgres is away: left as
    "processing" it could not be run again or removed until the service restarts."""
    while True:
        try:
            return _set_document(doc["id"], "failed", message)
        except Exception as err:  # noqa: BLE001
            log.warning("Could not mark %s as failed: %s", doc["external_id"], describe(err))
            if stop.wait(ERROR_SECONDS):
                return  # recover() queues it again at the next start


BUDGET_SPENT = "Today's indexing budget is spent. Indexing goes on tomorrow, or when the limit is raised."


def _work_thread(stop: threading.Event, wake: threading.Event, until_empty: bool) -> None:
    """One of work()'s threads: takes the next document, works on it, and goes round again.
    An unexpected error (e.g. Postgres restarting) fails that document and pauses this thread
    for a minute; the other threads go on."""
    name = threading.current_thread().name
    try:
        while not stop.is_set():
            doc = None
            try:
                auto_queue()
                if budget.used_up():
                    if until_empty:
                        log.warning(BUDGET_SPENT)
                        return
                    _show(name, error=BUDGET_SPENT)
                    wake.wait(IDLE_SECONDS)
                    wake.clear()
                    continue
                doc = claim()
                if doc is None:
                    if until_empty:
                        return
                    _show(name, check_paused=True)
                    wake.wait(IDLE_SECONDS)
                    wake.clear()
                    continue
                wake.set()  # there may be more: the threads waiting for work look too
                _show(name, doc["external_id"])
                source = doc["source_id"]  # each source is paused by itself
                if process(doc, lambda: stop.is_set() or paused(source)) == "canceled":
                    stop.wait(CANCELED_SECONDS)
                extract.release_memory()
                _show(name)
            except Exception as err:  # noqa: BLE001 - shown on the admin page; the other threads go on
                message = describe(err)
                log.exception("Indexing thread %s stopped by an error; going on in a minute", name)
                _show(name, error=message)
                if doc:
                    _put_back(doc, message, stop)
                stop.wait(ERROR_SECONDS)
    finally:
        _show(name)


class Worker:
    """The service's background worker: keeps working through the queue, restarting after errors."""

    def __init__(self):
        self.stop, self.wake = threading.Event(), threading.Event()

    def start(self) -> None:
        threading.Thread(target=self._loop, name="pipeline", daemon=True).start()

    def shut_down(self) -> None:
        """The service is stopping (a deploy): what is being worked on is marked, so that the next
        start does not take it for a crash."""
        self.stop.set()
        self.wake.set()
        if state["worker"] in ("off", "waiting"):  # another process has the queue
            return
        try:
            with db.connection() as conn:
                conn.execute("UPDATE kb_documents SET processing_meta = processing_meta || '{\"stopped\": true}' WHERE index_status = 'processing'")
        except Exception as err:  # noqa: BLE001 - it counts as a crash then
            log.warning("Could not mark the documents being worked on: %s", describe(err))

    def _loop(self) -> None:
        while not self.stop.is_set():
            try:
                work(self.stop, self.wake)
            except AlreadyRunning as err:
                state.update(worker="waiting", error=str(err))
            except Exception as err:  # noqa: BLE001 - e.g. Postgres restarting
                log.exception("Indexing worker stopped; starting again in a minute")
                state.update(worker="error", error=describe(err))
            self.stop.wait(60)


# ---- the admin page --------------------------------------------------------------

RUN_STATUSES = ("running", "passed", "failed", "skipped", "canceled")


def overview(status: str | None = None, before: int | None = None, limit: int = 50) -> dict:
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        runs = cur.execute("""
            SELECT r.id, r.trigger, r.status, r.stages, r.error, r.started_at, r.finished_at,
                   d.id::text AS doc_id, d.external_id, d.title, d.title_en, d.url, d.index_status, d.index_attempts,
                   -- calls are logged a moment after they end, so the window runs a minute past
                   -- the run, but never into the document's next run
                   (SELECT sum(u.cost_usd) FROM ai_usage u WHERE u.ref = d.external_id AND u.created_at >= r.started_at
                      AND u.created_at < least(coalesce(r.finished_at, now()) + interval '1 minute',
                          coalesce((SELECT min(n.started_at) FROM kb_runs n WHERE n.doc_id = r.doc_id AND n.id > r.id), 'infinity'))) AS cost_usd
            FROM kb_runs r JOIN kb_documents d ON d.id = r.doc_id
            WHERE (%(status)s::text IS NULL OR r.status = %(status)s) AND (%(before)s::bigint IS NULL OR r.id < %(before)s)
            ORDER BY r.id DESC LIMIT %(limit)s""", {"status": status, "before": before, "limit": limit}).fetchall()
        run_counts = {r["status"]: r["n"] for r in cur.execute("SELECT status, count(*) AS n FROM kb_runs GROUP BY status").fetchall()}
        queue = cur.execute("""
            SELECT d.id::text AS doc_id, d.external_id, d.title, d.title_en, d.index_status, d.index_attempts, d.index_error,
                   CASE WHEN d.index_status = 'failed' THEN d.updated_at + make_interval(mins => %(mins)s * d.index_attempts) END AS next_try
            FROM kb_documents d
            WHERE d.removed_at IS NULL AND (d.index_status = 'waiting' OR (d.index_status = 'failed' AND d.index_attempts < %(max)s))
            ORDER BY d.index_status = 'failed', d.published_at DESC NULLS LAST, d.created_at LIMIT 10""",
            {"mins": RETRY_MINUTES, "max": MAX_ATTEMPTS}).fetchall()
        gave_up = cur.execute("SELECT count(*) AS n FROM kb_documents WHERE removed_at IS NULL AND index_status = 'failed' AND index_attempts >= %s",
                              (MAX_ATTEMPTS,)).fetchone()["n"]
    for run in runs:
        run["cost_usd"] = float(run["cost_usd"]) if run["cost_usd"] is not None else None
    return {
        "paused": paused(), "worker": {k: v for k, v in state.items() if k != "auto_queue"},
        "auto_queue": {"enabled": auto_queue_on(), "every_seconds": AUTO_QUEUE_SECONDS, **state["auto_queue"]},
        "documents": db.document_counts(), "gave_up": gave_up, "budget": budget.today(),
        "runs": runs, "run_counts": {s: run_counts.get(s, 0) for s in RUN_STATUSES}, "queue": queue,
        "max_attempts": MAX_ATTEMPTS, "stages": list(STAGES),
    }


# ---- command line ----------------------------------------------------------------

def main(args: list[str]) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args[:1] == ["queue"] and len(args) > 1:
        added = queue_grs(latest=int(args[2])) if args[1] == "--latest" and len(args) == 3 else queue_grs(ref_ids=args[1:])
        print(f"Queued {added} new document(s)")
    elif args == ["run"]:
        try:
            work(threading.Event(), until_empty=True)
        except AlreadyRunning:
            print("The knowledge service's worker is running: it works through the queue by itself.")
            return 1
    elif args[:1] == ["resplit"] and args[1:] in ([], ["--dry-run"]):
        resplit(dry_run=bool(args[1:]))
    elif args == ["status"]:
        print(db.document_counts(), "paused" if paused() else "")
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
