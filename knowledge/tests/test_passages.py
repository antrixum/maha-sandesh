"""Passages (C.05). Run from knowledge/:  python -m unittest discover tests"""
import unittest

import setup_env  # noqa: F401
import passages  # noqa: E402

HEADER = "शासन निर्णय क्रमांक: संकीर्ण-२०२६/प्र.क्र.१२/का-४"
LONG = "सदर योजनेची अंमलबजावणी जिल्हा परिषदेमार्फत करण्यात येईल आणि त्याचा अहवाल शासनास सादर करावा. "

PAGE_1 = f"""ग्रामपंचायतींना निधी वितरीत करण्याबाबत.

महाराष्ट्र शासन
ग्रामविकास विभाग
{HEADER}
मंत्रालय, मुंबई - ४०० ०३२.
दिनांक: १६ डिसेंबर, २०२६.

वाचा:
१. वित्त विभाग, शासन परिपत्रक क्र. अर्थसं-२०२६, दि. ०९.०४.२०२६.
२. ग्रामविकास विभाग, शासन निर्णय दि. ०६.०४.२०२६.

प्रस्तावना:
{LONG * 4}

शासन निर्णय:
१. सन २०२६-२७ मध्ये ग्रामपंचायतींना निधी वितरीत करण्यास मान्यता देण्यात येत आहे.
{LONG * 6}
२. खर्च खालील लेखाशीर्षाखाली करावा.
पृष्ठ ३ पैकी १"""

PAGE_2 = f"""{HEADER}
अ) निधी वितरण :-
१. निधी दोन हप्त्यात वितरीत करावा.
२. दुसरा हप्ता उपयोगिता प्रमाणपत्रानंतर द्यावा.
ब) अहवाल :-
१. जिल्हा परिषदेने तिमाही अहवाल द्यावा.
३. सदर शासन निर्णय महाराष्ट्र शासनाच्या संकेतस्थळावर उपलब्ध आहे.
Digitally signed by RAMESH PATIL
DN: c=IN, o=GOVERNMENT OF MAHARASHTRA,
ou=Rural Development Department,
2.5.4.20=AC6AD822D2C6EE70EFCA143C9AD0C
Date: 2026.12.16
17:52:34 +05'30'
प्रति,
१. मा. राज्यपाल यांचे सचिव, राजभवन, मुंबई.
२. निवड नस्ती.
पृष्ठ ३ पैकी २"""

PAGE_3 = HEADER + "\nपरिशिष्ट-अ\nजिल्हानिहाय निधी\nअ.क्र. | जिल्हा | रक्कम\n" + "\n".join(
    f"{n} | जिल्हा क्रमांक {n} मधील ग्रामपंचायती | {n * 1000}" for n in range(1, 60)) + "\nपृष्ठ ३ पैकी ३"


def split(*pages):
    return passages.split(list(enumerate(pages, start=1)))


class Sections(unittest.TestCase):
    def setUp(self):
        self.result = split(PAGE_1, PAGE_2, PAGE_3)

    def test_sections_in_order(self):
        order = []
        for p in self.result:
            if not order or order[-1] != p.section:
                order.append(p.section)
        self.assertEqual(order, ["शीर्षक", "संदर्भ", "प्रस्तावना", "निर्णय", "प्रत", "परिशिष्ट-अ"])

    def test_the_gr_number_line_is_not_a_heading(self):
        self.assertIn("संकीर्ण-२०२६/प्र.क्र.१२", self.result[0].text)
        self.assertEqual(self.result[0].section, "शीर्षक")

    def test_running_headers_footers_and_signature_stamps_are_dropped(self):
        body = "\n".join(p.text for p in self.result[1:])
        for gone in (HEADER, "पृष्ठ ३ पैकी", "Digitally", "DN:", "ou=", "2.5.4.20", "+05'30'"):
            self.assertNotIn(gone, body)

    def test_the_distribution_list_starts_cleanly(self):
        first = next(p for p in self.result if p.section == "प्रत")
        self.assertTrue(first.text.startswith("१. मा. राज्यपाल"), first.text[:20])

    def test_numbering_is_consecutive_and_text_is_kept(self):
        self.assertEqual([p.chunk_no for p in self.result], list(range(len(self.result))))
        self.assertIn("दुसरा हप्ता उपयोगिता प्रमाणपत्रानंतर द्यावा.", "\n".join(p.text for p in self.result))


