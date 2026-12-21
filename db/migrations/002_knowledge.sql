-- 002: knowledge base for the cited chat (task C.01, docs/tasks.md), in v2's own Postgres.
-- Applied by the API at start-up like every file here (api/migrate.js).
--
--   kb_sources    where documents come from, and whether we may use them
--   kb_documents  one row per document (a GR, an Act, an uploaded circular)
--   kb_pages      the text of each page, so splitting again never repeats paid OCR
--   kb_chunks     the passages that are searched and cited; id = the Qdrant point id
--   kb_relations  which document amends, supersedes, withdraws or cites which
--   ai_usage      one row per AI call, with tokens and cost

CREATE TABLE kb_sources (
  id             text PRIMARY KEY,                 -- e.g. 'maharashtra-gr'
  name           text NOT NULL,
  pillar         text NOT NULL CHECK (pillar IN ('legal', 'evidence', 'practice', 'research', 'news')),
  base_url       text,
  schedule       text,                             -- cron; NULL = not scheduled
  enabled        boolean NOT NULL DEFAULT false,
  licence        text,                             -- the terms, in words or a link
  licence_status text NOT NULL DEFAULT 'unchecked' CHECK (licence_status IN ('unchecked', 'allowed', 'refused')),
  last_run_at    timestamptz,
  last_run       jsonb,                            -- counts and error of the last run
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kb_documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id       text NOT NULL REFERENCES kb_sources (id),
  external_id     text NOT NULL,                   -- the source's own number; the 18-digit number for a GR
  pillar          text NOT NULL CHECK (pillar IN ('legal', 'evidence', 'practice', 'research', 'news')),
  doc_type        text NOT NULL,                   -- gr, circular, act, rule, notification, judgment, report...
  title           text NOT NULL,
  title_en        text,
  lang            text,                            -- main language: mr, en, hi
  issuer          text,
  jurisdiction    text,                            -- e.g. Maharashtra, India
  authority_level smallint CHECK (authority_level BETWEEN 1 AND 5), -- 1 = binding law ... 5 = news report
  departments     integer[] NOT NULL DEFAULT '{}', -- codes as in worker/src/domain/departments.ts
  districts       text[] NOT NULL DEFAULT '{}',    -- empty = statewide or not known
  published_at    date,
  effective_at    date,
  -- 'unknown' until the links between documents are worked out (C.19): never assume 'current'
  status          text NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'current', 'amended', 'superseded', 'withdrawn')),
  url             text,
  storage_path    text,                            -- our copy of the original file
  checksum        text,                            -- sha256 of that file; unchanged = skip
  page_count      integer CHECK (page_count >= 0),
  licence         text,                            -- only if it differs from the source's
  index_status    text NOT NULL DEFAULT 'waiting' CHECK (index_status IN ('waiting', 'processing', 'indexed', 'failed')),
  index_error     text,
  index_attempts  integer NOT NULL DEFAULT 0,
  indexed_at      timestamptz,
  retrieved_at    timestamptz,
  processing_meta jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, external_id)
);
CREATE INDEX kb_documents_index_status ON kb_documents (index_status, created_at);
CREATE INDEX kb_documents_external_id ON kb_documents (external_id);
CREATE INDEX kb_documents_published_at ON kb_documents (published_at DESC);
CREATE INDEX kb_documents_departments ON kb_documents USING gin (departments);

CREATE TABLE kb_pages (
  doc_id  uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  page_no integer NOT NULL CHECK (page_no >= 1),
  text    text NOT NULL,                           -- '' for a blank page
  method  text NOT NULL CHECK (method IN ('text', 'ocr')),
  PRIMARY KEY (doc_id, page_no)
);

CREATE TABLE kb_chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(), -- also the Qdrant point id
  doc_id      uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  chunk_no    integer NOT NULL CHECK (chunk_no >= 0),     -- order within the document
  page_from   integer NOT NULL CHECK (page_from >= 1),
  page_to     integer NOT NULL,
  section     text,                                -- heading or clause number
  para        text,
  lang        text,
  text        text NOT NULL CHECK (text <> ''),    -- what a citation shows
  token_count integer,
  embed_model text,                                -- NULL = not embedded yet
  embed_dims  integer,
  embedded_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_id, chunk_no),
  CHECK (page_to >= page_from)
);

CREATE TABLE kb_relations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_doc     uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  type         text NOT NULL CHECK (type IN ('amends', 'supersedes', 'withdraws', 'refers_to', 'cites')),
  to_ref       text NOT NULL,                      -- the other document as from_doc names it
  to_doc       uuid REFERENCES kb_documents (id) ON DELETE SET NULL, -- NULL = we do not have it
  confidence   numeric(4,3) CHECK (confidence BETWEEN 0 AND 1),
  evidence     text,                               -- the sentence that says so
  page_no      integer,
  review       text NOT NULL DEFAULT 'waiting' CHECK (review IN ('waiting', 'confirmed', 'rejected')),
  reviewed_by  text,
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (from_doc, type, to_ref),
  CHECK (to_doc IS DISTINCT FROM from_doc)
);
CREATE INDEX kb_relations_to_doc ON kb_relations (to_doc);
CREATE INDEX kb_relations_to_ref ON kb_relations (to_ref);

CREATE TABLE ai_usage (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at     timestamptz NOT NULL DEFAULT now(),
  service        text NOT NULL,                    -- knowledge, worker, translator
  purpose        text NOT NULL,                    -- ocr, embed, rerank, answer, classify, translate...
  model          text NOT NULL,
  prompt_version text,
  input_tokens   integer,
  output_tokens  integer,
  cost_usd       numeric(12,6),                    -- NULL = price not known
  latency_ms     integer,
  ok             boolean NOT NULL DEFAULT true,
  error          text,
  ref            text                              -- what it was for, e.g. a document id; never a phone number
);
CREATE INDEX ai_usage_created_at ON ai_usage (created_at DESC);

CREATE TRIGGER kb_touch BEFORE UPDATE ON kb_sources
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER kb_touch BEFORE UPDATE ON kb_documents
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

INSERT INTO kb_sources (id, name, pillar, base_url, enabled) VALUES
  ('maharashtra-gr', 'Maharashtra Government Resolutions', 'legal', 'https://gr.maharashtra.gov.in', true),
  ('admin-upload', 'Uploaded in the admin console', 'legal', NULL, true);
