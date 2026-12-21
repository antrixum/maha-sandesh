-- 008: answer feedback (C.16, docs/tasks.md) and test questions added from it.
--
--   chat_feedback      one per answer: Helpful, Wrong or Missing something, with a comment.
--                      Goes with the answer when the person deletes the conversation
--   kb_eval_questions  test questions added on the admin Chat page, usually from a "Wrong"
--                      answer; knowledge/evals/run.py --with-added scores them with questions.json

CREATE TABLE chat_feedback (
  message_id  uuid PRIMARY KEY REFERENCES chat_messages (id) ON DELETE CASCADE,
  phone       text REFERENCES users (phone) ON DELETE CASCADE ON UPDATE CASCADE,
  rating      text NOT NULL CHECK (rating IN ('helpful', 'wrong', 'missing')),
  comment     text CHECK (length(comment) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz                          -- an admin has looked at it
);
CREATE INDEX chat_feedback_rating ON chat_feedback (rating, updated_at DESC);

CREATE TABLE kb_eval_questions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question     text NOT NULL CHECK (length(question) BETWEEN 2 AND 1000),
  lang         text NOT NULL CHECK (lang IN ('en', 'mr')),
  gr           text CHECK (gr ~ '^\d{18}$'),       -- the GR that answers it; NULL = must get "no evidence"
  facts        text[] NOT NULL DEFAULT '{}',       -- strings a right answer contains
  note         text,
  from_message uuid,                               -- the chat answer it came from (no reference: it may be deleted)
  created_at   timestamptz NOT NULL DEFAULT now()
);
