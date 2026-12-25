"""What indexing may cost per day (IST): reading pages, embedding and linking. Chat answers have a
limit of their own, kept by the API. Changed on the admin Indexing page (app_settings).
"""
import threading
import time

from psycopg.types.json import Jsonb

import db

KEY = "knowledge.daily_index_usd"
DEFAULT_USD = 10.0
PURPOSES = ("ocr", "embed", "link")
CHECK_SECONDS = 30

_checked = {"at": float("-inf"), "used_up": False}
_lock = threading.Lock()


def today() -> dict:
    """{"limit_usd", "spent_usd"} for today."""
    with db.connection() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = %s", (KEY,)).fetchone()
        spent = conn.execute(
            "SELECT coalesce(sum(cost_usd), 0) FROM ai_usage WHERE service = 'knowledge' AND purpose = ANY(%s) "
            "AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'",
            (list(PURPOSES),)).fetchone()[0]
    return {"limit_usd": float(row[0]) if row else DEFAULT_USD, "spent_usd": float(spent)}


def used_up() -> bool:
    """Looked up at most twice a minute. Documents already begun are finished."""
    with _lock:
        if time.monotonic() - _checked["at"] >= CHECK_SECONDS:
            now = today()
            _checked.update(at=time.monotonic(), used_up=now["spent_usd"] >= now["limit_usd"])
        return _checked["used_up"]


def set_limit(usd: float) -> None:
    with db.connection() as conn:
        conn.execute("INSERT INTO app_settings (key, value, updated_at) VALUES (%s, %s, now()) "
                     "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", (KEY, Jsonb(usd)))
    with _lock:
        _checked["at"] = float("-inf")
