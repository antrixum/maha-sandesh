"""The pipeline's own SQL, on a real Postgres (TEST_DATABASE_URL, a throwaway one: its public
schema is DROPPED) with Qdrant in memory and no Gemini. Skipped without TEST_DATABASE_URL."""
import os
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import setup_env  # noqa: F401
from qdrant_client import QdrantClient  # noqa: E402

import ai  # noqa: E402
import budget  # noqa: E402
import db  # noqa: E402
import documents  # noqa: E402
import extract  # noqa: E402
import index  # noqa: E402
import links  # noqa: E402
import pipeline  # noqa: E402
import search  # noqa: E402

URL = os.getenv("TEST_DATABASE_URL", "")
MIGRATIONS = Path(__file__).resolve().parents[2] / "db" / "migrations"
BODY = "विषय: शिक्षण परिषद घेण्याबाबत.\n\nशासन निर्णय:\n१. " + "परिषद घ्यावी. " * 60


@unittest.skipUnless(URL, "set TEST_DATABASE_URL to a throwaway Postgres to run")
class Store(unittest.TestCase):
    def setUp(self):
        self.qdrant = QdrantClient(":memory:")
        self.read = []  # pages paid for
        self.broken_page = None
        self.pages = [BODY]

        def ocr(image, ref=None):
            no = int(image)
            if no == self.broken_page:
                raise extract.ExtractError("OCR stopped early")
            self.read.append(no)
            return self.pages[no - 1]

        def read_pdf(data, *, ref=None, progress=None, known=None, keep=lambda *a: None, needs_ocr=None):
            out = []
            for no in range(1, len(self.pages) + 1):
                if no not in (known or {}):
                    keep(no, ocr(str(no)))
                out.append(extract.Page(no, self.pages[no - 1], "ocr"))
                if progress:
                    progress(no, len(self.pages))
            return out, "scanned"

        for target, value in (("db.DATABASE_URL", URL), ("index.client", lambda: self.qdrant), ("index.EMBED_DIMS", 2),
                              ("embedding.passages", lambda texts, ref=None: [[0.1, 0.2] for _ in texts]),
                              ("extract.download", lambda urls: (b"%PDF-1.7 test", "https://gr.example/a.pdf")),
                              ("extract.keep_original", lambda data, source, ref: (f"{source}/{ref}.pdf", "a" * 64)),
                              ("extract.extract", read_pdf)):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        budget._checked["at"] = float("-inf")
        with db.connection() as conn:
            conn.execute("DROP SCHEMA public CASCADE")
            conn.execute("CREATE SCHEMA public")
            for path in sorted(MIGRATIONS.glob("*.sql")):
                conn.execute(path.read_text(encoding="utf-8"))

    def sql(self, query, *params):
        with db.connection() as conn:
            cur = conn.execute(query, params)
            return cur.fetchall() if cur.description else None

    def add(self, ref="202612211307323249", source="maharashtra-gr"):
        return self.sql("INSERT INTO kb_documents (source_id, external_id, pillar, doc_type, title) VALUES (%s, %s, 'legal', 'gr', 'T') RETURNING id::text",
                        source, ref)[0][0]

    def row(self, doc_id):
        with db.connection() as conn, conn.cursor(row_factory=db.dict_row) as cur:
            return cur.execute("SELECT * FROM kb_documents WHERE id = %s", (doc_id,)).fetchone()

    def chunks(self, doc_id):
        return {r[0] for r in self.sql("SELECT id::text FROM kb_chunks WHERE doc_id = %s", doc_id)}

    def index_one(self):
        doc_id = self.add()
        self.assertEqual(pipeline.process(pipeline.claim()), "passed")
        return doc_id

    # ---- crashes and deploys

    def test_a_document_that_keeps_crashing_the_service_is_given_up(self):
        doc_id = self.add()
        for n in (1, 2):
            self.assertIsNotNone(pipeline.claim())
            pipeline.recover()  # the service died, and starts again
            row = self.row(doc_id)
            self.assertEqual((row["index_status"], row["index_attempts"], row["processing_meta"]["crashes"]), ("waiting", 0, n))
        pipeline.claim()
        pipeline.recover()
        row = self.row(doc_id)
        self.assertEqual((row["index_status"], row["index_attempts"]), ("failed", pipeline.MAX_ATTEMPTS))
        self.assertIn("crashed 3 times", row["index_error"])
        self.assertIsNone(pipeline.claim())
        self.assertTrue(pipeline.run_again(doc_id))  # a person may still try
        self.assertEqual(pipeline.process(pipeline.claim()), "passed")
        self.assertNotIn("crashes", self.row(doc_id)["processing_meta"])

    def test_deploys_are_not_crashes(self):
        doc_id = self.add()
        for _ in range(5):
            self.assertIsNotNone(pipeline.claim())
            worker = pipeline.Worker()
            with patch.dict(pipeline.state, {"worker": "working"}):
                worker.shut_down()
            pipeline.recover()
        row = self.row(doc_id)
        self.assertEqual((row["index_status"], row["index_attempts"], row["processing_meta"]), ("waiting", 0, {}))

    def test_one_that_crashed_waits_behind_the_others(self):
        first = self.add("202612211307323249")
        self.assertEqual(pipeline.claim()["id"], first)
        pipeline.recover()
        second = self.add("202612211307323250")
        self.assertEqual(pipeline.claim()["id"], second)

    # ---- reading

    def test_pages_already_read_are_not_paid_for_again(self):
        self.pages = [BODY, BODY + " दोन", BODY + " तीन"]
        doc_id = self.add()
        self.broken_page = 3
        self.assertEqual(pipeline.process(pipeline.claim()), "failed")
        self.broken_page = None
        pipeline.run_again(doc_id)
        self.assertEqual(pipeline.process(pipeline.claim()), "passed")
        self.assertEqual(self.read, [1, 2, 3])
        self.assertEqual(self.sql("SELECT count(*) FROM kb_page_reads")[0][0], 0)

    def test_pages_that_may_list_pay_are_not_kept_before_they_are_cleaned(self):
        self.sql("INSERT INTO kb_sources (id, name, pillar) VALUES ('pmc-x', 'X', 'legal') ON CONFLICT DO NOTHING")
        self.pages, self.broken_page = [BODY, BODY], 2
        self.sql("UPDATE kb_sources SET enabled = true WHERE id = 'pmc-x'")
        self.add("X1", "pmc-x")
        self.assertEqual(pipeline.process(pipeline.claim()), "failed")
        self.assertEqual(self.sql("SELECT count(*) FROM kb_page_reads")[0][0], 0)

    def test_pausing_stops_in_the_middle_of_a_long_document(self):
        self.pages = [BODY] * 10
        doc_id = self.add()
        doc = pipeline.claim()
        self.assertEqual(pipeline.process(doc, lambda: len(self.read) >= 4), "canceled")
        self.assertEqual(self.read, [1, 2, 3, 4])
        self.assertEqual(self.row(doc_id)["index_status"], "waiting")

    # ---- storing

    def test_indexing_again_replaces_the_passages(self):
        doc_id = self.index_one()
        before = self.chunks(doc_id)
        self.assertEqual(index.point_ids(), before)
        pipeline.run_again(doc_id)
        self.assertEqual(pipeline.process(pipeline.claim()), "passed")
        self.assertFalse(before & self.chunks(doc_id))
        self.assertEqual(index.point_ids(), self.chunks(doc_id))

    def test_if_the_index_fails_the_document_stays_searchable_and_is_redone(self):
        doc_id = self.index_one()
        before = self.chunks(doc_id)
        pipeline.run_again(doc_id)
        with patch("index.put", side_effect=ConnectionError("Qdrant went away")):
            self.assertEqual(pipeline.process(pipeline.claim()), "failed")
        self.assertEqual(self.chunks(doc_id), before)
        self.assertEqual(index.point_ids(), before)
        self.sql("UPDATE kb_documents SET index_status = 'waiting' WHERE id = %s", doc_id)
        self.assertEqual(pipeline.process(pipeline.claim()), "passed", "not skipped as unchanged")

    def test_a_removed_document_is_indexed_in_full_when_it_comes_back(self):
        doc_id = self.index_one()
        documents.remove(doc_id)
        self.assertEqual((self.chunks(doc_id), index.point_ids()), (set(), set()))
        pipeline.run_again(doc_id)
        self.sql("UPDATE kb_documents SET processing_meta = '{}' WHERE id = %s", doc_id)  # even without "force"
        self.assertEqual(pipeline.process(pipeline.claim()), "passed")
        self.assertTrue(self.chunks(doc_id))

    def test_a_document_being_indexed_is_not_removed_and_a_removed_one_is_not_found(self):
        doc_id = self.add()
        pipeline.claim()
        with self.assertRaises(documents.Conflict):
            documents.remove(doc_id)
        pipeline.recover(crashed=False)
        pipeline.process(pipeline.claim())
        chunk = next(iter(self.chunks(doc_id)))
        self.assertEqual(len(search._rows("c.id = ANY(%s::uuid[])", ([chunk],))), 1)
        self.sql("UPDATE kb_documents SET removed_at = now() WHERE id = %s", doc_id)
        self.assertEqual(search._rows("c.id = ANY(%s::uuid[])", ([chunk],)), [])

    # ---- splitting again

    def test_resplit_changes_only_what_the_splitter_now_does_differently(self):
        doc_id = self.index_one()
        self.sql("UPDATE kb_documents SET processing_meta = '{\"links\": \"links-1\"}' WHERE id = %s", doc_id)
        said = []
        self.assertEqual(pipeline.resplit(say=said.append), 0)
        self.sql("UPDATE kb_chunks SET text = left(text, 50) WHERE doc_id = %s", doc_id)  # as an older splitter left it
        before = self.chunks(doc_id)
        self.assertEqual(pipeline.resplit(dry_run=True, say=said.append), 1)
        self.assertEqual(self.chunks(doc_id), before)
        self.assertEqual(pipeline.resplit(say=said.append), 1)
        self.assertEqual(index.point_ids(), self.chunks(doc_id))
        self.assertEqual(self.read, [1], "nothing is read again")
        self.assertEqual(self.row(doc_id)["processing_meta"], {"links": "links-1"}, "its links stay")

    # ---- pausing, the budget, links

    def test_each_source_is_paused_by_itself(self):
        pipeline.set_paused(True)
        upload = self.add("U-1", "admin-upload")
        self.sql("UPDATE kb_documents SET storage_path = 'x', processing_meta = '{\"trigger\": \"manual\"}' WHERE id = %s", upload)
        waiting = self.add()
        with patch("extract.read_original", lambda path: b"%PDF-1.7 upload"):
            pipeline.work(threading.Event(), until_empty=True, parallel=2)
        self.assertEqual(self.row(upload)["index_status"], "indexed")
        self.assertEqual(self.row(waiting)["index_status"], "waiting")
        self.assertEqual(self.sql("SELECT count(*) FROM kb_runs")[0][0], 1)

    def test_nothing_new_is_started_once_the_days_budget_is_spent(self):
        self.add()
        self.assertFalse(budget.used_up())
        self.sql("INSERT INTO ai_usage (service, purpose, model, cost_usd) VALUES ('knowledge', 'ocr', 'm', 6), ('knowledge', 'embed', 'm', 4.5), "
                 "('knowledge', 'answer', 'm', 50)")
        self.sql("INSERT INTO ai_usage (service, purpose, model, cost_usd, created_at) VALUES ('knowledge', 'ocr', 'm', 90, now() - interval '25 hours')")
        self.assertEqual(budget.today(), {"limit_usd": 10.0, "spent_usd": 10.5})
        budget._checked["at"] = float("-inf")
        pipeline.work(threading.Event(), until_empty=True, parallel=1)
        self.assertEqual(self.read, [])
        budget.set_limit(20)
        pipeline.work(threading.Event(), until_empty=True, parallel=1)
        self.assertEqual(self.read, [1])

    def test_linking_gives_up_after_three_failures(self):
        self.index_one()
        with patch("links.update", side_effect=ValueError("no")):
            for _ in range(links.MAX_TRIES):
                due = links._due(10)
                self.assertEqual(len(due), 1)
                links._try(due[0], threading.Event())
        self.assertEqual(links._due(10), [])
        self.assertEqual((links.progress()["to_link"], links.progress()["gave_up"]), (0, 1))


class Timeouts(unittest.TestCase):
    def test_a_busy_model_is_asked_once_more_and_other_errors_are_not(self):
        class Busy(Exception):
            code = 429
        calls = []

        def call(error):
            calls.append(1)
            raise error
        with patch("ai.RETRY_AFTER_SECONDS", 0):
            with self.assertRaises(Busy):
                ai._once_more_if_busy(lambda: call(Busy()))
            self.assertEqual(len(calls), 2)
            with self.assertRaises(ValueError):
                ai._once_more_if_busy(lambda: call(ValueError()))
        self.assertEqual(len(calls), 3)

    def test_every_call_has_a_time_limit(self):
        self.assertEqual(ai._with_timeout(None, "ocr").http_options.timeout, 120_000)
        self.assertEqual(ai._with_timeout(None, "something new").http_options.timeout, 60_000)


if __name__ == "__main__":
    unittest.main()
