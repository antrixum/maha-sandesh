"""Search index. Uses Qdrant's in-memory mode, or a real server if TEST_QDRANT_URL is set."""
import os
import unittest
import uuid
from datetime import date
from unittest.mock import patch

import setup_env  # noqa: F401
from qdrant_client import QdrantClient  # noqa: E402

import index  # noqa: E402

URL = os.getenv("TEST_QDRANT_URL")


def pid(n: int) -> str:
    return str(uuid.UUID(int=n))


def passage(n: int, text: str, vector: list[float], **payload) -> index.Passage:
    base = {"doc_id": f"d{n}", "external_id": f"gr{n}", "source_id": "maharashtra-gr", "status": "unknown",
            "departments": [], "districts": [], "published_at": "2026-12-01"}
    return index.Passage(pid(n), text, vector, {**base, **payload})


class Words(unittest.TestCase):
    def test_marathi_words_stay_whole(self):
        self.assertEqual(index.words("शासन निर्णय, दिनांक १८/१२/२०२६।"), ["शासन", "निर्णय", "दिनांक", "18", "12", "2026"])

    def test_same_word_typed_differently(self):
        self.assertEqual(index.words("GR"), index.words("gr"))
        self.assertEqual(index.words("क्\u200dष"), index.words("क्ष"))

    def test_punctuation_only_has_no_words(self):
        self.assertEqual(index.query_words("?! ।").indices, [])


class Search(unittest.TestCase):
    def setUp(self):
        db = QdrantClient(url=URL) if URL else QdrantClient(":memory:")
        for target, value in (("index.client", lambda: db), ("index.EMBED_DIMS", 3)):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.assertEqual(index.passage_count(), 0)
        index.ensure_collection()
        index.ensure_collection()  # safe to repeat
        if URL:
            self.addCleanup(db.delete_collection, f"{index.COLLECTION}_v1")
        index.put([
            passage(1, "मॅट्रिकोत्तर शिष्यवृत्ती योजना उत्पन्न मर्यादा", [1, 0, 0], departments=[21], districts=["Pune"], published_at="2026-12-10"),
            passage(2, "रस्त्यांच्या दर्जोन्नतीस मान्यता", [0, 1, 0], departments=[18], published_at="2026-11-20"),
            passage(3, "शिक्षक भरती जाहिरात २०२६", [0.1, 0, 1], departments=[21, 7], districts=["Nashik"], status="superseded"),
        ])

    def ids(self, **kw) -> list[str]:
        return [h.id for h in index.search(**kw)]

    def test_by_meaning(self):
        self.assertEqual(self.ids(vector=[1, 0.1, 0], limit=1), [pid(1)])

    def test_by_words(self):
        self.assertEqual(self.ids(text="शिष्यवृत्ती कोणाला?"), [pid(1)])
        self.assertEqual(self.ids(text="भरती 2026"), [pid(3)])

    def test_both_puts_the_passage_found_twice_first(self):
        self.assertEqual(self.ids(vector=[0.6, 0.8, 0], text="शिष्यवृत्ती")[0], pid(1))

    def test_nothing_to_search_for(self):
        self.assertEqual(self.ids(text="?"), [])

    def test_filters(self):
        def found(**kw):
            return set(self.ids(vector=[1, 1, 1], text="योजना", filters=index.Filters(**kw)))
        self.assertEqual(found(departments=[21]), {pid(1), pid(3)})
        self.assertEqual(found(districts=["Pune"]), {pid(1), pid(2)})  # 2 is statewide
        self.assertEqual(found(external_ids=["gr2"]), {pid(2)})
        self.assertEqual(found(statuses=["superseded"]), {pid(3)})
        self.assertEqual(found(published_from=date(2026, 12, 1), published_to=date(2026, 12, 5)), {pid(3)})
        self.assertEqual(found(departments=[18], districts=["Nashik"], published_to=date(2026, 11, 20)), {pid(2)})

    def test_adding_again_replaces_and_removing_a_document(self):
        index.put([passage(1, "नवीन मजकूर", [1, 0, 0])])
        self.assertEqual(index.passage_count(), 3)
        self.assertEqual(self.ids(text="शिष्यवृत्ती"), [])
        index.remove_document("d1")
        self.assertEqual(index.passage_count(), 2)


if __name__ == "__main__":
    unittest.main()
