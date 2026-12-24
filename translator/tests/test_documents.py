"""Uploaded documents (documents.py + server.py) with a stand-in for Gemini: no network, no keys.
Run from translator/:  python -m unittest discover tests"""
import http.client
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

TMP = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
os.environ["OUTPUT_DIR"] = TMP.name
os.environ["TRANSLATOR_API_KEY"] = "tkey"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import docx  # noqa: E402
import pymupdf  # noqa: E402
from PIL import Image  # noqa: E402

import documents  # noqa: E402
import genai_client  # noqa: E402
import server  # noqa: E402

ANSWER = {"source_language": "Marathi", "blocks": [
    {"type": "heading", "text": "Pune Municipal Corporation", "align": "center"},
    {"type": "paragraph", "text": "1. Pay ₹ 5,000 <b>now</b> to शिंदे & Co."},
    {"type": "table", "header_row": True, "rows": [["Sr.", "Name"], ["1", "Asha"], ["2"]]}]}


class FakeModels:
    def __init__(self, answer=None):
        self.calls, self.answer, self.gate = [], answer or (lambda contents: ANSWER), threading.Event()
        self.gate.set()

    def generate_content(self, model, contents, config):
        self.gate.wait(20)
        self.calls.append(contents)
        return SimpleNamespace(text=json.dumps(self.answer(contents)))


def pdf(pages=1, **save):
    doc = pymupdf.open()
    for n in range(pages):
        doc.new_page().insert_text((72, 72), f"page {n + 1}")
    return doc.tobytes(**save)


def png(size=(300, 200), mode="RGBA"):
    out = io.BytesIO()
    Image.new(mode, size).save(out, "PNG")
    return out.getvalue()


