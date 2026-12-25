-- 015: safer indexing (knowledge/pipeline.py).
--
--   kb_page_reads   each page's text as soon as it is read, so a run that fails, is paused or is cut
--                   short does not pay for reading the page again. Rows go when the document is
--                   indexed. Not used for documents that may list employees' pay (paylists.py)
CREATE TABLE kb_page_reads (
  checksum   text NOT NULL,                        -- sha256 of the file
  reader     text NOT NULL,                        -- model and prompt version
  page_no    integer NOT NULL CHECK (page_no >= 1),
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (checksum, reader, page_no)
);

-- What reading, embedding and linking documents may cost per day (IST), in USD. New work waits
-- for the next day once it is reached.
INSERT INTO app_settings (key, value) VALUES ('knowledge.daily_index_usd', '10') ON CONFLICT (key) DO NOTHING;
