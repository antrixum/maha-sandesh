"""Full text (C.04). Run from knowledge/:  python -m unittest discover tests   (no network, no keys)"""
import hashlib
import io
import tempfile
import unittest
from types import SimpleNamespace
import urllib.error
from pathlib import Path
from unittest.mock import patch

import setup_env  # noqa: F401
import fitz  # noqa: E402

import extract  # noqa: E402

# A correct GR text layer: several words with the vowel sign ि.
GOOD_MARATHI = (
    "महाराष्ट्र शासन ग्रामविकास विभाग शासन निर्णय क्रमांक: संकीर्ण-2026/प्र.क्र.12 दिनांक: 16 डिसेंबर, 2026. "
    "प्रस्तावना: जिल्हा परिषदांना वित्त विभागाच्या मान्यतेने निधी वितरीत करण्याचा विषय शासनाच्या विचाराधीन होता. "
    "जिल्हा विकास अधिकारी यांना सुविधा देण्यात येत आहे, किंवा विहित पद्धतीने निवड करावी. " * 3
)
# The same kind of text from a Word font with a broken map (seen in real GRs).
BROKEN_MARATHI = (
    "महाराष्ट्र शासन सांस्कृजतक कायय जवभाग शासन जनर्य क्र. संकीर्य 8226/प्र.क्र.413 जदनांक : 21 जडसेंबर. "
    "उपजनर्ददष्ट्ट 1 अन्वये खचास जवत्तीय मान्यता देण्याबाबत शासन हनणषय क्रमाांक प्रस्तावना मंत्रालय. " * 3
)
LATIN_MOJIBAKE = "महाराÍĘ शासन मिहला व बाल िवकास िवभाग शासन िनण«य Ďमांकः मबािव 2026/Ģ.Ď.181 आȌथक वषɕमÁये " * 3
# Kruti Dev-style fonts: Marathi typed as Latin letters ("शासन निर्णय" is "'kklu fu.kZ;").
OLD_FONT = "'kklu fu.kZ; dzekad % ladh.kZ&2010@iz-dz-12 fnukad % 16 fMlsacj ;k ;kstusP;k vf/kdkjh ea=ky; eqacbZ " * 3
ENGLISH = "The Government of Maharashtra is pleased to sanction the funds for the scheme under the rules of the department. " * 3


def make_pdf(*pages: str) -> bytes:
    """A PDF with one page per string; '' gives a blank page. Latin text only (base fonts)."""
    pdf = fitz.open()
    for text in pages:
        page = pdf.new_page()
        if text:
            page.insert_textbox(fitz.Rect(40, 40, 560, 800), text, fontsize=10)
    return pdf.tobytes()


class TextLayerCheck(unittest.TestCase):
    def test_good_marathi_is_used(self):
        usable, why = extract.judge_text_layer([GOOD_MARATHI])
        self.assertTrue(usable, why)

    def test_broken_font_marathi_goes_to_ocr(self):
        usable, why = extract.judge_text_layer([BROKEN_MARATHI])
        self.assertFalse(usable)
        self.assertIn("broken font", why)

    def test_latin_letters_inside_marathi_go_to_ocr(self):
        self.assertFalse(extract.judge_text_layer([LATIN_MOJIBAKE])[0])

    def test_old_latin_font_goes_to_ocr(self):
        usable, why = extract.judge_text_layer([OLD_FONT])
        self.assertFalse(usable)
        self.assertIn("not English", why)

    def test_english_is_used(self):
        self.assertTrue(extract.judge_text_layer([ENGLISH])[0])

    def test_no_text_goes_to_ocr(self):
        usable, why = extract.judge_text_layer(["", "  12 ", ""])
        self.assertFalse(usable)
        self.assertIn("scanned", why)

    def test_doubled_vowel_sign_counts_as_broken(self):
        self.assertFalse(extract.judge_text_layer([GOOD_MARATHI + " क्रमाांक" * 10])[0])


class Clean(unittest.TestCase):
    def test_removes_the_space_before_a_vowel_sign(self):
        self.assertEqual(extract.clean("दिन ांक क्रम ांक म ुंबई"), "दिनांक क्रमांक मुंबई")

    def test_removes_code_fences_and_extra_blank_lines(self):
        self.assertEqual(extract.clean("```text\nएक\n\n\n\nदोन  \n```"), "एक\n\nदोन")

    def test_normalizes_to_nfc(self):
        self.assertEqual(extract.clean("न\u093c"), "\u0929")  # न + nukta = ऩ


