"""Connectors: find a source's documents and queue them for indexing (docs/todo.md, M.05).

A connector lists what a source publishes as Items. This module adds the new ones to
kb_documents, queues changed ones again, and links each to its department in the graph; the
indexing pipeline does the rest. A source is checked once a day while it is switched on
(kb_sources.enabled), and an hour later if the check failed. Counts go to kb_sources.last_run.

  python -m connectors list                     the sources, and what their last check found
  python -m connectors check pmc-law            check one now (add --dry-run to only count)
  python -m connectors on|off pmc-law           switch one on or off
"""
import logging
import threading
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, timezone

from psycopg.types.json import Jsonb

import db
import graph

log = logging.getLogger("knowledge.connectors")

EVERY_HOURS = 24
RETRY_HOURS = 1
LOOK_SECONDS = 600  # how often the service looks for a source that is due


@dataclass
class Item:
    """One document, as its source lists it."""
    external_id: str
    title: str
    doc_type: str
    url: str
    title_en: str | None = None
    lang: str = "mr"
    issuer: str | None = None
    published_at: date | None = None
    authority_level: int = 3
    changed: str | None = None  # the source's own mark of when it changed
    meta: dict = field(default_factory=dict)  # kept in processing_meta
    nodes: list[tuple[str, str]] = field(default_factory=list)  # (node id, relation), as the source states them


@dataclass
class Listing:
    items: Iterable[Item]
    skipped: Counter = field(default_factory=Counter)  # why entries were left out -> how many; filled while reading


# source id -> function returning its Listing. Filled in by pmc.py.
SOURCES: dict[str, Callable[[], Listing]] = {}


def source(source_id: str):
    def register(function: Callable[[], Listing]):
        SOURCES[source_id] = function
        return function
    return register


def save(source_id: str, item: Item) -> str:
    """Adds or updates one document. Returns 'new', 'changed' or 'same'."""
    meta = {**item.meta, "source_changed": item.changed}
    with db.connection() as conn, conn.transaction():
        row = conn.execute("""
            INSERT INTO kb_documents (source_id, external_id, pillar, doc_type, title, title_en, lang, issuer, jurisdiction,
                                      authority_level, published_at, url, processing_meta)
            SELECT s.id, %(external_id)s, s.pillar, %(doc_type)s, %(title)s, %(title_en)s, %(lang)s, %(issuer)s, 'Maharashtra',
                   %(authority_level)s, %(published_at)s, %(url)s, %(meta)s
            FROM kb_sources s WHERE s.id = %(source)s
            ON CONFLICT (source_id, external_id) DO NOTHING RETURNING id::text""",
            {**{k: getattr(item, k) for k in ("external_id", "doc_type", "title", "title_en", "lang", "issuer", "authority_level", "published_at", "url")},
             "source": source_id, "meta": Jsonb(meta)}).fetchone()
        result = "new"
        if row is None:
            # A removed document stays removed, and one being indexed is looked at again next time.
            changed = conn.execute("""
                UPDATE kb_documents SET title = %s, title_en = %s, published_at = %s, url = %s, processing_meta = processing_meta || %s,
                       index_status = 'waiting', index_attempts = 0
                WHERE source_id = %s AND external_id = %s AND removed_at IS NULL AND index_status <> 'processing'
                  AND (processing_meta->>'source_changed' IS DISTINCT FROM %s)""",
                (item.title, item.title_en, item.published_at, item.url, Jsonb(meta), source_id, item.external_id, item.changed)).rowcount
            result = "changed" if changed else "same"
            row = conn.execute("SELECT id::text FROM kb_documents WHERE source_id = %s AND external_id = %s",
                               (source_id, item.external_id)).fetchone()
        for node, relation in item.nodes:
            graph.link(conn, row[0], node, relation, "source")
    return result


def check(source_id: str, dry_run: bool = False) -> dict:
    """Reads the source's list and queues what is new or changed; a dry run only counts. Returns the counts."""
    listing = SOURCES[source_id]()
    counts: Counter = Counter()
    known: set[str] = set()
    if dry_run:
        with db.connection() as conn:
            known = {r[0] for r in conn.execute("SELECT external_id FROM kb_documents WHERE source_id = %s", (source_id,))}
    for item in listing.items:
        counts["found"] += 1
        counts[("same" if item.external_id in known else "new") if dry_run else save(source_id, item)] += 1
    return {**{k: counts[k] for k in ("found", "new", "changed", "same")}, "skipped": dict(listing.skipped)}


