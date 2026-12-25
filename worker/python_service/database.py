"""v2's own Postgres (DATABASE_URL). The tables come from the API's migrations (db/migrations):
grs, and pending_alerts, the GRs whose alerts are still to be sent (by the Node side)."""
import psycopg
from psycopg.types.json import Jsonb

from config import DATABASE_URL
from departments import get_department_code_from_name

BATCH_SIZE = 500


def is_database_configured():
    return bool(DATABASE_URL)


def get_db_connection():
    if not is_database_configured():
        raise ValueError("DATABASE_URL is not set")
    return psycopg.connect(DATABASE_URL, connect_timeout=10, autocommit=True)


def get_existing_reference_ids(reference_ids):
    """Of these reference ids, the ones already stored."""
    if not reference_ids:
        return set()
    with get_db_connection() as conn:
        rows = conn.execute("SELECT ref_id FROM grs WHERE ref_id = ANY(%s)", (list(reference_ids),)).fetchall()
    return {row[0] for row in rows}


def save_resolutions(resolutions, alert=False):
    """Saves GRs; one that is already stored is left as it is. Returns the ref ids actually added.

    alert=True also queues their alerts in pending_alerts, in the same transaction, so a GR is
    never stored without the alerts it owes."""
    saved = []
    if not resolutions:
        return saved
    records = [
        (r["reference_id"], r["title"], r["date"], r["url"], get_department_code_from_name(r["department"]), r["department"])
        for r in resolutions
    ]
    with get_db_connection() as conn:
        for i in range(0, len(records), BATCH_SIZE):
            batch = records[i:i + BATCH_SIZE]
            with conn.transaction():
                added = [row[0] for row in conn.execute(
                    """INSERT INTO grs (ref_id, title, gr_date, pdf_link, department_name, department_raw)
                       SELECT * FROM unnest(%s::text[], %s::text[], %s::text[], %s::text[], %s::int[], %s::text[])
                       ON CONFLICT (ref_id) DO NOTHING RETURNING ref_id""",
                    tuple(list(col) for col in zip(*batch)),
                ).fetchall()]
                if alert and added:
                    conn.execute(
                        "INSERT INTO pending_alerts (ref_id) SELECT unnest(%s::text[]) ON CONFLICT (ref_id) DO NOTHING",
                        (added,),
                    )
            saved += added
    return saved


def unlabelled(new_ids, limit):
    """GRs to label: the ones just saved, and the ones whose alerts still wait for their labels."""
    with get_db_connection() as conn:
        rows = conn.execute(
            """SELECT ref_id, title, department_raw FROM grs
               WHERE classification IS NULL
                 AND (ref_id = ANY(%s) OR ref_id IN (SELECT ref_id FROM pending_alerts))
               ORDER BY ref_id DESC LIMIT %s""",
            (list(new_ids), limit),
        ).fetchall()
    return [{"reference_id": r[0], "title": r[1] or "", "department": r[2] or ""} for r in rows]


def save_labels(labels):
    """{ref_id: classification}, saved with the GR."""
    with get_db_connection() as conn, conn.transaction():
        for ref_id, classification in labels.items():
            conn.execute("UPDATE grs SET classification = %s WHERE ref_id = %s", (Jsonb(classification), ref_id))
