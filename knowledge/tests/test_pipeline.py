"""Indexing pipeline (C.07): what each stage records, with the database and AI stubbed.
The end-to-end check (real Postgres, Qdrant and Gemini) is in the C.07 notes in docs/tasks.md."""
import threading
import time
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
            ("extract.extract", lambda data, ref=None, progress=None, **_: (PAGES, "broken font")),
            ("embedding.passages", lambda texts, ref=None: [[0.1, 0.2] for _ in texts]),
            ("pipeline.store", lambda doc, pages, parts, vectors, **kw: self.stored.append((parts, kw)) or 0),
            ("index.live_collection", lambda alias="kb_chunks": "kb_chunks_v1"),
            ("pipeline.read_before", lambda checksum: {}), ("pipeline.keep_read", lambda *a: None),
        ):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def stages(self) -> dict[str, str]:
        return {s["name"]: s["status"] for s in self.runs[-1]["run"].stages}

    def test_an_act_keeps_its_given_title_and_is_split_by_section(self):
        text = "It is hereby enacted as follows:\n" + "\n".join(f"{n}. Topic {n}.— The rule for topic {n}." for n in range(1, 9))
        with patch("extract.extract", lambda data, ref=None, progress=None, **_: ([extract.Page(1, text, "text")], "English")):
            self.assertEqual(pipeline.process(doc(source_id="pmc-law", external_id="mmc-1949", doc_type="act", title="MMC Act", url="https://x/a.pdf")), "passed")
        parts, stored = self.stored[0]
        self.assertEqual(stored["title"], "MMC Act")
        self.assertIn("Section 8: Topic 8", [p.section for p in parts])

    def test_a_web_page_is_read_without_a_pdf(self):
        with patch("connectors.pmc.read_page", lambda slug: ("Bhama Askhed Project\n\n" + "Water for the east of the city. " * 20, "b" * 64)):
            self.assertEqual(pipeline.process(doc(source_id="pmc-project", external_id="PMC-1", doc_type="project", title="Bhama Askhed",
                                                  url="https://www.pmc.gov.in/en/project/x", processing_meta={"page": "x"})), "passed")
        self.assertIsNone(self.stored[0][1]["path"])
        self.assertEqual(self.stored[0][1]["checksum"], "b" * 64)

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

    def test_an_upload_is_read_from_our_copy_and_keeps_its_title(self):
        read = []
        with patch("extract.read_original", lambda path: read.append(path) or b"%PDF-1.7 upload"), \
                patch("extract.download", side_effect=AssertionError("an upload is never downloaded")):
            status = pipeline.process(doc(source_id="admin-upload", external_id="U-20261222-ab12cd", doc_type="circular",
                                          title="Circular on hostel incinerators", storage_path="admin-upload/U-20261222-ab12cd.pdf"))
        self.assertEqual(status, "passed")
        self.assertEqual(read, ["admin-upload/U-20261222-ab12cd.pdf"])
        self.assertIn("from the upload", self.runs[-1]["run"].stages[0]["summary"])
        self.assertEqual(self.stored[0][1]["title"], "Circular on hostel incinerators")

    def test_a_broken_pdf_fails_at_its_stage_and_the_rest_are_skipped(self):
        def broken(data, ref=None, progress=None, **_):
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


class FakeConnection:
    """Stands in for db.connection() in work(): only the worker lock is asked for."""
    got_lock = True

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, query, params=None):
        return self

    def fetchone(self):
        return (FakeConnection.got_lock,)