class DocumentTests(unittest.TestCase):
    owner_count = 0

    def setUp(self):
        DocumentTests.owner_count += 1
        self.owner = f"owner-{self.owner_count}"
        self.use(FakeModels())

    def use(self, models):
        self.models = models
        patcher = mock.patch.object(genai_client, "make_genai_client", lambda **_: SimpleNamespace(models=models))
        patcher.start()
        self.addCleanup(patcher.stop)

    def finish(self, job, owner=None):
        for _ in range(400):
            seen = documents.view(job["id"], owner or self.owner)
            if seen["status"] != "working":
                time.sleep(0.05)  # the original is deleted just after
                return seen
            time.sleep(0.05)
        self.fail("still working")

    def refused(self, data, pattern, status=400):
        with self.assertRaisesRegex(documents.DocumentError, pattern) as caught:
            documents.create(self.owner, "x.pdf", data)
        self.assertEqual(caught.exception.status, status)

    def text(self, job):
        with pymupdf.open(documents.file_path(job["id"], self.owner, "translated.pdf")) as doc:
            return "\n".join(p.get_text() for p in doc)

    def test_pdf(self):
        job = documents.create(self.owner, "C:\\papers\\नोटीस.pdf", pdf(3))
        done = self.finish(job)
        self.assertEqual((done["status"], done["name"], done["pages"], done["pages_done"], done["failed_pages"]), ("done", "नोटीस.pdf", 3, 3, []), done)
        self.assertTrue(done["has_original_preview"])
        self.assertEqual(len(self.models.calls), 3)
        self.assertTrue(self.models.calls[0][1].inline_data.data.startswith(b"\xff\xd8"))
        text = self.text(job)
        for part in ("₹ 5,000 <b>now</b>", "& Co.", "Asha", "Page 3 of the original", "Machine translation"):
            self.assertIn(part, text)
        self.assertFalse(list((documents.ROOT / job["id"]).glob("original.pdf")), "the upload is deleted")
        with self.assertRaises(documents.DocumentError):
            documents.view(job["id"], "someone-else")
        with self.assertRaises(documents.DocumentError):
            documents.file_path(job["id"], self.owner, "meta.json")

    def test_photo_and_wide_table(self):
        self.use(FakeModels(lambda c: {"source_language": "Marathi", "blocks": [{"type": "table", "rows": [["a"] * 10] * 80}]}))
        job = documents.create(self.owner, "photo.png", png())
        self.assertEqual(self.finish(job)["status"], "done")
        with pymupdf.open(documents.file_path(job["id"], self.owner, "translated.pdf")) as doc:
            self.assertGreater(doc[0].rect.width, doc[0].rect.height)
            self.assertGreaterEqual(sum(p.get_text().split().count("a") for p in doc), 800, "no row is lost")

    def test_word(self):
        doc = docx.Document()
        doc.add_heading("शासन निर्णय", 1)
        table = doc.add_table(2, 2)
        table.cell(0, 0).merge(table.cell(0, 1)).text = "एकत्र"
        table.cell(1, 1).text = "दोन"
        for _ in range(12):
            doc.add_paragraph("मजकूर " * 150)
        out = io.BytesIO()
        doc.save(out)
        job = documents.create(self.owner, "a.docx", out.getvalue())
        done = self.finish(job)
        self.assertEqual((done["status"], done["unit"], done["has_original_preview"]), ("done", "part", False))
        self.assertGreater(done["pages"], 1)
        sent = "".join(sorted((c[1] for c in self.models.calls), key=lambda t: "# शासन" not in t))
        self.assertIn("# शासन निर्णय\n| एकत्र |\n|  | दोन |", sent)
        self.assertEqual(sent.count("मजकूर"), 12 * 150, "no text is lost between parts")

    def test_a_page_that_fails_is_marked(self):
        lock, seen = threading.Lock(), []

        def answer(contents):
            with lock:
                seen.append(contents[1].inline_data.data)
                if seen[0] == contents[1].inline_data.data:
                    raise RuntimeError("refused")
            return ANSWER

        self.use(FakeModels(answer))
        job = documents.create(self.owner, "x.pdf", pdf(2))
        done = self.finish(job)
        self.assertEqual((done["status"], len(done["failed_pages"])), ("done", 1))
        self.assertIn("could not be translated", self.text(job))

    def test_nothing_to_translate(self):
        for answer, pattern in (({"source_language": "English", "blocks": ANSWER["blocks"]}, "already in English"),
                                ({"source_language": "", "blocks": []}, "No readable text"), ("nonsense", "not available")):
            self.use(FakeModels(lambda c, a=answer: a))
            done = self.finish(documents.create(self.owner, "x.pdf", pdf()))
            self.assertEqual(done["status"], "failed")
            self.assertRegex(done["error"], pattern)

    def test_refused_files(self):
        self.refused(b"", "Choose a file")
        self.refused(b"hello", "file type")
        self.refused(b"%PDF-1.7 broken", "opened|no pages")
        self.refused(b"\xd0\xcf\x11\xe0rest", r"\.docx")
        self.refused(pdf(documents.MAX_PAGES + 1), "the most is")
        self.refused(pdf(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="x", owner_pw="y"), "password")
        self.refused(b"%PDF-" + b"0" * documents.MAX_BYTES, "larger than", 413)
        with mock.patch.object(documents, "MAX_PIXELS", 100):
            self.refused(png(), "too large")
        self.assertEqual(self.models.calls, [])

    def test_limits(self):
        self.models.gate.clear()
        first = documents.create(self.owner, "x.pdf", pdf())
        self.refused(pdf(), "still being translated", 429)
        self.models.gate.set()
        self.finish(first)
        with mock.patch.object(documents, "DAILY_LIMIT", 1):
            self.refused(pdf(), "in 24 hours", 429)

    def test_deleted_after_a_day_and_ended_by_a_restart(self):
        old = documents.create(self.owner, "x.pdf", pdf())
        self.finish(old)
        documents._update(old["id"], created=time.time() - 25 * 3600)
        with self.assertRaises(documents.DocumentError):
            documents.view(old["id"], self.owner)
        cut = documents.create(self.owner, "y.pdf", pdf())
        self.finish(cut)
        documents._update(cut["id"], status="working")
        documents.start()
        documents.sweep()
        self.assertFalse((documents.ROOT / old["id"]).exists())
        self.assertRegex(documents.view(cut["id"], self.owner)["error"], "interrupted")

    def test_over_http(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)

        def call(method, path, body=None, **headers):
            conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=20)
            conn.request(method, path, body, {"X-Translator-Key": "tkey", "X-Owner": self.owner, **{k.replace("_", "-"): v for k, v in headers.items()}})
            resp = conn.getresponse()
            data = resp.read()
            conn.close()
            return resp.status, data

        self.assertEqual(call("POST", "/documents", pdf(), X_Translator_Key="wrong")[0], 401)
        status, data = call("POST", "/documents", pdf(), X_File_Name="%E0%A4%A8.pdf")
        job = json.loads(data)
        self.assertEqual((status, job["name"]), (202, "न.pdf"))
        self.finish(job)
        path = f"/documents/{job['id']}"
        self.assertEqual(json.loads(call("GET", path)[1])["status"], "done")
        self.assertTrue(call("GET", f"{path}/translated.pdf")[1].startswith(b"%PDF"))
        self.assertEqual(call("GET", f"{path}/translated.pdf", X_Translator_Key="wrong")[0], 401)
        for bad in (f"{path}/meta.json", f"{path}/../{job['id']}/translated.pdf", "/documents/..", f"/files/{job['id']}", "/files/documents"):
            self.assertIn(call("GET", bad)[0], (400, 404), bad)
        self.assertEqual(call("GET", path, X_Owner="someone-else")[0], 404)


if __name__ == "__main__":
    unittest.main()
