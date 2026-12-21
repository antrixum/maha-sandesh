"""v2's own Postgres (DATABASE_URL). The grs table is created by the API's migrations
(db/migrations/001_core.sql); this module only reads and writes rows."""
import psycopg

from config import DATABASE_URL, GR_TABLE
from departments import get_department_code_from_name


def is_database_configured():
    return bool(DATABASE_URL)


def get_db_connection():
    if not is_database_configured():
        raise ValueError("DATABASE_URL is not set")
    return psycopg.connect(DATABASE_URL, connect_timeout=10, autocommit=True)


def init_db():
    # The schema is managed by the API's migrations; nothing to do here.
    pass


def get_existing_reference_ids(reference_ids):
    """
    Given a list of reference IDs, returns the ones that already exist in the database.
    """
    if not reference_ids:
        return set()
    with get_db_connection() as conn:
        rows = conn.execute(f"SELECT ref_id FROM {GR_TABLE} WHERE ref_id = ANY(%s)", (list(reference_ids),)).fetchall()
    return {row[0] for row in rows}


def get_reference_ids_by_department(department_name):
    """
    Returns a set of all reference IDs currently stored for a given department.
    """
    if not department_name:
        return set()
    dept_code = get_department_code_from_name(department_name)
    if not dept_code:
        return set()
    with get_db_connection() as conn:
        rows = conn.execute(f"SELECT ref_id FROM {GR_TABLE} WHERE department_name = %s", (dept_code,)).fetchall()
    return {row[0] for row in rows}


def save_resolutions(resolutions):
    """
    Saves a list of resolution dictionaries to the database. A reference ID that is
    already stored is left as it is. Returns the number of rows actually inserted.
    """
    if not resolutions:
        return 0

    records = [
        (res['reference_id'], res['title'], res['date'], res['url'], get_department_code_from_name(res['department']))
        for res in resolutions
    ]
    inserted_count = 0
    batch_size = 500
    with get_db_connection() as conn:
        for i in range(0, len(records), batch_size):
            batch = records[i:i + batch_size]
            try:
                cur = conn.execute(
                    f"""INSERT INTO {GR_TABLE} (ref_id, title, gr_date, pdf_link, department_name)
                        SELECT * FROM unnest(%s::text[], %s::text[], %s::text[], %s::text[], %s::int[])
                        ON CONFLICT (ref_id) DO NOTHING""",
                    tuple(list(col) for col in zip(*batch)),
                )
                inserted_count += cur.rowcount
            except Exception as e:
                print(f"Error saving resolutions batch: {e}")
    return inserted_count
