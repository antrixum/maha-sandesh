"""The search index: one Qdrant point per passage, with its kb_chunks id.

Each point has two vectors: "meaning" (the Gemini embedding) and "words" (BM25 keyword
weights). Text is not stored here; Postgres (kb_chunks) is the source of truth for it.

Code uses the alias COLLECTION. The real collections are kb_chunks_v1, _v2..., so a
re-index can fill a new one and switch over without search going down (C.06).
"""
import re
import unicodedata
import warnings
import zlib
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from functools import lru_cache

from qdrant_client import QdrantClient, models as q

from config import EMBED_DIMS, QDRANT_API_KEY, QDRANT_URL

# Qdrant is reached over the private Docker network, so http with a key is intended.
warnings.filterwarnings("ignore", message="Api key is used with an insecure connection")

COLLECTION = "kb_chunks"
MEANING, WORDS = "meaning", "words"

FILTERS = {
    "doc_id": q.PayloadSchemaType.KEYWORD,
    "source_id": q.PayloadSchemaType.KEYWORD,
    "external_id": q.PayloadSchemaType.KEYWORD,  # the GR number
    "pillar": q.PayloadSchemaType.KEYWORD,
    "doc_type": q.PayloadSchemaType.KEYWORD,
    "status": q.PayloadSchemaType.KEYWORD,
    "lang": q.PayloadSchemaType.KEYWORD,
    "departments": q.PayloadSchemaType.INTEGER,
    "districts": q.PayloadSchemaType.KEYWORD,
    "published_at": q.PayloadSchemaType.DATETIME,
    "nodes": q.PayloadSchemaType.KEYWORD,  # knowledge graph: 'pmc', 'pmc/water' (graph.nodes_of)
}


@lru_cache(maxsize=1)
def client() -> QdrantClient:
    if not QDRANT_URL:
        raise RuntimeError("QDRANT_URL is not set")
    return QdrantClient(url=QDRANT_URL, api_key=QDRANT_API_KEY or None, timeout=20)


# ---- keywords ------------------------------------------------------------

# Python's \w leaves out Devanagari vowel signs, which would cut Marathi words into
# pieces, so that whole block is named (without the danda, U+0964-0965).
_WORD = re.compile(r"[\w\u0900-\u0963\u0966-\u097F]+")
_JOINERS = re.compile("[\u200b-\u200d\ufeff]")
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_K1, _B, _AVERAGE_WORDS = 1.2, 0.75, 200


def words(text: str) -> list[str]:
    text = _JOINERS.sub("", unicodedata.normalize("NFC", text)).translate(_DIGITS)
    return _WORD.findall(text.casefold())


def _word_id(word: str) -> int:
    return zlib.crc32(word.encode())


def passage_words(text: str) -> q.SparseVector:
    """BM25 term weights. Qdrant multiplies in how rare each word is (IDF)."""
    found = words(text)
    length = 1 - _B + _B * len(found) / _AVERAGE_WORDS
    weights: dict[int, float] = {}
    for word, n in Counter(found).items():
        key = _word_id(word)  # two words sharing an id is rare; their weights add up
        weights[key] = weights.get(key, 0) + n * (_K1 + 1) / (n + _K1 * length)
    return q.SparseVector(indices=list(weights), values=list(weights.values()))


def query_words(text: str) -> q.SparseVector:
    ids = sorted({_word_id(w) for w in words(text)})
    return q.SparseVector(indices=ids, values=[1.0] * len(ids))


# ---- collections ---------------------------------------------------------

def create_collection(name: str, dims: int) -> None:
    db = client()
    db.create_collection(
        name,
        vectors_config={MEANING: q.VectorParams(size=dims, distance=q.Distance.COSINE)},
        sparse_vectors_config={WORDS: q.SparseVectorParams(modifier=q.Modifier.IDF)},
    )
    for field_name, schema in FILTERS.items():
        db.create_payload_index(name, field_name, field_schema=schema)


def ensure_collection() -> None:
    """Creates the first collection and its alias; does nothing if they exist."""
    db = client()
    if any(a.alias_name == COLLECTION for a in db.get_aliases().aliases):
        have = db.get_collection(COLLECTION).payload_schema
        for field_name, schema in FILTERS.items():  # a filter added since the collection was made
            if field_name not in have:
                db.create_payload_index(COLLECTION, field_name, field_schema=schema)
        return
    first = f"{COLLECTION}_v1"
    if not db.collection_exists(first):
        create_collection(first, EMBED_DIMS)
    db.update_collection_aliases([q.CreateAliasOperation(create_alias=q.CreateAlias(collection_name=first, alias_name=COLLECTION))])


def live_collection(alias: str = COLLECTION) -> str | None:
    """The collection the alias points to; None before the first one exists."""
    return next((a.collection_name for a in client().get_aliases().aliases if a.alias_name == alias), None)


def new_collection(dims: int, alias: str = COLLECTION) -> str:
    """Creates kb_chunks_v<next> and returns its name; search keeps using the old one."""
    taken = [int(m[1]) for c in client().get_collections().collections if (m := re.fullmatch(rf"{alias}_v(\d+)", c.name))]
    name = f"{alias}_v{max(taken, default=0) + 1}"
    create_collection(name, dims)
    return name


