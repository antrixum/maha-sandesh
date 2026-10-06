from supabase import create_client
from config import SUPABASE_URL, SUPABASE_KEY, SUPABASE_GOVT_RES_TABLE
from departments import get_department_code_from_name

def is_supabase_configured():
    from config import SUPABASE_URL, SUPABASE_KEY
    return bool(SUPABASE_URL and SUPABASE_KEY)

def get_db_connection():
    if not is_supabase_configured():
        raise ValueError("Supabase credentials not configured in environment")
    return create_client(SUPABASE_URL, SUPABASE_KEY)

def init_db():
    # In Supabase, the table schema is managed externally.
    # We can just verify the connection here if we want.
    pass

def get_existing_reference_ids(reference_ids):
    """
    Given a list of reference IDs, returns the ones that already exist in the database.
    """
    if not reference_ids:
        return set()
    
    supabase = get_db_connection()
    existing = set()
    
    # We query in batches of 100 to avoid overly large GET queries
    batch_size = 100
    for i in range(0, len(reference_ids), batch_size):
        batch = reference_ids[i:i + batch_size]
        response = supabase.table(SUPABASE_GOVT_RES_TABLE).select("ref_id").in_("ref_id", batch).execute()
        for row in response.data:
            existing.add(row["ref_id"])
            
    return existing

def get_reference_ids_by_department(department_name):
    """
    Returns a set of all reference IDs currently stored for a given department.
    """
    if not department_name:
        return set()
    
    dept_code = get_department_code_from_name(department_name)
    if not dept_code:
        return set()
        
    supabase = get_db_connection()
    existing = set()
    
    # Paginate through results if there are many
    limit = 1000
    offset = 0
    while True:
        response = supabase.table(SUPABASE_GOVT_RES_TABLE).select("ref_id").eq("department_name", dept_code).range(offset, offset + limit - 1).execute()
        data = response.data
        if not data:
            break
        for row in data:
            existing.add(row["ref_id"])
        if len(data) < limit:
            break
        offset += limit
        
    return existing

def save_resolutions(resolutions):
    """
    Saves a list of resolution dictionaries to the database.
    Skips existing ones implicitly if upsert is used, but since we already filtered them,
    we can just batch insert/upsert.
    Returns the number of rows actually inserted.
    """
    if not resolutions:
        return 0
        
    supabase = get_db_connection()
    records = []
    
    for res in resolutions:
        dept_code = get_department_code_from_name(res['department'])
        records.append({
            "ref_id": res['reference_id'],
            "title": res['title'],
            "gr_date": res['date'],
            "pdf_link": res['url'],
            "department_name": dept_code
        })
        
    batch_size = 500
    inserted_count = 0
    
    for i in range(0, len(records), batch_size):
        batch = records[i:i + batch_size]
        try:
            # We use upsert to ignore duplicates just in case
            response = supabase.table(SUPABASE_GOVT_RES_TABLE).upsert(batch, on_conflict="ref_id").execute()
            inserted_count += len(response.data)
        except Exception as e:
            print(f"Error saving resolutions batch: {e}")
            
    return inserted_count
