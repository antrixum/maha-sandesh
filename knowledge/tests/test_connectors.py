"""PMC connector (M.05): what is listed, left out and kept, from entries as PMC's API gives them."""
import unittest
from collections import Counter
from datetime import date
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

import setup_env  # noqa: F401
import connectors  # noqa: E402
import graph  # noqa: E402
from connectors import pmc  # noqa: E402

FILE = "https://webadmin.pmc.gov.in/sites/default/files/2026-12/a b.pdf"
SETTINGS = {"knowledge.pmc_departments": ["pmc/water"], "knowledge.pmc_since": "2025-01-01"}


def node(nid: int, title: str, department="Water Supply Department", day="22 December 2026", file=FILE, **more) -> dict:
    return {"nid": str(nid), "title": title, "department": department, "display_date": day, "file": file, "changed": "2026-12-22 18:50:02", **more}


class Pmc(unittest.TestCase):
    def setUp(self):
        names = {"water supply": "pmc/water", "health": "pmc/health"}
        for target, value in (("pipeline.setting", lambda key, default=None: SETTINGS.get(key, default)),
                              ("graph.department_ids", lambda org: names), ("time.sleep", lambda s: None)):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def read(self, function, nodes: list[dict]):
        with patch("connectors.pmc.listing", lambda kind, skipped=None: iter(nodes)):
            out = function()
            return list(out.items), dict(out.skipped)

    def test_a_circular_keeps_its_department_date_and_marathi_title(self):
        [item], skipped = self.read(pmc.circulars, [node(7, "Water cut on Thursday", title_mr="गुरुवारी पाणीपुरवठा बंद")])
        self.assertEqual((item.external_id, item.title, item.title_en), ("PMC-7", "गुरुवारी पाणीपुरवठा बंद", "Water cut on Thursday"))
        self.assertEqual(item.published_at, date(2026, 12, 22))
        self.assertEqual(item.nodes, [("pmc", "issued_by"), ("pmc/water", "issued_by")])
        self.assertIn("a%20b.pdf", item.url)
        self.assertEqual(skipped, {})

    def test_what_is_left_out_is_counted(self):
        items, skipped = self.read(pmc.circulars, [
            node(1, "Regarding temporary promotion to the post of Clerk"), node(2, "Vaccination drive", department="Health Department"),
            node(3, "No file", file=None), node(4, "Somebody else's file", file="https://example.com/a.pdf"), node(5, "Old", day="1 March 2025"),
            node(6, "Older", day="1 March 2024"), node(8, "After the older one", day="1 February 2024")])
        self.assertEqual([i.external_id for i in items], ["PMC-5"])
        self.assertEqual(skipped, {"about individual employees": 1, "other departments": 1, "no PDF": 2, "older than the start date": 1})

    def test_staffing_titles(self):
        for title in ("Final seniority list of Assistant Teachers", "Amended order regarding the transfer and posting of Senior Clerks",
                      "Regarding the operational arrangements for the Head of the Sewerage Department", "श्री. पाटील यांना पदोन्नती देणेबाबत"):
            self.assertTrue(pmc.is_staffing(title), title)
        for title in ("Regarding the operational arrangements of the Encroachment and Unauthorized Construction Removal Department",
                      "Office Order regarding a separate Development Plan Cell", "Water cut in Kothrud", "अनधिकृत नळजोड नियमित करणे"):
            self.assertFalse(pmc.is_staffing(title), title)

    def test_old_routine_lists_are_left_out_but_old_project_reports_are_kept(self):
        items, skipped = self.read(pmc.reports, [node(1, "BUDGET 2012 - 2013", day="7 June 2022"), node(2, "Detailed Project Report", day="25 April 2017")])
        self.assertEqual([i.external_id for i in items], ["PMC-2"])
        self.assertEqual(skipped, {"old routine lists": 1})

    def test_an_agenda_is_not_called_a_decision(self):
        items, _ = self.read(pmc.decisions, [node(1, "Standing Committee Agenda", department="Standing Committee"), node(2, "Resolution 45", department="General Body")])
        self.assertEqual([i.doc_type for i in items], ["agenda", "decision"])

    def test_the_listing_stops_when_a_page_repeats(self):
        page = {"meta": {"total_pages": 9}, "data": {"nodes": [node(1, "One")]}}
        with patch("connectors.pmc.get_json", lambda path, **_: page):
            self.assertEqual(len(list(pmc.listing("circular"))), 1)

    def test_an_entry_that_hangs_the_site_is_left_out_alone(self):
        def get(path, **_):
            asked = parse_qs(urlsplit(path).query)
            page, size = int(asked["page_no"][0]), int(asked["limit"][0])
            numbers = range((page - 1) * size + 1, min(page * size, 100) + 1)
            if 57 in numbers:
                raise TimeoutError
            return {"meta": {"total_pages": -(-100 // size)}, "data": {"nodes": [node(n, f"No {n}") for n in numbers]}}
        skipped = Counter()
        with patch("connectors.pmc.get_json", get):
            found = [int(n["nid"]) for n in pmc.listing("circular", skipped)]
        self.assertEqual(found, [n for n in range(1, 101) if n != 57])
        self.assertEqual(skipped, {"the site did not answer": 1})

    def test_a_site_that_is_down_fails_the_check(self):
        with patch("connectors.pmc.get_json", side_effect=TimeoutError), self.assertRaises(TimeoutError):
            list(pmc.listing("circular"))

    def test_a_page_keeps_its_tables_readable(self):
        text = pmc.page_text("<p>Funding</p><table><tr><th>Source</th><th>Share</th></tr><tr><td><p>PMC</p></td><td>30%</td></tr></table><script>x()</script>")
        self.assertEqual(text, "Funding\n\nSource | Share\nPMC | 30%")


class Checks(unittest.TestCase):
    """run_check: what the admin page's switch and Check now rely on (M.08b)."""

    def setUp(self):
        self.recorded, self.saved = [], []
        for target, value in (("graph.ensure_loaded", lambda: None),
                              ("connectors.record", lambda source, result, failed=False: self.recorded.append((result, failed))),
                              ("connectors.save", lambda source, item: self.saved.append(item) or "new")):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_check(self, enabled: bool, listing):
        db_rows = MagicMock()
        db_rows.return_value.__enter__.return_value.execute.return_value = [("PMC-1",)]
        with patch("connectors.is_enabled", lambda s: enabled), patch.dict(connectors.SOURCES, {"pmc-law": listing}), patch("db.connection", db_rows):
            return connectors.run_check("pmc-law")

    @staticmethod
    def two():
        items = [connectors.Item(f"PMC-{n}", "T", "act", "https://x") for n in (1, 2)]
        return connectors.Listing(items, connectors.Counter({"no PDF": 1}))

    def test_a_source_that_is_off_is_only_counted(self):
        self.assertEqual(self.run_check(False, self.two), 0)
        self.assertEqual(self.saved, [])
        result, failed = self.recorded[0]
        self.assertEqual((result["dry_run"], result["found"], result["new"], result["same"], result["skipped"], failed), (True, 2, 1, 1, {"no PDF": 1}, False))

    def test_a_source_that_is_on_queues_its_documents(self):
        self.assertEqual(self.run_check(True, self.two), 2)
        self.assertEqual(len(self.saved), 2)
        self.assertFalse(self.recorded[0][0]["dry_run"])

    def test_a_failed_check_is_recorded_and_can_be_run_again(self):
        def broken():
            raise ValueError("layout changed")
        self.assertEqual(self.run_check(True, broken), 0)
        self.assertEqual(self.recorded[0], ({"error": "ValueError: layout changed", "dry_run": False}, True))
        self.assertEqual(connectors.checking(), set())


class Names(unittest.TestCase):
    def test_department_names_match_with_or_without_the_word_department(self):
        self.assertEqual(graph._name_key("Water Supply Department"), graph._name_key("water  supply"))
        self.assertEqual(graph._name_key("पाणीपुरवठा विभाग"), "पाणीपुरवठा")


if __name__ == "__main__":
    unittest.main()