def switch(collection: str, alias: str = COLLECTION) -> str | None:
    """Points the alias at the collection in one step; returns the one it pointed to before."""
    old = live_collection(alias)
    steps = [q.DeleteAliasOperation(delete_alias=q.DeleteAlias(alias_name=alias))] if old else []
    steps.append(q.CreateAliasOperation(create_alias=q.CreateAlias(collection_name=collection, alias_name=alias)))
    client().update_collection_aliases(steps)
    return old


def drop(collection: str) -> None:
    client().delete_collection(collection)


def point_ids(collection: str = COLLECTION) -> set[str]:
    found, offset = set(), None
    while True:
        points, offset = client().scroll(collection, limit=1000, offset=offset, with_payload=False, with_vectors=False)
        found.update(str(p.id) for p in points)
        if offset is None:
            return found


def remove(ids: list[str], collection: str = COLLECTION) -> None:
    if ids:
        client().delete(collection, wait=True, points_selector=q.PointIdsList(points=ids))


def passage_count() -> int:
    """Passages in the index; 0 before the first one is added."""
    db = client()
    if not any(a.alias_name == COLLECTION for a in db.get_aliases().aliases):
        return 0
    return db.count(COLLECTION, exact=True).count


# ---- passages ------------------------------------------------------------

def payload(doc: dict, lang: str | None = None) -> dict:
    """A passage's filter fields, from its kb_documents row (as a dict)."""
    published = doc.get("published_at")
    return {
        "doc_id": str(doc["doc_id"]), "source_id": doc["source_id"], "external_id": doc["external_id"],
        "pillar": doc["pillar"], "doc_type": doc["doc_type"], "status": doc["status"],
        "lang": lang or doc.get("lang"), "departments": list(doc.get("departments") or []),
        "districts": list(doc.get("districts") or []), "nodes": list(doc.get("nodes") or []),
        "published_at": published.isoformat() if isinstance(published, date) else published,
    }


@dataclass
class Passage:
    id: str  # kb_chunks.id
    text: str
    vector: list[float]
    payload: dict  # the FILTERS fields; published_at as YYYY-MM-DD


PUT_BATCH = 200  # Qdrant takes at most 32 MB in one request


def put(passages: list[Passage], collection: str = COLLECTION) -> None:
    """Adds the passages, replacing any with the same id."""
    for start in range(0, len(passages), PUT_BATCH):
        client().upsert(collection, wait=True, points=[
            q.PointStruct(id=p.id, payload=p.payload, vector={MEANING: p.vector, WORDS: passage_words(p.text)})
            for p in passages[start:start + PUT_BATCH]
        ])


def set_nodes(doc_id: str, nodes: list[str], collection: str = COLLECTION) -> None:
    """Changes what a document's points can be filtered by, without embedding them again."""
    client().set_payload(collection, {"nodes": nodes}, wait=True, points=q.FilterSelector(
        filter=q.Filter(must=[q.FieldCondition(key="doc_id", match=q.MatchValue(value=doc_id))])))


def remove_document(doc_id: str, collection: str = COLLECTION) -> None:
    client().delete(collection, wait=True, points_selector=q.FilterSelector(
        filter=q.Filter(must=[q.FieldCondition(key="doc_id", match=q.MatchValue(value=doc_id))])))


@dataclass
class Filters:
    departments: list[int] = field(default_factory=list)
    districts: list[str] = field(default_factory=list)  # also matches statewide documents
    source_ids: list[str] = field(default_factory=list)
    doc_types: list[str] = field(default_factory=list)
    external_ids: list[str] = field(default_factory=list)
    statuses: list[str] = field(default_factory=list)
    nodes: list[str] = field(default_factory=list)  # any of these organisations or departments
    published_from: date | None = None
    published_to: date | None = None

    def build(self) -> q.Filter | None:
        must: list = [
            q.FieldCondition(key=key, match=q.MatchAny(any=values))
            for key, values in (
                ("departments", self.departments), ("source_id", self.source_ids), ("doc_type", self.doc_types),
                ("external_id", self.external_ids), ("status", self.statuses), ("nodes", self.nodes),
            ) if values
        ]
        if self.districts:
            must.append(q.Filter(should=[
                q.FieldCondition(key="districts", match=q.MatchAny(any=self.districts)),
                q.IsEmptyCondition(is_empty=q.PayloadField(key="districts")),
            ]))
        if self.published_from or self.published_to:
            must.append(q.FieldCondition(key="published_at", range=q.DatetimeRange(gte=self.published_from, lte=self.published_to)))
        return q.Filter(must=must) if must else None


@dataclass
class Hit:
    id: str
    score: float
    payload: dict


def search(*, vector: list[float] | None = None, text: str = "", filters: Filters | None = None,
           limit: int = 20, collection: str = COLLECTION) -> list[Hit]:
    """By meaning (vector), by words (text), or both, merged by rank. Scores only compare within one search."""
    keywords = query_words(text)
    ways = [(value, using) for value, using in ((vector, MEANING), (keywords if keywords.indices else None, WORDS)) if value]
    if not ways:
        return []
    where = filters.build() if filters else None
    if len(ways) == 1:
        value, using = ways[0]
        result = client().query_points(collection, query=value, using=using, query_filter=where, limit=limit)
    else:
        result = client().query_points(
            collection, limit=limit, query=q.FusionQuery(fusion=q.Fusion.RRF),
            prefetch=[q.Prefetch(query=value, using=using, filter=where, limit=max(50, limit * 3)) for value, using in ways],
        )
    return [Hit(str(p.id), p.score, p.payload or {}) for p in result.points]