class Pages(unittest.TestCase):
    def test_each_passage_knows_its_pages(self):
        result = split(PAGE_1, PAGE_2, PAGE_3)
        pages = {1: PAGE_1, 2: PAGE_2, 3: PAGE_3}
        for p in result:
            lines = [line for line in p.text.split("\n") if line.strip()]
            self.assertIn(lines[0], pages[p.page_from], p)
            self.assertIn(lines[-1], pages[p.page_to], p)
        decision = [p for p in result if p.section == "निर्णय"]
        self.assertEqual((decision[0].page_from, decision[-1].page_to), (1, 2))


class Clauses(unittest.TestCase):
    def test_lettered_parts_and_their_lists(self):
        names = passages._Clauses()
        self.assertEqual([names.name("१"), names.name("२"), names.lettered("अ"), names.name("१"), names.name("२"),
                          names.lettered("ब"), names.name("१"), names.name("३")],
                         ["१", "२", "२(अ)", "२(अ).१", "२(अ).२", "२(ब)", "२(ब).१", "३"])

    def test_a_list_inside_a_clause(self):
        names = passages._Clauses()
        self.assertEqual([names.name(x) for x in ("1", "2", "1", "2", "3", "3", "4")], ["1", "2", "2.1", "2.2", "2.3", "3", "4"])

    def test_passages_carry_the_clause_they_start_in(self):
        decision = [p for p in split(PAGE_1, PAGE_2) if p.section == "निर्णय"]
        self.assertEqual(decision[0].para, "१")


class Content(unittest.TestCase):
    """What looks like a header, a page number or a stamp but is part of the document (KNO-06)."""

    def text(self, *pages):
        return "\n".join(p.text for p in split(*pages))

    def test_totals_and_column_headings_on_every_page_are_kept(self):
        page = "जिल्हा | रक्कम\nपुणे | {a}\nनाशिक | {b}\nएकूण | {t}"
        text = self.text(*(page.format(a=n, b=n + 1, t=n * 1000) for n in (5, 7, 9)))
        for total in ("एकूण | 5000", "एकूण | 7000", "एकूण | 9000"):
            self.assertIn(total, text)
        self.assertEqual(text.count("जिल्हा | रक्कम"), 3)

    def test_a_total_that_is_not_in_a_table_is_kept(self):
        text = self.text(*(f"{LONG}\nएकूण मंजूर रक्कम रुपये {n}" for n in (5000, 7000, 9000)))
        for n in (5000, 7000, 9000):
            self.assertIn(f"रुपये {n}", text)

    def test_numbers_on_their_own_line_are_kept_and_page_numbers_are_not(self):
        cells = "Width of road\n25\nFee per metre\n500\nDeposit per metre of the road that is dug\n{n}"
        text = self.text(*(cells.format(n=n) for n in (11, 12, 13)))
        self.assertEqual((text.count("25"), text.count("500")), (3, 3))
        self.assertNotRegex(text, r"(?m)^1[123]$")  # pages 11 to 13 of a longer book

    def test_a_running_header_with_the_page_number_is_dropped(self):
        text = self.text(*(f"Development Control Regulations {n}\n{LONG} {n}" for n in (1, 2, 3)))
        self.assertNotIn("Development Control", text)

    def test_two_pages_that_start_alike_keep_their_text(self):
        self.assertEqual(self.text("Fees for a new licence\nRs 100.", "Fees for a new licence\nRs 200.").count("Fees for a new licence"), 2)

    def test_dates_reasons_and_numbers_away_from_a_signature_are_kept(self):
        lines = ["Date: 12/05/2026 is the last day to apply.", "Reason: the fund has lapsed.", "Location: Pune", "202612161845497922"]
        text = self.text("\n".join(lines))
        for line in lines:
            self.assertIn(line, text)
        far = "\n".join([lines[0], *["The officer shall act on it."] * 6, "Digitally signed by A B", "Reason: approved"])
        self.assertIn(lines[0], self.text(far))
        self.assertNotIn("Reason: approved", self.text(far))


