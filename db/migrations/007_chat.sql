-- 007: the chat's conversations and its audit log (C.13, docs/tasks.md).
--
--   chat_conversations  one per conversation, owned by a signed-in user
--   chat_messages       the questions and answers; an answer keeps its claims and a copy of
--                       every passage it cites (text, GR, pages), so it reads the same after a re-index
--   chat_audit          one row per question asked: what was searched, which passages were cited,
--                       the models, time and cost. Kept when the person deletes the conversation,
--                       without their words (searched and asked are cleared), so limits and spend still add up

CREATE TABLE chat_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone      text NOT NULL REFERENCES users (phone) ON DELETE CASCADE ON UPDATE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_conversations_phone ON chat_conversations (phone, updated_at DESC);

CREATE TABLE chat_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES chat_conversations (id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  text            text NOT NULL,                   -- the question, or the answer as plain text with [n] markers
  answer          jsonb,                           -- assistant: {status, lang, claims, sources, note}
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_conversation ON chat_messages (conversation_id, created_at);

CREATE TABLE chat_audit (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at     timestamptz NOT NULL DEFAULT now(),
  phone          text REFERENCES users (phone) ON DELETE SET NULL ON UPDATE CASCADE,
  conversation_id uuid REFERENCES chat_conversations (id) ON DELETE SET NULL,
  question_id    uuid REFERENCES chat_messages (id) ON DELETE SET NULL,
  answer_id      uuid REFERENCES chat_messages (id) ON DELETE SET NULL,
  status         text NOT NULL CHECK (status IN ('answered', 'partial', 'no_evidence', 'error')),
  asked          text,                             -- the question as searched (a follow-up rewritten to stand alone)
  searched       jsonb,                            -- what search understood: language, GR numbers, departments, dates
  found_grs      text[] NOT NULL DEFAULT '{}',     -- the GRs search found, best first
  passage_ids    uuid[] NOT NULL DEFAULT '{}',     -- kb_chunks the answer cites
  cited_grs      text[] NOT NULL DEFAULT '{}',
  rewritten      boolean NOT NULL DEFAULT false,   -- the first answer failed a check and was written again
  dropped        integer NOT NULL DEFAULT 0,       -- claims left out as unsupported
  models         jsonb NOT NULL DEFAULT '{}',      -- model -> calls
  prompts        text[] NOT NULL DEFAULT '{}',     -- prompt versions used
  input_tokens   integer,
  output_tokens  integer,
  cost_usd       numeric(12,6),
  latency_ms     integer,
  error          text
);
CREATE INDEX chat_audit_created ON chat_audit (created_at DESC);
CREATE INDEX chat_audit_phone ON chat_audit (phone, created_at DESC);
CREATE INDEX chat_audit_answer ON chat_audit (answer_id);

-- Chat settings, changed on the admin Chat page (C.15).
INSERT INTO app_settings (key, value) VALUES
  ('chat.enabled', 'true'),
  ('chat.daily_questions', '20'),     -- per person, per day (IST)
  ('chat.daily_spend_usd', '5')       -- all chat answers together, per day (IST)
ON CONFLICT (key) DO NOTHING;
