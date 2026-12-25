-- Who was alerted about which GR (review item 6). A new GR and its place in pending_alerts are
-- saved in one transaction by the scraper; the worker then writes one row here per person who
-- matches, before sending, and records what happened. A restart carries on where it stopped and
-- nobody is alerted twice.
--
--   waiting  to be sent (also after an error that certainly sent nothing)
--   sending  handed to WhatsApp just now; still there after a restart, it becomes 'unknown'
--   sent     accepted; a failure WhatsApp reports later turns it into 'failed'
--   failed   refused for good
--   unknown  no clear answer (a timeout, a restart); never sent again, because it may have arrived
--
-- Deleting a profile deletes its rows.
CREATE TABLE alert_deliveries (
  ref_id      text NOT NULL REFERENCES grs (ref_id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'unknown')),
  message_sid text,                                       -- Twilio's id of the message
  error       text,
  checked_at  timestamptz,                                -- when WhatsApp's final status was read
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ref_id, user_id)
);
CREATE INDEX alert_deliveries_user ON alert_deliveries (user_id);
CREATE INDEX alert_deliveries_unchecked ON alert_deliveries (updated_at) WHERE status = 'sent' AND checked_at IS NULL;

CREATE TRIGGER alert_deliveries_touch BEFORE UPDATE ON alert_deliveries
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- The labels stay with the GR (before, only alerts that waited kept them). NULL: not labelled;
-- a GR in pending_alerts without labels is tried again on every scrape.
ALTER TABLE grs ADD COLUMN classification jsonb;
UPDATE grs g SET classification = p.classification FROM pending_alerts p WHERE p.ref_id = g.ref_id;
