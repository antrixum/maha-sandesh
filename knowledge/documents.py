"""Documents on the admin Knowledge page (C.17): what is indexed, waiting or failed, by source;
documents uploaded by hand (circulars, notifications...), and removing a document from the chat.

An upload is saved as our copy (extract.keep_original) and queued: the indexing worker reads,
splits, embeds and indexes it like a GR, after which the chat can cite it. Removing deletes its
pages, passages and index points but keeps the row and the file, so "Re-index" can bring it back
(and auto-queue does not add a removed GR again).
"""
import re
import secrets
from datetime import date, datetime, timezone

import db
import extract
import index

UPLOAD_SOURCE = "admin-upload"
DOC_TYPES = ("circular", "notification", "gr", "order", "act", "rule", "guideline", "report", "other")
LANGS = ("mr", "en", "hi")
# 1 = binding law ... 5 = news report (kb_documents.authority_level)
AUTHORITY = {"act": 1, "rule": 1, "notification": 2, "gr": 2, "order": 2, "circular": 3, "guideline": 3, "report": 4, "other": 4}
STATUSES = ("waiting", "processing", "indexed", "failed", "removed")
_REF = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$")


class Refused(ValueError):
    """The request cannot be done; the message says why (shown to the operator)."""


class Conflict(Refused):
    pass


def overview(source: str | None = None, status: str | None = None, q: str | None = None,
             limit: int = 50, offset: int = 0) -> dict:
    """Counts by source and status, and one page of documents, newest first."""
    where, params = ["true"], {"limit": limit, "offset": offset}
    if source:
        where.append("d.source_id = %(source)s")
        params["source"] = source
    if status == "removed":
        where.append("d.removed_at IS NOT NULL")
    elif status:
        where.append("d.removed_at IS NULL AND d.index_status = %(status)s")
        params["status"] = status
    if q:
        where.append("(d.external_id ILIKE %(q)s OR d.title ILIKE %(q)s OR coalesce(d.title_en, '') ILIKE %(q)s)")
        params["q"] = f"%{q}%"
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        counts = cur.execute("""
            SELECT s.id AS source_id, s.name, s.enabled, s.last_run,
                   count(d.id) FILTER (WHERE d.removed_at IS NULL AND d.index_status = 'waiting') AS waiting,
                   count(d.id) FILTER (WHERE d.removed_at IS NULL AND d.index_status = 'processing') AS processing,
                   count(d.id) FILTER (WHERE d.removed_at IS NULL AND d.index_status = 'indexed') AS indexed,
                   count(d.id) FILTER (WHERE d.removed_at IS NULL AND d.index_status = 'failed') AS failed,
                   count(d.id) FILTER (WHERE d.removed_at IS NOT NULL) AS removed
            FROM kb_sources s LEFT JOIN kb_documents d ON d.source_id = s.id
            GROUP BY s.id ORDER BY count(d.id) DESC, s.id""").fetchall()
        rows = cur.execute(f"""
            SELECT d.id::text AS id, d.source_id, d.external_id, d.doc_type, d.title, d.title_en, d.lang, d.url,
                   d.published_at, d.page_count, d.licence, d.index_status, d.index_error, d.index_attempts,
                   d.indexed_at, d.removed_at, d.created_at, d.storage_path IS NOT NULL AS has_file,
                   (SELECT count(*) FROM kb_chunks c WHERE c.doc_id = d.id) AS passages
            FROM kb_documents d WHERE {' AND '.join(where)}
            ORDER BY d.created_at DESC, d.published_at DESC NULLS LAST LIMIT %(limit)s OFFSET %(offset)s""", params).fetchall()
        total = cur.execute(f"SELECT count(*) AS n FROM kb_documents d WHERE {' AND '.join(where)}", params).fetchone()["n"]
    for row in rows:
        row["status"] = "removed" if row["removed_at"] else row["index_status"]
    return {"sources": counts, "documents": rows, "total": total, "doc_types": list(DOC_TYPES)}


