"""Supabase access, with the service-role key. Tables: db/migrations/001_knowledge.sql."""
from functools import lru_cache

from config import SUPABASE_KEY, SUPABASE_URL, table

INDEX_STATUSES = ("waiting", "processing", "indexed", "failed")


@lru_cache(maxsize=1)
def client():
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set")
    from supabase import create_client

    return create_client(SUPABASE_URL, SUPABASE_KEY)


def rows(name: str):
    """Query builder for one of our tables, e.g. rows("kb_documents").select("id")."""
    return client().table(table(name))


def document_counts() -> dict[str, int]:
    """How many documents are waiting, processing, indexed and failed."""
    return {
        status: rows("kb_documents").select("id", count="exact").eq("index_status", status).limit(1).execute().count or 0
        for status in INDEX_STATUSES
    }