class Sizes(unittest.TestCase):
    def test_a_paragraph_given_as_one_long_line_is_cut_at_sentence_ends(self):
        result = split("शासन निर्णय:\n" + LONG * 100)
        self.assertGreater(len(result), 5)
        self.assertTrue(all(len(p.text) <= passages.MAX_CHARS for p in result))
        self.assertTrue(all(p.text.endswith(".") for p in result))
        self.assertEqual(" ".join(" ".join(p.text.split()) for p in result), " ".join((LONG * 100).split()))

    def test_no_passage_is_too_long_and_short_ones_join_their_neighbour(self):
        result = split(PAGE_1, PAGE_2, PAGE_3)
        self.assertTrue(all(len(p.text) <= passages.MAX_CHARS + passages.MIN_CHARS for p in result))
        for a, b in zip(result, result[1:]):
            if a.section == b.section:
                self.assertGreaterEqual(len(a.text), passages.MIN_CHARS, a)

    def test_a_long_table_is_cut_between_rows_and_repeats_its_header(self):
        tables = [p for p in split(PAGE_3) if p.section == "परिशिष्ट-अ"]
        self.assertGreater(len(tables), 1)
        for p in tables:
            rows = [line for line in p.text.split("\n") if "|" in line]
            self.assertEqual(rows[0], "अ.क्र. | जिल्हा | रक्कम")
        all_rows = [line for p in tables for line in p.text.split("\n") if "|" in line and not line.startswith("अ.क्र.")]
        self.assertEqual(len(all_rows), 59)  # every row once

    def test_a_long_paragraph_is_cut_at_a_sentence_end(self):
        text = "\n".join(LONG.strip() for _ in range(40))
        result = split("शासन निर्णय:\n" + text)
        self.assertGreater(len(result), 1)
        for p in result:
            self.assertTrue(p.text.rstrip().endswith("."), p.text[-30:])


class Headings(unittest.TestCase):
    def test_words_that_only_start_like_a_heading_are_not_headings(self):
        for line in ("प्रतिनिधी यांची बैठक घेण्यात यावी", "आदेशानुसार कार्यवाही करावी", "शासन निर्णय क्र. संकीर्ण-२०२६"):
            self.assertIsNone(passages._heading(line), line)

    def test_headings_as_printed(self):
        cases = {"वाचा :-": "संदर्भ", "संदर्भ:": "संदर्भ", "प्रस्तावना :": "प्रस्तावना", "शासन निर्णय :-": "निर्णय",
                 "शासन परिपत्रक": "निर्णय", "प्रत,": "प्रत", "प्रति,": "प्रत", "NOTIFICATION": "अधिसूचना",
                 "विवरणपत्र “ब” (पुरुष)": "विवरणपत्र “ब” (पुरुष)", "Annexure II": "Annexure II"}
        for line, label in cases.items():
            self.assertEqual(passages._heading(line)[0], label, line)

    def test_text_after_a_heading_on_the_same_line_is_kept(self):
        self.assertEqual(passages._heading("वाचा :- १. वित्त विभाग परिपत्रक"), ("संदर्भ", "१. वित्त विभाग परिपत्रक"))

    def test_a_repeated_heading_starts_a_new_section(self):
        result = split("NOTIFICATION\n1. These rules may be called the Rules.\n" + "x " * 150,
                       "अधिसूचना\n१. या नियमांस नियम असे म्हणावे.\n" + "क " * 150)
        self.assertEqual([(p.section, p.page_from) for p in result], [("अधिसूचना", 1), ("अधिसूचना", 2)])


if __name__ == "__main__":
    unittest.main()