class Download(unittest.TestCase):
    def test_gr_urls_put_the_saved_link_first_without_repeats(self):
        saved = "https://gr.maharashtra.gov.in/Site/Upload/Government%20Resolutions/English/1.pdf"
        urls = extract.gr_pdf_urls("1", saved)
        self.assertEqual(urls[0], saved)
        self.assertEqual(len(urls), 2)
        self.assertTrue(urls[1].endswith("/Marathi/1.pdf"))

    def test_tries_each_url_until_one_gives_a_pdf(self):
        pdf = make_pdf("x")

        def fake_open(request, timeout):
            if request.full_url.endswith("a"):
                raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)
            return io.BytesIO(b"<html>error page</html>" if request.full_url.endswith("b") else pdf)

        with patch("urllib.request.urlopen", side_effect=fake_open):
            data, url = extract.download(["https://x/a", "https://x/b", "https://x/c"])
        self.assertEqual((data, url), (pdf, "https://x/c"))

    def test_says_why_every_url_failed(self):
        with patch("urllib.request.urlopen", side_effect=lambda r, timeout: io.BytesIO(b"nope")):
            with self.assertRaises(extract.ExtractError) as caught:
                extract.download(["https://x/a"])
        self.assertIn("not a PDF", str(caught.exception))

    def test_keeps_one_copy_named_after_the_document(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(extract, "STORAGE_DIR", folder):
            path, checksum = extract.keep_original(b"%PDF-1", "maharashtra-gr", "2026/12 1")
            again = extract.keep_original(b"%PDF-1", "maharashtra-gr", "2026/12 1")
            self.assertRegex(path, r"^maharashtra-gr/2026_12_1-[0-9a-f]{8}\.pdf$")
            self.assertNotEqual(path, extract.keep_original(b"%PDF-1", "maharashtra-gr", "2026_12/1")[0], "another number, another file")
            self.assertEqual(extract.keep_original(b"%PDF-1", "maharashtra-gr", "202612161845497922")[0], "maharashtra-gr/202612161845497922.pdf")
            self.assertEqual(checksum, hashlib.sha256(b"%PDF-1").hexdigest())
            self.assertEqual(again, (path, checksum))
            self.assertEqual(Path(folder, path).read_bytes(), b"%PDF-1")


class Extract(unittest.TestCase):
    def test_a_good_text_layer_needs_no_ocr(self):
        with patch.object(extract, "ocr_page") as ocr:
            pages, why = extract.extract(make_pdf(ENGLISH, ENGLISH))
        ocr.assert_not_called()
        self.assertEqual([(p.no, p.method) for p in pages], [(1, "text"), (2, "text")])
        self.assertIn("Maharashtra", pages[1].text)
        self.assertEqual(why, "English")

    def test_ocr_reads_each_page_and_keeps_page_numbers(self):
        calls = []

        def fake_ocr(image, ref=None):
            calls.append(ref)
            return f"पान {len(calls)}"

        with patch.object(extract, "ocr_page", side_effect=fake_ocr):
            pages, why = extract.extract(make_pdf(OLD_FONT, "", OLD_FONT), ref="doc-1")
        self.assertEqual([(p.no, p.method, p.text) for p in pages], [(1, "ocr", "पान 1"), (2, "ocr", ""), (3, "ocr", "पान 2")])
        self.assertEqual(calls, ["doc-1", "doc-1"])  # the blank page is not sent
        self.assertIn("not English", why)

    def test_force_ocr(self):
        with patch.object(extract, "ocr_page", return_value="ok") as ocr:
            pages, why = extract.extract(make_pdf(ENGLISH), force_ocr=True)
        ocr.assert_called_once()
        self.assertEqual((pages[0].method, why), ("ocr", "OCR forced"))

    def test_unreadable_files_are_refused(self):
        with self.assertRaises(extract.ExtractError):
            extract.extract(b"%PDF-1.4 not really")
        with self.assertRaises(extract.ExtractError):
            extract.extract(b"")


class MixedDocuments(unittest.TestCase):
    """A scanned page inside a document with its own text; a page Gemini refuses."""

    @staticmethod
    def document(pages: int, scanned: set[int], text: bool = True) -> bytes:
        picture = fitz.Pixmap(fitz.csGRAY, fitz.IRect(0, 0, 50, 50))
        picture.clear_with(90)
        pdf = fitz.open()
        for n in range(1, pages + 1):
            page = pdf.new_page()
            if n in scanned:
                page.insert_text((400, 30), "UDCPR-2020")
                page.insert_image(fitz.Rect(50, 50, 500, 700), pixmap=picture)
            elif text:
                page.insert_textbox(fitz.Rect(50, 50, 550, 800), "The owner of the land shall apply to the authority for the permission. " * 12)
        return pdf.tobytes()

    def test_only_the_scanned_page_goes_to_ocr(self):
        with patch.object(extract, "ocr_page", return_value="scanned letter") as ocr:
            pages, _ = extract.extract(self.document(4, {3}))
        self.assertEqual(ocr.call_count, 1)
        self.assertEqual([p.method for p in pages], ["text", "text", "ocr", "text"])
        self.assertEqual(pages[2].text, "scanned letter")
        self.assertIn("The owner", pages[0].text)

    def test_one_refused_page_does_not_fail_a_long_document(self):
        calls = []

        def ocr(image, ref=None):
            calls.append(1)
            if len(calls) == 1:
                raise extract.PageRefused("RECITATION")
            return "text of a page"
        with patch.object(extract, "ocr_page", side_effect=ocr), patch.object(extract, "OCR_PARALLEL", 1):
            pages, why = extract.extract(self.document(12, set(range(1, 13)), text=False))
        self.assertEqual(sum(not p.text for p in pages), 1)
        self.assertIn("could not be read: page 1", why)

    def test_many_refused_pages_fail_it(self):
        with patch.object(extract, "ocr_page", side_effect=extract.PageRefused("RECITATION")), self.assertRaises(extract.ExtractError):
            extract.extract(self.document(12, set(range(1, 13)), text=False))


class PageImages(unittest.TestCase):
    def test_a_huge_page_is_drawn_small_enough_to_send(self):
        pdf = fitz.open()
        pdf.new_page(width=3036, height=4564).insert_text((100, 200), "A scan that says it is a metre wide", fontsize=60)
        drawn = fitz.Pixmap(extract.page_image(pdf, 0))
        self.assertLessEqual(max(drawn.width, drawn.height), extract.MAX_SIDE_PX + 1)

    def test_an_a4_page_keeps_its_resolution(self):
        pdf = fitz.open()
        pdf.new_page(width=595, height=842)
        self.assertAlmostEqual(fitz.Pixmap(extract.page_image(pdf, 0)).height, 842 * extract.OCR_DPI / 72, delta=2)

    def test_an_image_too_big_as_png_is_sent_as_jpeg(self):
        pdf = fitz.open()
        pdf.new_page()
        with patch.object(extract, "MAX_IMAGE_BYTES", 10):
            self.assertTrue(extract.page_image(pdf, 0).startswith(b"\xff\xd8"))


class OcrLoops(unittest.TestCase):
    """A page whose OCR repeats itself to the output limit (C.09)."""

    def reply(self, text, reason):
        return SimpleNamespace(text=text, candidates=[SimpleNamespace(finish_reason=reason)]), None

    def test_retries_then_keeps_the_text_before_the_loop(self):
        looped = "शासन निर्णय क्रमांक: १\n| अ | ब |\n" + "-" * 5000
        with patch("ai.generate", side_effect=[self.reply(looped, "MAX_TOKENS")] * 2) as gen:
            text = extract.ocr_page(b"png", ref="gr")
        self.assertEqual(gen.call_count, 2)
        self.assertIn("शासन निर्णय", text)
        self.assertNotIn("-----", text)

    def test_second_try_that_finishes_is_used(self):
        with patch("ai.generate", side_effect=[self.reply("x" * 9000, "MAX_TOKENS"), self.reply("पूर्ण पान", "STOP")]):
            self.assertEqual(extract.ocr_page(b"png"), "पूर्ण पान")

    def test_cut_off_without_a_loop_still_fails(self):
        prose = " ".join(f"वाक्य {n}" for n in range(3000))
        with patch("ai.generate", side_effect=[self.reply(prose, "MAX_TOKENS")] * 2):
            with self.assertRaises(extract.ExtractError):
                extract.ocr_page(b"png")

    def test_without_loop(self):
        self.assertIsNone(extract.without_loop("साधा मजकूर"))
        self.assertEqual(extract.without_loop("मजकूर " + "ab" * 100), "मजकूर")
        rows = ("|" + "-" * 70 + "|" + "-" * 60 + "|\n") * 900  # what page 2 of 202612101055364420 did
        self.assertEqual(extract.without_loop("तक्ता\n" + rows), "तक्ता")


if __name__ == "__main__":
    unittest.main()
