-- Settings that operators change from the admin console (feature flags), read by the services.
CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The knowledge service queues GRs from grs for indexing as they arrive (task C.08).
INSERT INTO app_settings (key, value) VALUES ('knowledge.auto_queue', 'true');
