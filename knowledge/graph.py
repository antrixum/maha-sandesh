"""The knowledge graph: departments, themes, Acts... and the documents linked to them.

Tables kg_nodes, kg_edges and kg_doc_links (migration 011). This is the only code that reads or
writes them, so that moving to a graph database later would change this file alone. The nodes and
their connections come from seeds/*.json, loaded when the service starts; links to documents are
added as documents are found. Only links with review = 'accepted' are ever used.
"""
import json
import logging
import re
import threading
from functools import lru_cache
from pathlib import Path

import db

log = logging.getLogger("knowledge.graph")
SEEDS = Path(__file__).resolve().parent / "seeds"


def load_seeds(folder: Path = SEEDS) -> dict[str, int]:
    """Brings the seeded nodes and edges up to date. Links to documents are kept; duties read from
    a source or checked by a person are never replaced by a seed's draft."""
    nodes, edges = [], []
    for path in sorted(folder.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        nodes += data["nodes"]
        edges += data["edges"]
    if not nodes:
        return {"nodes": 0, "edges": 0}
    with db.connection() as conn, conn.transaction(), conn.cursor() as cur:
        cur.executemany("""
            INSERT INTO kg_nodes (id, org, kind, name, name_mr, aliases, duties, state_depts, url, seeded)
            VALUES (%(id)s, %(org)s, %(kind)s, %(name)s, %(name_mr)s, %(aliases)s, %(duties)s, %(state_depts)s, %(url)s, true)
            ON CONFLICT (id) DO UPDATE SET org = excluded.org, kind = excluded.kind, name = excluded.name,
              name_mr = excluded.name_mr, aliases = excluded.aliases, state_depts = excluded.state_depts,
              url = excluded.url, seeded = true,
              duties = CASE WHEN kg_nodes.duties_basis = 'draft' THEN excluded.duties ELSE kg_nodes.duties END""",
            [{"org": None, "name_mr": None, "aliases": [], "duties": None, "state_depts": [], "url": None, **n} for n in nodes])
        cur.execute("DELETE FROM kg_edges WHERE seeded")
        cur.executemany("""
            INSERT INTO kg_edges (from_id, to_id, type, reason, basis, seeded) VALUES (%(from)s, %(to)s, %(type)s, %(reason)s, %(basis)s, true)
            ON CONFLICT (from_id, to_id, type) DO NOTHING""", [{"reason": None, **e} for e in edges])
        # A seeded node that left the seed goes too, unless a document is linked to it.
        cur.execute("""DELETE FROM kg_nodes n WHERE n.seeded AND NOT n.id = ANY(%s)
                       AND NOT EXISTS (SELECT 1 FROM kg_doc_links l WHERE l.node_id = n.id)""", ([n["id"] for n in nodes],))
    department_ids.cache_clear()
    return {"nodes": len(nodes), "edges": len(edges)}


_loaded = threading.Event()
_loading = threading.Lock()


def ensure_loaded() -> None:
    """Loads the seeds once per run of the service. Every check of a source needs them first:
    without its departments, a document would be taken for another department's."""
    with _loading:
        if not _loaded.is_set():
            log.info("Knowledge graph: %s", load_seeds())
            _loaded.set()


def _name_key(name: str) -> str:
    """A department's name without the words sources add or leave out."""
    name = re.sub(r"[^\w\u0900-\u097f]+", " ", name.casefold())
    return " ".join(w for w in name.split() if w not in ("department", "the", "and", "विभाग"))


@lru_cache(maxsize=8)
def department_ids(org: str) -> dict[str, str]:
    """Every name and alias of an organisation's departments -> node id."""
    with db.connection() as conn:
        rows = conn.execute("SELECT id, name, name_mr, aliases FROM kg_nodes WHERE org = %s AND kind = 'department'", (org,)).fetchall()
    return {_name_key(name): node for node, *names, aliases in rows for name in (*names, *aliases) if name}


def department(org: str, name: str | None) -> str | None:
    """The department a source names, e.g. 'Chief Engineer Project' -> 'pmc/ce-project'; None if not one we know."""
    return department_ids(org).get(_name_key(name)) if name else None


def link(conn, doc_id: str, node_id: str, relation: str, how: str, *, confidence: float = 1, evidence: str | None = None,
         page_no: int | None = None, review: str = "accepted") -> None:
    """Links a document to a node. A person's decision about a link is never overwritten."""
    conn.execute("""
        INSERT INTO kg_doc_links (doc_id, node_id, relation, how, confidence, evidence, page_no, review)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (doc_id, node_id, relation) DO UPDATE SET how = excluded.how, confidence = excluded.confidence,
          evidence = excluded.evidence, page_no = excluded.page_no, review = excluded.review
        WHERE kg_doc_links.how <> 'person' AND kg_doc_links.review <> 'rejected'""",
        (doc_id, node_id, relation, how, confidence, evidence, page_no, review))


def departments(org: str) -> dict[str, dict]:
    """An organisation's departments: id -> {id, name, name_mr, duties}, by name."""
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        rows = cur.execute("SELECT id, name, name_mr, duties FROM kg_nodes WHERE org = %s AND kind = 'department' ORDER BY name", (org,)).fetchall()
    return {r["id"]: r for r in rows}


def organisations() -> list[dict]:
    """Organisations with departments, for Ask's scope picker and the workplace question."""
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        orgs = cur.execute("SELECT id, name, name_mr FROM kg_nodes WHERE kind = 'organisation' ORDER BY name").fetchall()
        rows = cur.execute("SELECT id, org, name, name_mr FROM kg_nodes WHERE kind = 'department' ORDER BY name").fetchall()
    return [{**o, "departments": [{k: r[k] for k in ("id", "name", "name_mr")} for r in rows if r["org"] == o["id"]]} for o in orgs]


def is_scope(node: str) -> bool:
    with db.connection() as conn:
        return conn.execute("SELECT 1 FROM kg_nodes WHERE id = %s AND kind IN ('organisation', 'department')", (node,)).fetchone() is not None


def section_id(act: str, number: str) -> str:
    return f"act/{act}/s-{number.lower()}"


def ensure_section(conn, node: str, names: dict[str, str]) -> None:
    """Adds an Act's section as a node when a document first cites it. names: 'mmc-1949/451' -> its heading."""
    _, act, number = node.split("/")
    name = names.get(f"{act}/{number[2:].upper()}", f"Section {number[2:].upper()}")
    conn.execute("INSERT INTO kg_nodes (id, kind, name) VALUES (%s, 'section', %s) ON CONFLICT (id) DO NOTHING", (node, name[:300]))
    conn.execute("INSERT INTO kg_edges (from_id, to_id, type) VALUES (%s, %s, 'part_of') ON CONFLICT DO NOTHING", (node, f"act/{act}"))


def nodes_of(doc_id: str) -> list[str]:
    """What a search limited to an organisation or a department may find this document under: the
    departments it was issued by, is about or applies to, and their organisations."""
    with db.connection() as conn:
        rows = conn.execute("""SELECT l.node_id, n.org FROM kg_doc_links l JOIN kg_nodes n ON n.id = l.node_id
                               WHERE l.doc_id = %s AND l.review = 'accepted' AND l.relation IN ('issued_by', 'about', 'applies')""", (doc_id,)).fetchall()
        own = conn.execute("SELECT split_part(source_id, '-', 1) FROM kb_documents WHERE id = %s AND source_id LIKE 'pmc-%%'", (doc_id,)).fetchone()
    return sorted({x for node, org in rows for x in ((node if org else None), org) if x} | set(own or ()))


def review(doc_id: str, node: str, relation: str, decision: str) -> bool:
    with db.connection() as conn:
        return bool(conn.execute("UPDATE kg_doc_links SET review = %s, how = 'person' WHERE doc_id = %s AND node_id = %s AND relation = %s",
                                 (decision, doc_id, node, relation)).rowcount)


def links_to_review(status: str = "waiting", limit: int = 50, sample: bool = False) -> dict:
    """Links for a person to check: the waiting ones, or a random sample of those in use."""
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        counts = cur.execute("SELECT review, how, count(*)::int AS n FROM kg_doc_links GROUP BY 1, 2 ORDER BY 1, 2").fetchall()
        rows = cur.execute(f"""
            SELECT l.doc_id::text AS doc_id, d.external_id, d.doc_type, d.title, d.title_en, l.node_id, n.name AS node, l.relation, l.how,
                   l.confidence::float AS confidence, l.evidence, l.page_no, l.review
            FROM kg_doc_links l JOIN kb_documents d ON d.id = l.doc_id JOIN kg_nodes n ON n.id = l.node_id
            WHERE l.review = %s AND d.removed_at IS NULL {"AND l.how IN ('ai', 'rule')" if sample else ""}
            ORDER BY {"random()" if sample else "l.created_at"} LIMIT %s""", (status, limit)).fetchall()
    return {"counts": counts, "links": rows}


def department_node(node: str) -> dict | None:
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        return cur.execute("SELECT id, name, name_mr, state_depts FROM kg_nodes WHERE id = %s AND kind = 'department'", (node,)).fetchone()


def nodes_of_all(doc_ids: list[str]) -> dict[str, set[str]]:
    """Document -> the departments it was issued by, is about or applies to."""
    out: dict[str, set[str]] = {}
    with db.connection() as conn:
        for doc, node in conn.execute("SELECT doc_id::text, node_id FROM kg_doc_links WHERE doc_id = ANY(%s::uuid[]) AND review = 'accepted' AND relation <> 'cites'", (doc_ids,)):
            out.setdefault(doc, set()).add(node)
    return out


def linked_passages(doc_ids: list[str], sections: list[tuple[str, str]], limit: int = 6, scope: str | None = None) -> list[str]:
    """Passages one step away from what search found: the sections of Acts those documents cite, and
    where other documents cite the sections found. sections: (Act's external_id, 'Section 451: ...')."""
    nodes = [section_id(act, m[1]) for act, name in sections if (m := re.match(r"^\w+ ([0-9.]+[A-Z]*)", name or ""))]
    with db.connection() as conn:
        rows = conn.execute("""
            (SELECT DISTINCT ON (l.node_id) k.id::text, l.confidence FROM kg_doc_links l
               JOIN kb_documents a ON a.source_id = 'pmc-law' AND a.external_id = split_part(l.node_id, '/', 2)
               JOIN kb_chunks k ON k.doc_id = a.id
                AND lower(k.section) ~ ('^(section|regulation) ' || replace(substr(split_part(l.node_id, '/', 3), 3), '.', '\\.') || ':')
             WHERE l.doc_id = ANY(%s::uuid[]) AND l.relation = 'cites' AND l.review = 'accepted' AND l.node_id LIKE 'act/%%/s-%%'
             ORDER BY l.node_id, k.chunk_no LIMIT %s)
            UNION ALL
            (SELECT DISTINCT ON (l.doc_id) k.id::text, l.confidence FROM kg_doc_links l
               JOIN kb_documents d ON d.id = l.doc_id AND d.removed_at IS NULL
               JOIN kb_chunks k ON k.doc_id = l.doc_id AND l.page_no BETWEEN k.page_from AND k.page_to
             WHERE l.node_id = ANY(%s) AND l.relation = 'cites' AND l.review = 'accepted'
               AND (%s::text IS NULL OR EXISTS (SELECT 1 FROM kg_doc_links s JOIN kg_nodes n ON n.id = s.node_id
                    WHERE s.doc_id = l.doc_id AND s.review = 'accepted' AND s.relation <> 'cites' AND %s IN (n.id, n.org)))
             ORDER BY l.doc_id, k.chunk_no LIMIT %s)""", (doc_ids, limit, nodes, scope, scope, limit)).fetchall()
    return [r[0] for r in rows][:limit]


def related(doc_ids: list[str]) -> list[dict]:
    """For an answer: the departments its documents concern, then the ones those work with and why."""
    if not doc_ids:
        return []
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        own = cur.execute("""
            SELECT n.id, n.name, n.name_mr, count(DISTINCT l.doc_id)::int AS documents FROM kg_doc_links l JOIN kg_nodes n ON n.id = l.node_id
            WHERE l.doc_id = ANY(%s::uuid[]) AND l.review = 'accepted' AND l.relation <> 'cites' AND n.kind = 'department'
            GROUP BY n.id ORDER BY 4 DESC, n.name LIMIT 4""", (doc_ids,)).fetchall()
        ids = [d["id"] for d in own]
        # "Works with" is often said of a department's scheme or project (pmc/bhavan/bh-model): its department counts.
        near = cur.execute("""
            WITH pairs AS (
              SELECT split_part(from_id, '/', 1) || '/' || split_part(from_id, '/', 2) AS a, split_part(to_id, '/', 1) || '/' || split_part(to_id, '/', 2) AS b, reason
              FROM kg_edges WHERE type = 'works_with'),
            both_ways AS (SELECT a, b, reason FROM pairs UNION ALL SELECT b, a, reason FROM pairs)
            SELECT DISTINCT ON (n.id) n.id, n.name, n.name_mr, p.reason, f.name AS works_with
            FROM both_ways p JOIN kg_nodes n ON n.id = p.b AND n.kind = 'department' JOIN kg_nodes f ON f.id = p.a
            WHERE p.a = ANY(%(ids)s) AND NOT p.b = ANY(%(ids)s) ORDER BY n.id, p.reason LIMIT 4""", {"ids": ids}).fetchall() if ids else []
    return [{**d, "related": False} for d in own] + [{**d, "related": True} for d in near]
