"""Re-embeds every passage into a new collection, then switches search over to it (C.06).

  python reindex.py              on the server: docker exec mahasandesh2-knowledge python reindex.py
  python reindex.py --keep-old   keep the old collection too (drop it later in Qdrant)

Run it after changing the embedding (model, vector size, or the text in embedding.py).
Search keeps using the old collection until the switch, which is a single step. Passages
added or removed while it runs are caught up under the index lock (db.index_lock), which
the indexing pipeline also takes while it writes, so none is missed.
"""
import sys
import time

import db
import embedding
import graph
import index

BATCH = 64

ROWS = """
SELECT c.id::text AS id, c.text, c.section, c.lang AS chunk_lang, d.id::text AS doc_id, d.title, d.source_id,
       d.external_id, d.pillar, d.doc_type, d.status, d.lang, d.departments, d.districts, d.published_at
FROM kb_chunks c JOIN kb_documents d ON d.id = c.doc_id
WHERE c.id = ANY(%s::uuid[])"""


def chunk_ids() -> list[str]:
    with db.connection() as conn:
        return [row[0] for row in conn.execute("SELECT id::text FROM kb_chunks ORDER BY id")]


def chunk_rows(ids: list[str]) -> list[dict]:
    with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
        return cur.execute(ROWS, (ids,)).fetchall()


def mark_embedded() -> None:
    with db.connection() as conn:
        conn.execute("UPDATE kb_chunks SET embed_model = %s, embed_dims = %s, embedded_at = now()",
                     (embedding.MODEL, embedding.DIMS))


def fill(collection: str, ids: list[str], say=print, seen: dict[str, list[str]] | None = None) -> None:
    """`seen` collects each document's departments (nodes) as they were written."""
    started = time.monotonic()
    for start in range(0, len(ids), BATCH):
        rows = chunk_rows(ids[start:start + BATCH])
        nodes = {doc_id: graph.nodes_of(doc_id) for doc_id in {r["doc_id"] for r in rows}}
        if seen is not None:
            seen.update(nodes)
        vectors = embedding.passages([embedding.passage_text(r["title"], r["section"], r["text"]) for r in rows], ref="reindex")
        index.put([index.Passage(r["id"], r["text"], v, index.payload({**r, "nodes": nodes[r["doc_id"]]}, r["chunk_lang"])) for r, v in zip(rows, vectors)], collection)
        done = min(start + BATCH, len(ids))
        say(f"  {done}/{len(ids)} passages, {time.monotonic() - started:.0f} s")


def reindex(alias: str = index.COLLECTION, keep_old: bool = False, say=print) -> str:
    """Returns the new collection, which the alias now points to."""
    target = index.new_collection(embedding.DIMS, alias)
    say(f"Filling {target} ({embedding.MODEL}, {embedding.DIMS} dims); search still uses {index.live_collection(alias)}")
    try:
        ids = chunk_ids()
        seen: dict[str, list[str]] = {}
        fill(target, ids, say, seen)
        with db.index_lock():
            now = set(chunk_ids())
            added, gone = sorted(now - set(ids)), sorted(index.point_ids(target) - now)
            say(f"Catching up: {len(added)} added and {len(gone)} removed meanwhile")
            fill(target, added, say)
            index.remove(gone, target)
            for doc_id, nodes in seen.items():  # links found or accepted while it was filled
                if (now_nodes := graph.nodes_of(doc_id)) != nodes:
                    index.set_nodes(doc_id, now_nodes, target)
            old = index.switch(target, alias)
    except BaseException:
        index.drop(target)  # the live collection was never touched
        raise
    say(f"Search now uses {target}")
    mark_embedded()
    if old and not keep_old:
        index.drop(old)
        say(f"Dropped {old}")
    return target


if __name__ == "__main__":
    args = sys.argv[1:]
    if args not in ([], ["--keep-old"]):
        print(__doc__)
        sys.exit(2)
    reindex(keep_old=bool(args))
