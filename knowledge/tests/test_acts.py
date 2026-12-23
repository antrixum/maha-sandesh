"""Acts split by section (M.06)."""
import unittest

import setup_env  # noqa: F401
import acts  # noqa: E402
import extract  # noqa: E402

CONTENTS = "THE TEST ACT\n1.\nShort title.\n2.\nDefinitions.\n63.\nMatters to be provided for.\n"
ACT = """An Act to test the splitter.
It is hereby enacted as follows :-
1. Short title.— (1) This Act may be called the Test Act.
2. Definitions.— In this Act,—
(1) "City" means the city;
(2) "tree" means a tree.
3. Constitution.— There shall be a Corporation.
1. Ins. by Mah. 10 of 1953, s. 4.
4. Authorities.— The authorities are these.
5. Term.— Five years.
5A. Reservation of seats.— Seats shall be reserved.
6. Resignation of office. A councillor may resign.
7. Vacancy.— A vacancy shall be filled.
SCHEDULE A
1. Forms.— Use the form."""


class Acts(unittest.TestCase):
    def test_a_passage_names_its_section_and_page(self):
        parts = acts.split([(1, CONTENTS), (2, ACT)])
        sections = [p.section for p in parts]
        self.assertIn("Section 2: Definitions", sections)
        self.assertIn("Section 5A: Reservation of seats", sections)
        self.assertTrue(all(p.page_from == 2 for p in parts), "the contents list is left out")

    def test_a_footnote_is_not_a_section_and_a_missing_dash_is_still_found(self):
        sections = [p.section for p in acts.split([(1, ACT)])]
        self.assertEqual(sum(s.startswith("Section 1") for s in sections), 1)
        self.assertIn("Section 6", sections)

    def test_a_schedule_has_its_own_name_and_rule_number(self):
        last = acts.split([(1, ACT)])[-1]
        self.assertEqual(last.section, "SCHEDULE A")

    def test_regulations_skip_the_contents_list(self):
        rules = [f"{a}.{b}" for a in range(1, 6) for b in range(1, 11)]
        contents = "\n".join(f"{n}\nTopic of {n}\n{i}" for i, n in enumerate(rules))
        body = "\n".join(f"{n} * #\nTopic of {n}\nThe rule says what to do." for n in rules)
        parts = acts.split([(1, contents), (2, body)])
        self.assertEqual(parts[0].section, "Regulation 1.1: Topic of 1.1")
        self.assertTrue(all(p.page_from == 2 for p in parts))

    def test_other_text_is_left_to_the_usual_splitter(self):
        self.assertEqual(acts.split([(1, "विषय: पाणीपुरवठा.\n\n१. पाणी द्यावे.")]), [])

    def test_a_long_english_file_with_a_few_stray_symbols_keeps_its_own_text(self):
        page = "The owner of the building shall apply for the permission of the authority and the fee shall be paid. " * 30
        self.assertTrue(extract.judge_text_layer([page] * 60 + ["\ufffd" * 9])[0])
        self.assertFalse(extract.judge_text_layer([page, "\ufffd" * 9])[0])


if __name__ == "__main__":
    unittest.main()
