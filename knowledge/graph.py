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
