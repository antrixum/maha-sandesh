-- 001: subscribers and GRs, in v2's own Postgres (no Supabase).
--
-- The API applies every file in db/migrations in name order when it starts, once
-- each, and records it in schema_migrations (api/migrate.js). A file never
-- changes after it has been deployed: add the next number instead.
--
--   users  one row per subscriber, keyed by phone (91XXXXXXXXXX); the API writes
--          it, the worker reads it to match GRs
--   grs    one row per GR seen on gr.maharashtra.gov.in; the worker writes it

CREATE TABLE users (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone                   text NOT NULL UNIQUE,           -- 91 + 10 digits
  first_name              text,
  last_name               text,
  full_name               text,
  role_preset             text NOT NULL DEFAULT 'CITIZEN_PUBLIC',
  -- Preferences: an empty array means "any". Codes as in web/src/data/reference.ts.
  preferred_departments   integer[] NOT NULL DEFAULT '{}',
  preferred_intents       text[] NOT NULL DEFAULT '{}',
  preferred_audiences     text[] NOT NULL DEFAULT '{}',
  preferred_regions       text[] NOT NULL DEFAULT '{}',
  preferred_divisions     text[] NOT NULL DEFAULT '{}',
  preferred_districts     text[] NOT NULL DEFAULT '{}',
  preferred_beneficiaries text[] NOT NULL DEFAULT '{}',
  department_intents      jsonb NOT NULL DEFAULT '{}',    -- {"<dept code>": [intents]} where narrowed
  exclude_amendments      boolean NOT NULL DEFAULT true,
  is_active               boolean NOT NULL DEFAULT true,
  pro_sub                 smallint,                       -- 1 = Pro; set by admins only
  messaging_consent       boolean NOT NULL DEFAULT false,
  messaging_consent_at    timestamptz,
  interests               text,                           -- JSON: selected_presets and other portal extras
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_created_at ON users (created_at DESC);

CREATE TABLE grs (
  ref_id          text PRIMARY KEY,                       -- 18 digits, starting with the publication time
  title           text,
  title_mr        text,
  gr_date         text,                                   -- DD-MM-YYYY as the portal shows it
  gr_date_iso     date,
  pdf_link        text,
  department_name integer,                                -- department code
  department_raw  text,
  file_size_kb    integer,
  first_seen_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grs_department ON grs (department_name, ref_id DESC);

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
