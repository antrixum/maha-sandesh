"""Re-index (C.06): a new collection is filled while search keeps working, then switched to."""
import contextlib
import unittest
import uuid
from unittest.mock import patch

import setup_env  # noqa: F401
from qdrant_client import QdrantClient  # noqa: E402

import embedding  # noqa: E402
import index  # noqa: E402
import reindex  # noqa: E402

ALIAS = "test_kb"


def pid(n: int) -> str:
    return str(uuid.UUID(int=n))


def row(n: int) -> dict:
    return {"id": pid(n), "text": f"परिच्छेद {n}", "section": "निर्णय", "chunk_lang": None, "doc_id": "d1",
            "title": "शासन निर्णय", "source_id": "maharashtra-gr", "external_id": "202612161149044024", "pillar": "legal",
            "doc_type": "gr", "status": "unknown", "lang": "mr", "departments": [21], "districts": [], "published_at": None}


class Reindex(unittest.TestCase):
    def setUp(self):
        self.qdrant = QdrantClient(":memory:")
        self.ids = [pid(n) for n in (1, 2, 3)]
        self.embedded: list[str] = []
        self.searches: list[list[str]] = []
        self.marked = 0
        for target, value in (
            ("index.client", lambda: self.qdrant), ("embedding.DIMS", 2), ("reindex.BATCH", 2),
            ("reindex.chunk_ids", lambda: list(self.ids)),
            ("reindex.chunk_rows", lambda ids: [row(uuid.UUID(i).int) for i in ids]),
            ("reindex.mark_embedded", self.mark),
            ("embedding.passages", self.embed),
            ("db.index_lock", contextlib.nullcontext), ("graph.nodes_of", lambda doc_id: []),
        ):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def mark(self):
        self.marked += 1

    def embed(self, texts, ref=None):
        self.embedded += texts
        return [[1.0, float(len(self.embedded))] for _ in texts]

    def search_now(self, _message):
        """Runs during the re-index, as a user's search would."""
        if index.live_collection(ALIAS):
            self.searches.append([h.id for h in index.search(vector=[1.0, 0.0], collection=ALIAS)])

    def test_first_run_creates_the_collection_and_the_alias(self):
        self.assertIsNone(index.live_collection(ALIAS))
        self.assertEqual(reindex.reindex(ALIAS, say=lambda _: None), f"{ALIAS}_v1")
        self.assertEqual(index.live_collection(ALIAS), f"{ALIAS}_v1")
        self.assertEqual(index.point_ids(ALIAS), set(self.ids))
        self.assertEqual(self.marked, 1)
        self.assertEqual(self.embedded[0], "शासन निर्णय\nनिर्णय\nपरिच्छेद 1")  # title and section on top

    def test_search_keeps_working_and_changes_made_meanwhile_are_caught_up(self):
        reindex.reindex(ALIAS, say=lambda _: None)
        before = set(self.ids)

        def change_during_fill(message):
            if message.startswith("Search now uses"):
                self.switched = True
            if not getattr(self, "switched", False):
                self.search_now(message)
            if "2/3" in message:  # halfway: one passage is added, one removed
                self.ids.append(pid(4))
                self.ids.remove(pid(1))

        self.assertEqual(reindex.reindex(ALIAS, say=change_during_fill), f"{ALIAS}_v2")
        self.assertTrue(self.searches)
        self.assertTrue(all(set(found) == before for found in self.searches))  # the old collection, whole, until the switch
        self.assertEqual(index.live_collection(ALIAS), f"{ALIAS}_v2")
        self.assertEqual(index.point_ids(ALIAS), {pid(2), pid(3), pid(4)})
        self.assertFalse(self.qdrant.collection_exists(f"{ALIAS}_v1"))

    def test_keep_old(self):
        reindex.reindex(ALIAS, say=lambda _: None)
        reindex.reindex(ALIAS, keep_old=True, say=lambda _: None)
        self.assertTrue(self.qdrant.collection_exists(f"{ALIAS}_v1"))
        self.assertEqual(index.live_collection(ALIAS), f"{ALIAS}_v2")

    def test_a_failure_leaves_search_on_the_old_collection(self):
        reindex.reindex(ALIAS, say=lambda _: None)
        with patch("embedding.passages", side_effect=RuntimeError("quota")), self.assertRaises(RuntimeError):
            reindex.reindex(ALIAS, say=lambda _: None)
        self.assertEqual(index.live_collection(ALIAS), f"{ALIAS}_v1")
        self.assertEqual(index.point_ids(ALIAS), set(self.ids))
        self.assertFalse(self.qdrant.collection_exists(f"{ALIAS}_v2"))
        self.assertEqual(self.marked, 1)


class PassageText(unittest.TestCase):
    def test_parts_left_out_when_empty(self):
        self.assertEqual(embedding.passage_text("शीर्षक", None, " मजकूर "), "शीर्षक\nमजकूर")


if __name__ == "__main__":
    unittest.main()
