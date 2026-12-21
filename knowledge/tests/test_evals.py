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


if __name__ == "__main__":
    unittest.main()
