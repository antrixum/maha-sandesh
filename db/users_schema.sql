-- ==============================================================================
-- Maharashtra Government Resolutions (GR) Intelligence - User Schema
-- Table: "gov-users-v2" (Brand new table - does NOT touch or drop existing tables)
-- Run this script in your Supabase SQL Editor (https://supabase.com/dashboard)
-- ==============================================================================

-- 1. Create the Brand New Users Table ("gov-users-v2")
CREATE TABLE IF NOT EXISTS "gov-users-v2" (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone TEXT NOT NULL UNIQUE,
    first_name TEXT,
    last_name TEXT,
    dob TEXT,
    password TEXT,
    full_name TEXT,
    role_preset TEXT DEFAULT 'CUSTOM',  -- 'POLITICAL_LEADERSHIP', 'CITIZEN_PUBLIC', 'COMMERCIAL_VENDOR', 'BUREAUCRACY_OFFICIALS', 'CUSTOM'
    
    -- 5D Progressive Personalization (Empty array or NULL = ANY / WILDCARD)
    preferred_departments INT[] DEFAULT '{}',           -- e.g. [1, 5, 27] (Dept codes from worker/src/domain/departments.ts)
    preferred_intents TEXT[] DEFAULT '{}',              -- e.g. ['FUND_SANCTION_AND_BUDGET', 'BANKING_AND_FINANCE']
    preferred_audiences TEXT[] DEFAULT '{}',            -- e.g. ['POLITICAL_LEADERSHIP']
    preferred_regions TEXT[] DEFAULT '{}',              -- e.g. ['MARATHWADA', 'VIDARBHA']
    preferred_divisions TEXT[] DEFAULT '{}',            -- e.g. ['Pune', 'Nashik']
    preferred_districts TEXT[] DEFAULT '{}',            -- e.g. ['Ahilyanagar', 'Pune', 'Chhatrapati Sambhajinagar']
    preferred_beneficiaries TEXT[] DEFAULT '{}',        -- e.g. ['FARMERS', 'GOVT_EMPLOYEES']
    
    -- Quality & Delivery Controls
    exclude_amendments BOOLEAN DEFAULT TRUE,            -- Skip Corrigendums (शुद्धीपत्रक) to prevent noise
    is_active BOOLEAN DEFAULT TRUE,                     -- Pause/Resume alerts
    
    -- Backward Compatibility & Auth metadata fallback
    department_name INT,
    interests TEXT,
    pro_sub SMALLINT DEFAULT NULL,                     -- 1 = Pro Tier Active, NULL/0 = Free Tier
    
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- If "gov-users-v2" already exists, run this single ALTER statement to add auth and pro columns:
ALTER TABLE "gov-users-v2"
    ADD COLUMN IF NOT EXISTS first_name TEXT,
    ADD COLUMN IF NOT EXISTS last_name TEXT,
    ADD COLUMN IF NOT EXISTS dob TEXT,
    ADD COLUMN IF NOT EXISTS password TEXT,
    ADD COLUMN IF NOT EXISTS pro_sub SMALLINT DEFAULT NULL;

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';

-- 2. Fast lookup index on phone number
CREATE UNIQUE INDEX IF NOT EXISTS idx_gov_users_v2_phone ON "gov-users-v2" (phone);

-- 3. Automatic timestamp updater trigger
CREATE OR REPLACE FUNCTION update_timestamp_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_update_gov_users_v2 ON "gov-users-v2";
CREATE TRIGGER trg_update_gov_users_v2
    BEFORE UPDATE ON "gov-users-v2"
    FOR EACH ROW
    EXECUTE FUNCTION update_timestamp_column();

-- 4. Enable Row Level Security (RLS) & Grant backend access
ALTER TABLE "gov-users-v2" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on gov-users-v2" ON "gov-users-v2";
CREATE POLICY "Service role full access on gov-users-v2"
    ON "gov-users-v2"
    FOR ALL
    USING (true)
    WITH CHECK (true);
