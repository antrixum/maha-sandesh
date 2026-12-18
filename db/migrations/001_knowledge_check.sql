-- Checks 001_knowledge.sql: saves a linked test row in every table, then removes them.
-- Run in the Supabase SQL Editor. Expect 12 rows, all with ok = true. An error means
-- something is missing; nothing from the test is kept either way.

DO $check$
DECLARE
  s text;
  a uuid;
  b uuid;
BEGIN
  SET LOCAL ROLE service_role; -- the role the backend uses
  FOREACH s IN ARRAY ARRAY['', '-staging'] LOOP
    EXECUTE format('INSERT INTO public.%I (id, name, pillar) VALUES (''_check'', ''Check'', ''legal'')', 'kb_sources' || s);
    EXECUTE format('INSERT INTO public.%I (source_id, external_id, pillar, doc_type, title) VALUES (''_check'', ''1'', ''legal'', ''gr'', ''शासन निर्णय'') RETURNING id', 'kb_documents' || s) INTO a;
    EXECUTE format('INSERT INTO public.%I (source_id, external_id, pillar, doc_type, title) VALUES (''_check'', ''2'', ''legal'', ''gr'', ''Newer'') RETURNING id', 'kb_documents' || s) INTO b;
    EXECUTE format('INSERT INTO public.%I (doc_id, page_no, text, method) VALUES ($1, 1, ''मजकूर'', ''text'')', 'kb_pages' || s) USING a;
    EXECUTE format('INSERT INTO public.%I (doc_id, chunk_no, page_from, page_to, text) VALUES ($1, 0, 1, 1, ''मजकूर'')', 'kb_chunks' || s) USING a;
    EXECUTE format('INSERT INTO public.%I (from_doc, type, to_ref, to_doc) VALUES ($1, ''supersedes'', ''1'', $2)', 'kb_relations' || s) USING b, a;
    EXECUTE format('INSERT INTO public.%I (service, purpose, model) VALUES (''_check'', ''check'', ''none'')', 'ai_usage' || s);

    -- Deleting the documents also deletes their pages, passages and links.
    EXECUTE format('DELETE FROM public.%I WHERE source_id = ''_check''', 'kb_documents' || s);
    EXECUTE format('DELETE FROM public.%I WHERE id = ''_check''', 'kb_sources' || s);
    EXECUTE format('DELETE FROM public.%I WHERE service = ''_check''', 'ai_usage' || s);
  END LOOP;
END;
$check$;

SELECT c.relname AS table_name,
       c.relrowsecurity
         AND NOT has_table_privilege('anon', c.oid, 'SELECT')
         AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
         AND has_table_privilege('service_role', c.oid, 'INSERT') AS ok
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
  AND (c.relname LIKE 'kb\_%' OR c.relname LIKE 'ai\_usage%')
ORDER BY 1;
