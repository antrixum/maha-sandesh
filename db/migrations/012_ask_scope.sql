-- 012: Ask across sources (docs/todo.md, M.08-M.10b).
--
--   chat_conversations.scope   what a conversation searches: NULL = everything, 'pmc', or one
--                              department's node ('pmc/water', kg_nodes)
--   users.work_unit            where the person says they work, if they say: 'pmc/water' (a node) or
--                              'state/27' (a State department code). Only for ordering Ask's results
--   users.personal_answers     false = Ask ignores work_unit, role and districts
--   knowledge.auto_link        the knowledge service links documents to departments and Acts
--                              (one Flash-Lite call a document)

ALTER TABLE chat_conversations ADD COLUMN scope text CHECK (scope ~ '^[a-z0-9-]+(/[a-z0-9-]+)?$');

ALTER TABLE users ADD COLUMN work_unit text CHECK (work_unit ~ '^[a-z0-9-]+/[a-z0-9-]+$');
ALTER TABLE users ADD COLUMN personal_answers boolean NOT NULL DEFAULT true;

INSERT INTO app_settings (key, value) VALUES ('knowledge.auto_link', 'true') ON CONFLICT (key) DO NOTHING;
