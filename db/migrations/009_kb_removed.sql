-- 009: removing a document from the chat (C.17, admin Knowledge page). A removed document
-- keeps its row (so auto-queue does not add a GR back) and its original file, but its pages,
-- passages and search-index points are deleted, so it can no longer be found or cited.
-- "Re-index" brings it back.
ALTER TABLE kb_documents ADD COLUMN removed_at timestamptz;
CREATE INDEX kb_documents_source_status ON kb_documents (source_id, index_status) WHERE removed_at IS NULL;

UPDATE kb_sources SET name = 'Uploaded in the admin console', enabled = true WHERE id = 'admin-upload';
INSERT INTO kb_sources (id, name, pillar, enabled) VALUES ('admin-upload', 'Uploaded in the admin console', 'legal', true)
ON CONFLICT (id) DO NOTHING;
