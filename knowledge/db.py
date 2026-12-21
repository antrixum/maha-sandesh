"""v2's own Postgres (DATABASE_URL). Tables: db/migrations/002_knowledge.sql, which the
API applies when it starts."""
from contextlib import contextmanager

from psycopg import connect, errors, sql
from psycopg.rows import dict_row  # noqa: F401  (used by callers)
from psycopg.types.json import Jsonb

from config import DATABASE_URL

INDEX_STATUSES = ("waiting", "processing", "indexed", "failed")
# Held by whatever writes passages to the search index (the indexing pipeline, reindex.py),
# so that a re-index can catch up and switch collections without missing a passage.
INDEX_LOCK = 20_906
MissingTable = errors.UndefinedTable


def connection():
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not set")
    return connect(DATABASE_URL, connect_timeout=5, autocommit=True)


def insert(table: str, row: dict) -> None:
    """Adds one row; dict and list values are stored as JSON."""
    values = [Jsonb(v) if isinstance(v, dict) else v for v in row.values()]
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
        sql.Identifier(table),
        sql.SQL(", ").join(map(sql.Identifier, row)),
        sql.SQL(", ").join(sql.Placeholder() * len(row)),
    )
    with connection() as conn:
        conn.execute(query, values)


@contextmanager
def index_lock():
    """Waits for, then holds, the index lock until the block ends."""
    with connection() as conn:
        conn.execute("SELECT pg_advisory_lock(%s)", (INDEX_LOCK,))
        try:
            yield
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (INDEX_LOCK,))


def document_counts() -> dict[str, int]:
    """How many documents are waiting, processing, indexed and failed."""
    with connection() as conn:
        found = dict(conn.execute("SELECT index_status, count(*) FROM kb_documents WHERE removed_at IS NULL GROUP BY index_status").fetchall())
    return {status: found.get(status, 0) for status in INDEX_STATUSES}
