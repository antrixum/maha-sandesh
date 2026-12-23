-- 011: municipal corporation sources and the knowledge graph (docs/todo.md, M.03).
--
--   kg_nodes      organisations, departments, themes, projects, Acts and their sections...
--   kg_edges      how they connect ("belongs to", "works with"), and whether a source says so
--   kg_doc_links  which documents a node issued, is the subject of, or is cited by
--
-- Links between two documents (amends, supersedes...) stay in kb_relations. Only
-- knowledge/graph.py reads and writes these tables. The nodes themselves are loaded from
-- knowledge/seeds/*.json when the knowledge service starts, so they can change without a
-- migration. City departments are nodes, not kb_documents.departments: those integers are
-- State department codes.

CREATE TABLE kg_nodes (
  id           text PRIMARY KEY,                   -- stable: 'pmc', 'pmc/water', 'theme/river', 'act/mmc-1949/s-63'
  org          text,                               -- 'pmc'; NULL = shared by all (themes, Acts)
  kind         text NOT NULL CHECK (kind IN ('organisation', 'department', 'theme', 'item', 'act', 'section', 'scheme', 'project', 'place')),
  name         text NOT NULL,
  name_mr      text,
  aliases      text[] NOT NULL DEFAULT '{}',       -- other names, as sources write them
  duties       text,                               -- what a department does, for matching documents to it
  duties_basis text NOT NULL DEFAULT 'draft' CHECK (duties_basis IN ('draft', 'source', 'checked')),
  state_depts  integer[] NOT NULL DEFAULT '{}',    -- State department codes whose GRs usually concern it
  url          text,
  seeded       boolean NOT NULL DEFAULT false,     -- from knowledge/seeds: replaced at start-up
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kg_nodes_org_kind ON kg_nodes (org, kind);
CREATE TRIGGER kg_touch BEFORE UPDATE ON kg_nodes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE kg_edges (
  from_id text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  to_id   text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  type    text NOT NULL CHECK (type IN ('part_of', 'has_theme', 'works_with')),
  reason  text,
  basis   text NOT NULL DEFAULT 'stated' CHECK (basis IN ('stated', 'inferred')),
  seeded  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (from_id, to_id, type),
  CHECK (from_id <> to_id)
);
CREATE INDEX kg_edges_to ON kg_edges (to_id, type);

CREATE TABLE kg_doc_links (
  doc_id     uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  node_id    text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  relation   text NOT NULL CHECK (relation IN ('issued_by', 'about', 'cites', 'applies')),
  how        text NOT NULL CHECK (how IN ('source', 'rule', 'ai', 'person')),
  confidence numeric(4,3) NOT NULL DEFAULT 1 CHECK (confidence BETWEEN 0 AND 1),
  evidence   text,                                 -- the words that say so
  page_no    integer,
  review     text NOT NULL DEFAULT 'accepted' CHECK (review IN ('accepted', 'waiting', 'rejected')), -- only accepted links are used
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, node_id, relation)
);
CREATE INDEX kg_doc_links_node ON kg_doc_links (node_id, relation) WHERE review = 'accepted';
CREATE INDEX kg_doc_links_waiting ON kg_doc_links (created_at) WHERE review = 'waiting';

-- PMC's own site, one source per kind of document, so each can be switched on by itself.
-- All start switched off: nothing is fetched until someone turns a source on.
INSERT INTO kb_sources (id, name, pillar, base_url, schedule, enabled, licence, licence_status) VALUES
  ('pmc-law',        'PMC: Acts and rules',                    'legal',    'https://www.pmc.gov.in/en/b/important-acts',     'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed'),
  ('pmc-disclosure', 'PMC: department disclosures and charters', 'legal',  'https://www.pmc.gov.in/en/k/rti_act',            'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed'),
  ('pmc-circular',   'PMC: circulars',                         'legal',    'https://www.pmc.gov.in/en/l/circular',           'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed'),
  ('pmc-decision',   'PMC: committee agendas and decisions',   'legal',    'https://www.pmc.gov.in/en/k/committee_decisions', 'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed'),
  ('pmc-report',     'PMC: reports and project reports',       'evidence', 'https://www.pmc.gov.in/en/k/reports_and_dpr',    'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed'),
  ('pmc-project',    'PMC: projects',                          'evidence', 'https://www.pmc.gov.in/en/project',              'daily', false, 'Pune Municipal Corporation, used with its permission', 'allowed')
ON CONFLICT (id) DO NOTHING;

-- Step A loads five departments; an empty list means every department.
INSERT INTO app_settings (key, value) VALUES
  ('knowledge.pmc_departments', '["pmc/water", "pmc/building-development", "pmc/road", "pmc/solid-waste-management", "pmc/tree"]'),
  ('knowledge.pmc_since', '"2025-01-01"')
ON CONFLICT (key) DO NOTHING;