def take_due() -> str | None:
    """Takes one source whose check is due, so that no other process checks it too. It counts as
    checked only when record() says so: if the service stops first, it is due again in an hour."""
    with db.connection() as conn:
        row = conn.execute("""
            UPDATE kb_sources SET last_run_at = now() - make_interval(hours => %s) WHERE id = (
              SELECT id FROM kb_sources WHERE enabled AND schedule IS NOT NULL AND id = ANY(%s)
                AND (last_run_at IS NULL OR last_run_at < now() - make_interval(hours => %s))
              ORDER BY last_run_at NULLS FIRST LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id""",
            (EVERY_HOURS - RETRY_HOURS, list(SOURCES), EVERY_HOURS)).fetchone()
    return row[0] if row else None


def record(source_id: str, result: dict, failed: bool = False) -> None:
    """Keeps a check's result for the admin page. A dry run does not put off the next real check."""
    result = {**result, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    with db.connection() as conn:
        conn.execute("UPDATE kb_sources SET last_run = %s, last_run_at = CASE WHEN %s THEN last_run_at ELSE now() - make_interval(hours => %s) END WHERE id = %s",
                     (Jsonb(result), bool(result.get("dry_run")), EVERY_HOURS - RETRY_HOURS if failed else 0, source_id))


# Checks run one at a time, so a source's website never gets two at once.
_one_at_a_time = threading.Lock()
_checking: set[str] = set()  # running, or waiting for their turn
_state_lock = threading.Lock()


def checking() -> set[str]:
    with _state_lock:
        return set(_checking)


def run_check(source_id: str) -> int:
    """Checks one source and records what it found, or the error. A source that is switched off is
    only counted. Returns how many documents were queued."""
    with _state_lock:
        if source_id in _checking:
            return 0
        _checking.add(source_id)
    try:
        with _one_at_a_time:
            dry_run = not is_enabled(source_id)
            try:
                graph.ensure_loaded()
                result = check(source_id, dry_run)
            except Exception as err:  # noqa: BLE001 - kept for the admin page; the other sources go on
                log.warning("Checking %s failed: %s", source_id, err)
                record(source_id, {"error": f"{type(err).__name__}: {err}"[:500], "dry_run": dry_run}, failed=True)
                return 0
            record(source_id, {**result, "dry_run": dry_run})
            log.info("Checked %s%s: %s", source_id, " (only counted)" if dry_run else "", result)
            return 0 if dry_run else result["new"] + result["changed"]
    finally:
        with _state_lock:
            _checking.discard(source_id)


def start_check(source_id: str, wake: threading.Event) -> None:
    """Runs a check in the background, for the admin page."""
    def work() -> None:
        try:
            if run_check(source_id):
                wake.set()
        except Exception as err:  # noqa: BLE001 - e.g. Postgres restarting
            log.warning("The check of %s could not be recorded: %s", source_id, err)
    threading.Thread(target=work, name=f"check-{source_id}", daemon=True).start()


def is_enabled(source_id: str) -> bool:
    with db.connection() as conn:
        row = conn.execute("SELECT enabled FROM kb_sources WHERE id = %s", (source_id,)).fetchone()
    return bool(row and row[0])


def set_enabled(source_id: str, enabled: bool) -> None:
    """Off: nothing new is looked for, and its waiting documents are not indexed. What is indexed stays."""
    with db.connection() as conn:
        if not conn.execute("UPDATE kb_sources SET enabled = %s WHERE id = %s", (enabled, source_id)).rowcount:
            raise LookupError(source_id)


def check_due() -> int:
    """Checks every source that is due. Returns how many documents were queued."""
    queued = 0
    while source_id := take_due():
        queued += run_check(source_id)
    return queued


def run(stop: threading.Event, wake: threading.Event) -> None:
    """The service's background thread: looks for due sources until `stop`."""
    while not stop.is_set():
        try:
            if check_due():
                wake.set()  # the indexing worker has something to do
        except Exception as err:  # noqa: BLE001 - e.g. Postgres restarting
            log.warning("Looking for due sources failed: %s", err)
        stop.wait(LOOK_SECONDS)


from . import pmc  # noqa: E402,F401  (registers its sources)
