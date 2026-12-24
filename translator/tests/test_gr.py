"""Translating a GR by its number (gr_translator.py + server.py): which document is translated and
what is kept. The download and Gemini are stand-ins: no network, no keys.
Run from translator/:  python -m unittest discover tests"""
import json
import os
import tempfile
import threading
import unittest
import urllib.error
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

os.environ.setdefault("OUTPUT_DIR", tempfile.mkdtemp())
os.environ.setdefault("TRANSLATOR_API_KEY", "tkey")

from test_documents import pdf  # noqa: E402  (also puts translator/ on the path)
import gr_translator  # noqa: E402
import server  # noqa: E402

CODE = "202612071153183116"
SAMPLE = "202608071854394103"


def http_error(code):
    return urllib.error.HTTPError("https://x", code, "no", {}, None)


class GrTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / f"{SAMPLE}.pdf").write_bytes(pdf(3))  # as in production
        self.translated = []

        def translate(_self, input_pdf, output_pdf=None, user_id=None):
            self.translated.append(Path(input_pdf).name)
            source = Path(input_pdf)
            (source.parent / f"translated_{source.stem}.json").write_text(json.dumps({"subject": source.stem}))
            Path(output_pdf).write_bytes(pdf())
            return {"subject": source.stem}

        for target, value in ((gr_translator.GRTranslator, {"__init__": lambda s: None, "translate_gr_file": translate}),
                              (gr_translator, {"send_discord_translation_log": lambda **k: None})):
            for name, new in value.items():
                patch = mock.patch.object(target, name, new)
                patch.start()
                self.addCleanup(patch.stop)

    def site(self, answer):
        """gr.maharashtra.gov.in answers with these bytes, or raises this."""
        def urlopen(*_a, **_k):
            if isinstance(answer, Exception):
                raise answer
            return SimpleNamespace(status=200, read=lambda: answer)
        patch = mock.patch.object(gr_translator.urllib.request, "urlopen", urlopen)
        patch.start()
        self.addCleanup(patch.stop)

    def run_gr(self, code=CODE):
        return gr_translator.fetch_and_process_gr(code, str(self.dir))

    def test_translated_once_then_kept(self):
        self.site(pdf())
        self.assertFalse(gr_translator.is_cached(CODE, self.dir))
        self.assertTrue(self.run_gr()["success"])
        self.assertTrue(gr_translator.is_cached(CODE, self.dir))
        self.run_gr()
        self.assertEqual(self.translated, [f"{CODE}.pdf"])

    def test_a_failed_download_never_becomes_another_gr(self):
        for answer, error in ((http_error(404), gr_translator.GRNotFound), (b"<html>" + b"x" * 5000, gr_translator.GRNotFound),
                              (http_error(503), gr_translator.GRSiteUnavailable), (TimeoutError(), gr_translator.GRSiteUnavailable)):
            with self.subTest(answer=str(answer)[:20]):
                self.site(answer)
                with self.assertRaises(error):
                    self.run_gr()
                self.assertEqual(list(self.dir.glob(f"*{CODE}*")), [])
        self.assertEqual(self.translated, [])

    def test_a_wrong_copy_from_before_is_made_again(self):
        # What the old fallback left: the sample's translation and pictures under this number, no JSON.
        for name in (f"translated_{CODE}.pdf", f"translated_{CODE}_page_1.png", f"original_{CODE}_page_1.png"):
            (self.dir / name).write_bytes(pdf(3))
        (self.dir / f"{CODE}.pdf").write_bytes(pdf())
        self.assertFalse(gr_translator.is_cached(CODE, self.dir))
        self.site(http_error(500))  # not needed: the original is here
        self.run_gr()
        self.assertEqual(self.translated, [f"{CODE}.pdf"])
        self.assertTrue((self.dir / f"original_{CODE}_page_1.png").read_bytes().startswith(b"\x89PNG"))

    def test_a_picture_from_before_the_download_is_made_again(self):
        self.site(pdf())
        self.run_gr()
        picture = self.dir / f"original_{CODE}_page_1.png"
        picture.write_bytes(b"the sample's page 1")
        old = (self.dir / f"{CODE}.pdf").stat().st_mtime - 60
        os.utime(picture, (old, old))
        self.assertTrue(gr_translator.is_cached(CODE, self.dir))
        self.run_gr()
        self.assertTrue(picture.read_bytes().startswith(b"\x89PNG"))
        self.assertEqual(self.translated, [f"{CODE}.pdf"], "the translation itself was right")

    def test_a_run_that_breaks_off_leaves_nothing_to_serve(self):
        self.site(pdf())
        with mock.patch.object(gr_translator.GRTranslator, "translate_gr_file", side_effect=RuntimeError("Gemini")):
            with self.assertRaises(RuntimeError):
                self.run_gr()
        self.assertFalse(gr_translator.is_cached(CODE, self.dir))
        self.run_gr()
        self.assertTrue(gr_translator.is_cached(CODE, self.dir))

    def ask(self, **body):
        """POST /translate, without a socket: (status, answer)."""
        got = []
        handler = SimpleNamespace(_read_json=lambda: body, _json=lambda status, data: got.append((status, data)),
                                  _translated=server.Handler._translated)
        with mock.patch.object(server, "OUTPUT_DIR", self.dir):
            server.Handler._translate(handler)
        return got[0]

    def test_over_http(self):
        self.site(pdf())
        for bad in ("123", "x" + CODE, CODE + "1", "२०२६१२०७११५३१८३११६"):
            self.assertEqual(self.ask(gr_code=bad)[0], 400, bad)
        self.assertEqual(self.ask(gr_code=CODE, cached_only=True)[0], 404)
        self.assertEqual(self.translated, [], "asking whether it is translated never translates")
        with mock.patch.object(server, "_translating", threading.BoundedSemaphore(1)):
            server._translating.acquire()
            self.assertEqual(self.ask(gr_code=CODE)[0], 429)
            server._translating.release()
            status, data = self.ask(gr_code=CODE)
            self.assertEqual((status, data["translated_pdf"]), (200, f"translated_{CODE}.pdf"))
            server._translating.acquire()
            self.assertEqual(self.ask(gr_code=CODE, cached_only=True)[0], 200, "a finished one needs no turn")
        self.site(http_error(404))
        self.assertEqual(self.ask(gr_code="202612071153183999")[0], 404)
        self.site(TimeoutError())
        self.assertEqual(self.ask(gr_code="202612071153183999")[0], 503)


if __name__ == "__main__":
    unittest.main()
