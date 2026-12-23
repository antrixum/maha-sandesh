"""evals/run.py: questions added on the admin Chat page join the test set (C.16)."""
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import setup_env  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "evals"))
import run  # noqa: E402


class AddedQuestions(unittest.TestCase):
    def test_rows_with_a_gr_are_answerable_others_must_be_refused(self):
        conn = MagicMock()
        conn.__enter__.return_value.execute.return_value.fetchall.return_value = [
            ("From which year?", "en", "202612101742535024", ["2027"]),
            ("हवामान कसे आहे?", "mr", None, []),
        ]
        with patch("db.connection", return_value=conn):
            out = run.added_questions()
        self.assertEqual(out["answerable"], [{"q": "From which year?", "lang": "en", "gr": "202612101742535024", "facts": ["2027"]}])
        self.assertEqual(out["unanswerable"], [{"q": "हवामान कसे आहे?", "lang": "mr"}])


class SeveralDocuments(unittest.TestCase):
    ITEM = {"q": "?", "lang": "en", "docs": ["GR1", ["PMC-1", "PMC-2"]], "facts": ["12", ["expense", "cost"]]}

    def score(self, found, cited, claim):
        out = {"status": "answered", "found_grs": found, "sources": [{"gr_number": c} for c in cited],
               "claims": [{"text": claim}], "text": claim + " [1] GR 12, p. 12"}
        with patch.object(run, "real_citations", return_value=True):
            return run.score_answerable(self.ITEM, out)

    def test_every_document_is_needed_and_any_alternative_will_do(self):
        good = self.score(["PMC-2", "GR1"], ["GR1", "PMC-2"], "It takes 12 days, at the owner's cost.")
        self.assertTrue(all(good.values()), good)
        half = self.score(["GR1", "GR9"], ["GR1"], "It takes 12 days, at the owner's cost.")
        self.assertEqual((half["search@1"], half["search@5"], half["cited"]), (True, False, False))

    def test_facts_are_whole_numbers_in_the_statements(self):
        self.assertFalse(self.score(["GR1", "PMC-1"], ["GR1", "PMC-1"], "It cost money in 2012.")["fact"])


if __name__ == "__main__":
    unittest.main()