class Parallel(unittest.TestCase):
    """work() with several threads: the queue, the database and process() are stubbed."""

    def setUp(self):
        self.queue: list[dict] = []
        self.lock = threading.Lock()
        self.processed: list[str] = []
        self.documents: list[tuple] = []
        self.process = lambda doc, halt: "passed"
        FakeConnection.got_lock = True

        def claim():
            with self.lock:
                return self.queue.pop(0) if self.queue else None

        def process(doc, halt):
            result = self.process(doc, halt)
            with self.lock:
                self.processed.append(doc["external_id"])
            return result

        for target, value in (
            ("db.connection", FakeConnection), ("pipeline.recover", lambda crashed=True: 0), ("pipeline.paused", lambda source=None: False),
            ("budget.used_up", lambda: False), ("pipeline.CANCELED_SECONDS", 0.01),
            ("pipeline.auto_queue", lambda force=False: None), ("pipeline.claim", claim), ("pipeline.process", process),
            ("pipeline._set_document", lambda doc_id, status, error=None, undo_attempt=False: self.documents.append((doc_id, status, error))),
            ("pipeline.ERROR_SECONDS", 0.01),
        ):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def add(self, *refs: str) -> None:
        with self.lock:
            self.queue += [doc(id=ref, external_id=ref) for ref in refs]

    def start(self, stop: threading.Event, wake: threading.Event | None = None, parallel: int = 3) -> threading.Thread:
        thread = threading.Thread(target=pipeline.work, args=(stop, wake), kwargs={"parallel": parallel}, daemon=True)
        thread.start()
        return thread

    def wait_for(self, check, seconds: float = 5.0) -> None:
        end = time.monotonic() + seconds
        while not check():
            self.assertLess(time.monotonic(), end, "timed out")
            time.sleep(0.01)

    def pipeline_threads(self) -> list[threading.Thread]:
        return [t for t in threading.enumerate() if t.name.startswith("pipeline-")]

    def test_documents_are_worked_on_at_the_same_time(self):
        together, shown = threading.Barrier(3, timeout=5), []

        def process(doc, halt):
            together.wait()  # only returns once all three are in process() at once
            shown.append(pipeline.state["run"])
            together.wait()
            return "passed"
        self.process = process
        self.add("A", "B", "C")
        with patch("config.INDEX_PARALLEL", 3):
            pipeline.work(threading.Event(), until_empty=True)
        self.assertEqual(sorted(self.processed), ["A", "B", "C"])
        self.assertEqual(shown, ["A, B, C"] * 3)  # the admin page's "Working on"
        self.assertEqual((pipeline.state["worker"], pipeline.state["run"]), ("off", None))
        self.assertEqual(self.pipeline_threads(), [])

    def test_until_empty_returns_once_nothing_is_due(self):
        self.add("A")
        started = time.monotonic()
        pipeline.work(threading.Event(), until_empty=True, parallel=3)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(self.processed, ["A"])
        self.assertEqual(self.pipeline_threads(), [])

    def test_stop_ends_every_thread_the_busy_and_the_idle(self):
        stop, wake, busy = threading.Event(), threading.Event(), []

        def process(doc, halt):
            busy.append(doc["external_id"])
            while not halt():  # a long run, canceled between stages
                time.sleep(0.01)
            return "canceled"
        self.process = process
        self.add("A", "B")
        worker = self.start(stop, wake)  # two threads busy, one waiting for work (IDLE_SECONDS is 30)
        self.wait_for(lambda: len(busy) == 2 and len(self.pipeline_threads()) == 3)
        self.assertEqual(pipeline.state["worker"], "working")
        self.assertEqual(pipeline.state["run"], "A, B")
        stop.set()
        worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(self.pipeline_threads(), [])
        self.assertEqual(sorted(self.processed), ["A", "B"])
        self.assertEqual(pipeline.state["worker"], "off")

    def test_wake_starts_work_at_once_on_every_idle_thread(self):
        stop, wake, together = threading.Event(), threading.Event(), threading.Barrier(3, timeout=5)
        self.process = lambda doc, halt: together.wait() and "passed"
        worker = self.start(stop, wake)
        self.wait_for(lambda: pipeline.state["worker"] == "idle" and len(self.pipeline_threads()) == 3)
        time.sleep(0.1)  # all three are waiting for work now
        self.add("A", "B", "C")
        wake.set()
        self.wait_for(lambda: len(self.processed) == 3, seconds=3)  # well before IDLE_SECONDS
        stop.set()
        worker.join(5)
        self.assertFalse(worker.is_alive())

    def test_an_error_in_one_thread_does_not_stop_the_others(self):
        def process(doc, halt):
            if doc["external_id"] == "bad":
                raise RuntimeError("connection lost")
            return "passed"
        self.process = process
        self.add("bad", "A", "B", "C")
        with self.assertLogs("knowledge.pipeline", "ERROR"):
            pipeline.work(threading.Event(), until_empty=True, parallel=2)
        self.assertEqual(sorted(self.processed), ["A", "B", "C"])  # "bad" raised before it was recorded
        self.assertEqual(self.documents, [("bad", "failed", "RuntimeError: connection lost")])
        self.assertEqual(pipeline.state["worker"], "off")

    def test_only_one_process_works_the_queue(self):
        FakeConnection.got_lock = False
        with self.assertRaises(pipeline.AlreadyRunning):
            pipeline.work(threading.Event(), until_empty=True)


class AutoQueueThreads(unittest.TestCase):
    def test_several_threads_at_once_look_only_once(self):
        calls, together = [], threading.Barrier(8, timeout=5)
        pipeline._next_auto_queue[0] = 0.0

        def call():
            together.wait()
            pipeline.auto_queue()
        with patch("pipeline.auto_queue_on", lambda: True), patch("pipeline.queue_grs", lambda **kw: calls.append(kw) or 0):
            threads = [threading.Thread(target=call) for _ in range(8)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(5)
        self.assertEqual(len(calls), 1)


class Titles(unittest.TestCase):
    def test_letterhead_lines_are_not_the_subject(self):
        import passages
        parts = passages.split([(1, "महाराष्ट्र शासन\n\nग्रामपंचायतींना निधी वितरीत करण्याबाबत.\n\nशासन निर्णय:\n१. " + "निधी द्यावा. " * 30)])
        self.assertEqual(passages.title_of(parts), "ग्रामपंचायतींना निधी वितरीत करण्याबाबत.")


if __name__ == "__main__":
    unittest.main()
