-- Feature flag: GR alerts on WhatsApp, switched on the admin Subscribers page. The worker reads
-- it before each check for new GRs. Off: new GRs are still saved, sign-in codes still go out,
-- and GRs saved while it is off are never alerted later. GR_ALERTS_ENABLED=false in the
-- worker's env file still turns alerts off whatever this says.
INSERT INTO app_settings (key, value) VALUES ('alerts.gr_whatsapp', 'true') ON CONFLICT (key) DO NOTHING;
