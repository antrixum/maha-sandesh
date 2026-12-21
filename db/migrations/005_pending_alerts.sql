-- GR alerts waiting for the WhatsApp sender (task 1.07). A new GR is saved at once, even
-- while the sender is down; its alert then waits here, with the classification the
-- matching needs (grs does not keep it), and the first scrape after the sender is back
-- sends it. Alerts older than 3 days are dropped as stale. Nothing waits here while
-- GR_ALERTS_ENABLED=false: GRs saved then are never alerted.
CREATE TABLE pending_alerts (
  ref_id         text PRIMARY KEY REFERENCES grs (ref_id) ON DELETE CASCADE,
  classification jsonb,
  queued_at      timestamptz NOT NULL DEFAULT now()
);
