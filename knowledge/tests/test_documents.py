"""Uploads and removal on the admin Knowledge page (C.17), with the database and index stubbed.
The end-to-end check (upload, index, find, remove) is in the C.17 notes in docs/tasks.md."""
import contextlib
import unittest
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

import setup_env  # noqa: F401
from fastapi.testclient import TestClient  # noqa: E402

import answer  # noqa: E402
import documents  # noqa: E402
import server  # noqa: E402

http = TestClient(server.app)
KEY = {"X-Knowledge-Key": "secret"}
PDF = b"%PDF-1.7 circular"


class FakeDb:
    """db.connection(): answers SELECTs from `rows`, records every statement."""

    def __init__(self, rows=None):
        self.rows, self.sql = list(rows or []), []

    def connection(self):
        db = self

        class Conn:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def execute(self, sql, params=None):
                db.sql.append((" ".join(sql.split()), params))
                result = MagicMock()
                result.fetchone.return_value = db.rows.pop(0) if db.rows else None
                result.rowcount = 4
                return result

            def transaction(self):
                return self
        return Conn()


class Upload(unittest.TestCase):
    def setUp(self):
        self.db = FakeDb()
        self.kept = []
        for target, value in (("db.connection", self.db.connection),
                              ("extract.keep_original", lambda data, source, ref: self.kept.append((source, ref)) or (f"{source}/{ref}.pdf", "c" * 64))):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def upload(self, **kw):
        args = {"title": "Circular on incinerators", "doc_type": "circular", "licence": "Government document, public", **kw}
        return documents.upload(kw.pop("data", PDF), **{k: v for k, v in args.items() if k != "data"})

    def test_saves_our_copy_and_queues_it(self):
        self.db.rows = [None, None, ("doc-1",)]  # no document with that number; the source; the new id
        out = self.upload(external_id="DEPT/2026/12", published_at="2026-12-20")
        self.assertEqual(out, {"id": "doc-1", "external_id": "DEPT/2026/12", "size": len(PDF)})
        self.assertEqual(self.kept, [("admin-upload", "DEPT/2026/12")])
        insert = next(params for sql, params in self.db.sql if sql.startswith("INSERT INTO kb_documents"))
        self.assertEqual(insert[:3], ("admin-upload", "DEPT/2026/12", "circular"))
        self.assertIn("Government document, public", insert)

    def test_a_number_is_made_when_none_is_given(self):
        self.db.rows = [None, None, ("doc-2",)]
        self.assertRegex(self.upload()["external_id"], r"^U-\d{8}-[0-9a-f]{6}$")

    def test_refusals_say_why(self):
        for kw, words in ((dict(data=b"<html>"), "not a PDF"), (dict(title=" "), "title"), (dict(doc_type="poem"), "kind"),
                          (dict(licence=""), "licence"), (dict(published_at="20-12-2026"), "YYYY-MM-DD"),
                          (dict(external_id="../x"), "number")):
            with self.subTest(kw=kw), self.assertRaisesRegex(documents.Refused, words):
                self.upload(**kw)
        self.assertEqual(self.kept, [])

    def test_the_same_number_twice_is_a_conflict(self):
        self.db.rows = [(1,)]
        with self.assertRaises(documents.Conflict):
            self.upload(external_id="DEPT/2026/12")

    def test_the_route_takes_the_pdf_as_the_body(self):
        with patch("documents.upload", return_value={"id": "doc-1", "external_id": "U-1", "size": 3}) as up:
            r = http.post("/documents?title=T&doc_type=circular&licence=public&lang=en", headers=KEY, content=PDF)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(up.call_args.args[0], PDF)
        self.assertEqual(up.call_args.kwargs["lang"], "en")
        with patch("documents.upload", side_effect=documents.Refused("The file is not a PDF.")):
            r = http.post("/documents?title=T", headers=KEY, content=b"x")
        self.assertEqual((r.status_code, r.json()["detail"]), (400, "The file is not a PDF."))
        self.assertEqual(http.post("/documents", content=PDF).status_code, 401)


class Remove(unittest.TestCase):
    def test_passages_leave_the_database_and_the_index(self):
        db = FakeDb([("indexed", None, "U-1")])
        removed = []

        @contextmanager
        def lock():
            yield
        with patch("db.connection", db.connection), patch("db.index_lock", lock), \
                patch("index.live_collection", lambda: "kb_chunks_v1"), patch("index.remove_document", removed.append):
            out = documents.remove("doc-1")
        self.assertEqual(out, {"removed": True, "external_id": "U-1", "passages": 4})
        self.assertEqual(removed, ["doc-1"])
        statements = [sql for sql, _ in db.sql]
        self.assertTrue(any(s.startswith("DELETE FROM kb_chunks") for s in statements))
        self.assertTrue(any("removed_at = coalesce(removed_at, now())" in s for s in statements))

    def test_not_while_it_is_being_indexed(self):
        with patch("db.connection", FakeDb([("processing", None, "U-1")]).connection), patch("db.index_lock", contextlib.nullcontext), \
                self.assertRaises(documents.Conflict):
            documents.remove("doc-1")

    def test_route(self):
        with patch("documents.remove", side_effect=LookupError("x")):
            self.assertEqual(http.post("/documents/22222222-2222-4222-8222-222222222222/remove", headers=KEY).status_code, 404)
        self.assertEqual(http.post("/documents/nope/remove", headers=KEY).status_code, 404)


class Labels(unittest.TestCase):
    def test_uploaded_documents_are_named_by_their_kind(self):
        self.assertEqual(answer.label({"doc_type": "circular", "gr_number": "U-1"}), "Circular U-1")
        self.assertEqual(answer.label({"doc_type": "gr", "gr_number": "202612161845497922"}), "GR 202612161845497922")
        self.assertEqual(answer.label({"gr_number": "202612161845497922"}), "GR 202612161845497922")


if __name__ == "__main__":
    unittest.main()
