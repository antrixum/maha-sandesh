"""Indexing pipeline (C.07): what each stage records, with the database and AI stubbed.
The end-to-end check (real Postgres, Qdrant and Gemini) is in the C.07 notes in docs/tasks.md."""
import unittest
from datetime import datetime
from unittest.mock import patch

import setup_env  # noqa: F401
import extract  # noqa: E402
import pipeline  # noqa: E402

PAGES = [extract.Page(1, "विषय: शिक्षकांसाठी शिक्षण परिषदांचे आयोजन करण्याबाबत.\n\nशासन निर्णय:\n१. " + "परिषद घ्यावी. " * 40, "ocr")]


def doc(**changes) -> dict:
    base = {"id": "00000000-0000-0000-0000-000000000001", "source_id": "maharashtra-gr", "external_id": "202612211307323249",
            "title": "Regarding conferences", "url": None, "checksum": None, "indexed_at": None, "processing_meta": {},
            "was": "waiting", "pillar": "legal", "doc_type": "gr", "status": "unknown", "lang": "mr",
            "departments": [], "districts": [], "published_at": None}
    return {**base, **changes}


class Pipeline(unittest.TestCase):
    def setUp(self):
        self.runs: list[dict] = []
        self.documents: list[tuple] = []
        self.stored: list = []
        test = self

        def run_init(run, doc_id, trigger):
            run.stages = [{"name": n, "status": "pending"} for n in pipeline.STAGES]
            run.id, run._saved = len(test.runs) + 1, 0.0
            run._lock = __import__("threading").Lock()
            test.runs.append({"trigger": trigger, "status": "running", "run": run})

        def run_save(run, status=None, error=None):
            if status:
                test.runs[-1].update(status=status, error=error)

        for target, value in (
            ("pipeline.Run.__init__", run_init), ("pipeline.Run.save", run_save),
            ("pipeline._set_document", lambda doc_id, status, error=None, undo_attempt=False: self.documents.append((status, error, undo_attempt))),
            ("pipeline.paused", lambda: False),
            ("extract.download", lambda urls: (b"%PDF-1.7 test", urls[0])),
            ("extract.keep_original", lambda data, source, ref: (f"{source}/{ref}.pdf", "a" * 64)),
            ("extract.extract", lambda data, ref=None, progress=None: (PAGES, "broken font")),
            ("embedding.passages", lambda texts, ref=None: [[0.1, 0.2] for _ in texts]),
            ("pipeline.store", lambda doc, pages, parts, vectors, **kw: self.stored.append((parts, kw)) or 0),
            ("index.live_collection", lambda alias="kb_chunks": "kb_chunks_v1"),
        ):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def stages(self) -> dict[str, str]:
        return {s["name"]: s["status"] for s in self.runs[-1]["run"].stages}

    def test_every_stage_passes_and_records_what_it_did(self):
        self.assertEqual(pipeline.process(doc()), "passed")
        self.assertEqual(set(self.stages().values()), {"passed"})
        run = self.runs[-1]["run"]
        summary = {s["name"]: s.get("summary", "") for s in run.stages}
        self.assertIn("OCR of 1 page", summary["read"])
        self.assertRegex(summary["split"], r"^\d+ passages in \d+ section")
        self.assertTrue(all(s.get("started_at") and s.get("finished_at") for s in run.stages))
        parts, kw = self.stored[0]
        self.assertEqual(kw["title"], "शिक्षकांसाठी शिक्षण परिषदांचे आयोजन करण्याबाबत.")  # the Marathi subject, not the English title
        self.assertEqual(self.runs[-1]["trigger"], "new")

    def test_a_broken_pdf_fails_at_its_stage_and_the_rest_are_skipped(self):
        def broken(data, ref=None, progress=None):
            raise extract.ExtractError("The file is not a PDF.")
        with patch("extract.extract", broken):
            self.assertEqual(pipeline.process(doc(was="failed")), "failed")
        self.assertEqual(self.stages(), {"download": "passed", "read": "failed", "split": "skipped", "embed": "skipped", "index": "skipped"})
        self.assertEqual(self.runs[-1]["error"], "The file is not a PDF.")
        self.assertEqual(self.runs[-1]["trigger"], "retry")
        self.assertEqual(self.documents[-1], ("failed", "The file is not a PDF.", False))
        failed = next(s for s in self.runs[-1]["run"].stages if s["name"] == "read")
        self.assertEqual(failed["error"], "The file is not a PDF.")

    def test_an_unchanged_file_skips_the_work(self):
        self.assertEqual(pipeline.process(doc(checksum="a" * 64, indexed_at=datetime.now())), "skipped")
        self.assertEqual(self.stages(), {"download": "passed", "read": "skipped", "split": "skipped", "embed": "skipped", "index": "skipped"})
        self.assertEqual(self.documents[-1][0], "indexed")
        self.assertEqual(self.stored, [])

    def test_run_again_redoes_an_unchanged_file(self):
        meta = {"trigger": "manual", "force": True}
        self.assertEqual(pipeline.process(doc(checksum="a" * 64, indexed_at=datetime.now(), processing_meta=meta)), "passed")
        self.assertEqual(self.runs[-1]["trigger"], "manual")
        self.assertEqual(len(self.stored), 1)

    def test_pausing_cancels_between_stages_and_queues_the_document_again(self):
        calls = []

        def halt():
            calls.append(1)
            return len(calls) > 2  # after download and read
        self.assertEqual(pipeline.process(doc(), halt), "canceled")
        self.assertEqual(self.stages(), {"download": "passed", "read": "passed", "split": "canceled", "embed": "canceled", "index": "canceled"})
        self.assertEqual(self.documents[-1], ("waiting", None, True))

    def test_an_index_failure_is_recorded_on_the_index_stage(self):
        with patch("pipeline.store", side_effect=ConnectionError("Qdrant did not answer")):
            self.assertEqual(pipeline.process(doc()), "failed")
        self.assertEqual(self.stages()["index"], "failed")
        self.assertEqual(self.runs[-1]["error"], "ConnectionError: Qdrant did not answer")