def upload(data: bytes, *, title: str, doc_type: str, licence: str, lang: str = "mr", external_id: str | None = None,
           published_at: str | None = None, title_en: str | None = None, issuer: str | None = None) -> dict:
    """Saves an uploaded PDF and queues it for indexing. Returns the new document's id and number."""
    title, licence = (title or "").strip(), (licence or "").strip()
    if not data.startswith(b"%PDF-"):
        raise Refused("The file is not a PDF.")
    if len(data) > extract.MAX_PDF_BYTES:
        raise Refused(f"The file is larger than {extract.MAX_PDF_BYTES // 2**20} MB.")
    if not 2 <= len(title) <= 500:
        raise Refused("Give the document's title (2 to 500 characters).")
    if doc_type not in DOC_TYPES:
        raise Refused("Choose the kind of document.")
    if lang not in LANGS:
        raise Refused("Choose the document's main language.")
    if not licence:
        raise Refused("Say under what terms we may use it (the licence), e.g. 'Government document, public'.")
    published = None
    if published_at:
        try:
            published = date.fromisoformat(published_at)
        except ValueError:
            raise Refused("The date must be YYYY-MM-DD.") from None
    ref = (external_id or "").strip() or f"U-{datetime.now(timezone.utc):%Y%m%d}-{secrets.token_hex(3)}"
    if not _REF.match(ref):
        raise Refused("The document number may use letters, digits and . _ / - (up to 80).")
    with db.connection() as conn:
        if conn.execute("SELECT 1 FROM kb_documents WHERE source_id = %s AND external_id = %s", (UPLOAD_SOURCE, ref)).fetchone():
            raise Conflict(f"A document numbered {ref} was already uploaded.")
    path, checksum = extract.keep_original(data, UPLOAD_SOURCE, ref)
    with db.connection() as conn:
        conn.execute("""INSERT INTO kb_sources (id, name, pillar, enabled) VALUES (%s, 'Uploaded in the admin console', 'legal', true)
                        ON CONFLICT (id) DO NOTHING""", (UPLOAD_SOURCE,))
        row = conn.execute("""
            INSERT INTO kb_documents (source_id, external_id, pillar, doc_type, title, title_en, lang, issuer, jurisdiction,
                                      authority_level, published_at, licence, storage_path, checksum, retrieved_at,
                                      processing_meta)
            VALUES (%s, %s, 'legal', %s, %s, %s, %s, %s, 'Maharashtra', %s, %s, %s, %s, %s, now(), '{"trigger": "manual"}')
            RETURNING id::text""",
            (UPLOAD_SOURCE, ref, doc_type, title, (title_en or "").strip() or None, lang, (issuer or "").strip() or None,
             AUTHORITY[doc_type], published, licence, path, checksum)).fetchone()
    return {"id": row[0], "external_id": ref, "size": len(data)}


def remove(doc_id: str) -> dict:
    """Takes a document out of the chat: its passages leave the index and the database."""
    with db.index_lock(), db.connection() as conn, conn.transaction():
        # Looked at under the row's lock, so the pipeline cannot take it in between.
        row = conn.execute("SELECT index_status, removed_at, external_id FROM kb_documents WHERE id = %s FOR UPDATE", (doc_id,)).fetchone()
        if not row:
            raise LookupError(doc_id)
        if row[0] == "processing":
            raise Conflict("It is being indexed right now. Try again when that run ends.")
        passages = conn.execute("DELETE FROM kb_chunks WHERE doc_id = %s", (doc_id,)).rowcount
        conn.execute("DELETE FROM kb_pages WHERE doc_id = %s", (doc_id,))
        conn.execute("UPDATE kb_documents SET removed_at = coalesce(removed_at, now()), index_error = NULL, "
                     # so that indexing it again does all the work, although the file has not changed
                     "checksum = NULL, indexed_at = NULL WHERE id = %s", (doc_id,))
        # The index last: if it fails, the transaction is rolled back and nothing changes.
        if index.live_collection():
            index.remove_document(doc_id)
    return {"removed": True, "external_id": row[2], "passages": passages}
