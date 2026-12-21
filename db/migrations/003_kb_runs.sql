-- Indexing runs (C.07): one row each time the pipeline works on a document, with the
-- outcome of each stage, so the admin Indexing page can show where something went wrong.
-- stages is a list, in order, of
--   {"name": "download", "status": "pending|running|passed|failed|skipped|canceled",
--    "started_at": ..., "finished_at": ..., "summary": "short text", "facts": {...}, "error": "..."}

CREATE TABLE kb_runs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_id      uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  trigger     text NOT NULL CHECK (trigger IN ('new', 'retry', 'manual')),
  status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'passed', 'failed', 'skipped', 'canceled')),
  stages      jsonb NOT NULL DEFAULT '[]',
  error       text,                                -- the failed stage's error, for lists
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX kb_runs_started ON kb_runs (started_at DESC);
CREATE INDEX kb_runs_status ON kb_runs (status, started_at DESC);
CREATE INDEX kb_runs_doc ON kb_runs (doc_id, started_at DESC);

-- The cost of a run is the AI calls logged for its document while it ran.
CREATE INDEX ai_usage_ref ON ai_usage (ref, created_at);