class AutoQueue(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.on = True
        pipeline._next_auto_queue[0] = 0.0
        pipeline.state["auto_queue"].update(checked_at=None, added=0, added_at=None, error=None)
        for target, value in (("pipeline.auto_queue_on", lambda: self.on),
                              ("pipeline.queue_grs", lambda **kw: self.calls.append(kw) or 3)):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_queues_only_new_grs_at_most_once_a_minute(self):
        self.assertEqual(pipeline.auto_queue(), 3)
        self.assertIsNone(pipeline.auto_queue())  # within the minute
        self.assertEqual(self.calls, [{"only_new": True}])
        self.assertEqual(pipeline.state["auto_queue"]["added"], 3)
        self.assertEqual(pipeline.auto_queue(force=True), 3)  # switched on from the admin page

    def test_off_queues_nothing(self):
        self.on = False
        self.assertIsNone(pipeline.auto_queue())
        self.assertEqual(self.calls, [])

    def test_an_error_is_recorded_and_does_not_stop_indexing(self):
        with patch("pipeline.queue_grs", side_effect=RuntimeError("grs is missing")):
            self.assertIsNone(pipeline.auto_queue())
        self.assertEqual(pipeline.state["auto_queue"]["error"], "RuntimeError: grs is missing")


class Titles(unittest.TestCase):
    def test_letterhead_lines_are_not_the_subject(self):
        import passages
        parts = passages.split([(1, "महाराष्ट्र शासन\n\nग्रामपंचायतींना निधी वितरीत करण्याबाबत.\n\nशासन निर्णय:\n१. " + "निधी द्यावा. " * 30)])
        self.assertEqual(passages.title_of(parts), "ग्रामपंचायतींना निधी वितरीत करण्याबाबत.")


if __name__ == "__main__":
    unittest.main()
