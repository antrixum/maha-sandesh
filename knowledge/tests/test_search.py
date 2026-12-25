"""Search (C.10) with Gemini, Qdrant and Postgres stubbed: how results are ordered and grouped."""
import json
import unittest
from datetime import date
from types import SimpleNamespace as NS
from unittest.mock import patch

import setup_env  # noqa: F401
import ai  # noqa: E402
import index  # noqa: E402
import search  # noqa: E402

GR_A, GR_B, GR_C = "202612161845497922", "202612181505055725", "202612211307323249"


def row(n: int, gr: str, text: str, departments=(22,)) -> dict:
    return {"id": f"p{n}", "text": text, "page_from": 1, "page_to": 1, "section": "निर्णय", "para": None, "chunk_no": n,
            "doc_id": f"d-{gr}", "external_id": gr, "title": f"शीर्षक {gr}", "title_en": None, "url": None,
            "published_at": date(2026, 12, 18), "departments": list(departments)}


ROWS = [row(1, GR_A, "इन्सिनरेटर मशीन खरेदी"), row(2, GR_B, "मलनि:स्सारण प्रकल्प", (25,)),
        row(3, GR_A, "वसतिगृहे"), row(4, GR_C, "शिक्षण परिषद", (49,)), row(5, GR_B, "स्वहिस्सा", (25,))]


class Rules(unittest.TestCase):
    def test_language(self):
        self.assertEqual(search.language("सॅनिटरी नॅपकिन मशीन कोणत्या GR मध्ये?"), "mr")
        self.assertEqual(search.language("Which GR approved incinerators?"), "en")

    def test_gr_numbers_in_either_digit_script(self):
        self.assertEqual(search.gr_numbers("GR २०२६१२१६१८४५४९७९२२ and 202612181505055725"), [GR_A, GR_B])
        self.assertEqual(search.gr_numbers("phone 9876543210"), [])


class Search(unittest.TestCase):
    def setUp(self):
        self.understood = {"departments": [], "district": None, "published_from": None, "published_to": None, "marathi": "प्रश्न"}
        self.scores = {1: 3, 2: 0, 3: 2, 4: 1, 5: 1}
        self.searched = {}
        self.searches = []
        self.fail = set()

        def generate(prompt, *, purpose, **kw):
            if purpose in self.fail:
                raise RuntimeError("quota")
            if purpose == "understand":
                return NS(text=json.dumps(self.understood)), None
            count = prompt.count("\n[")
            return NS(text=json.dumps([{"n": n, "score": self.scores.get(n, 0)} for n in range(1, count + 2)])), None

        def find(**kw):
            self.searches.append(kw)
            if kw["filters"].build() is None:  # the search over everything
                self.searched = kw
            return [index.Hit(r["id"], 1.0, {}) for r in ROWS]

        def rows(where, params):
            if "external_id" in where:
                return [r for r in sorted(ROWS, key=lambda r: r["chunk_no"]) if r["external_id"] in params[0]]
            return [r for r in ROWS if r["id"] in params[0]]

        for target, value in (("ai.generate", generate), ("index.search", find), ("search._rows", rows),
                              ("embedding.question", lambda text: [0.1, 0.2])):
            patcher = patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_the_cost_of_every_part_is_counted(self):
        self.understood["parts"] = [{"question": "Incinerators?", "marathi": "इन्सिनरेटर"}, {"question": "Sewerage?", "marathi": "मलनि:स्सारण"}]
        seen = []
        real = search.rerank
        with patch("search.rerank", lambda *a, **kw: seen.append(ai._tally.get()) or real(*a, **kw)), ai.track("chat:x") as tally:
            search.search("Incinerators and sewerage?")
        self.assertEqual(seen, [tally, tally])

    def test_without_embeddings_it_searches_by_keywords(self):
        with patch("embedding.question", side_effect=RuntimeError("quota")):
            out = search.search("Incinerators?")
        self.assertIsNone(self.searched["vector"])
        self.assertTrue(out["results"])

    def test_two_named_grs_both_have_passages(self):
        many = [{**ROWS[0], "id": f"a{n}", "chunk_no": n} for n in range(30)] + [ROWS[1], ROWS[4]]
        with patch("search._rows", lambda where, params: [r for r in many if r["external_id"] in params[0]] if "external_id" in where else []):
            rows = search.candidates("Compare them", search.Understood(lang="en", gr_numbers=[GR_A, GR_B]))
        self.assertEqual([sum(r["external_id"] == gr for r in rows) for gr in (GR_A, GR_B)], [6, 2])

    def test_an_unreadable_department_does_not_stop_the_search(self):
        with patch("graph.department_node", side_effect=RuntimeError("Postgres is away")):
            self.assertIsNone(search.asker({"unit": "pmc/water"}))

    def grs(self, out):
        return [r["gr_number"] for r in out["results"]]

    def test_ranked_by_rerank_score_and_grouped_by_gr(self):
        out = search.search("Which GR approved incinerators for girls' hostels?")
        self.assertTrue(out["reranked"])
        self.assertEqual(self.grs(out), [GR_A, GR_C, GR_B])  # best passage scores 3, 1, 1 (C before B by search order)
        self.assertEqual([p["id"] for p in out["results"][0]["passages"]], ["p1", "p3"])
        self.assertEqual(self.searched["text"], "Which GR approved incinerators for girls' hostels? प्रश्न")  # Marathi words added

    def test_a_named_gr_always_comes_first(self):
        out = search.search(f"What does GR {GR_B} say?")
        self.assertEqual(out["results"][0]["gr_number"], GR_B)
        self.assertEqual(out["results"][0]["why"], "gr number")

    def test_the_department_asked_about_breaks_ties(self):
        self.understood["departments"] = [25]
        out = search.search("sewerage projects")
        self.assertEqual(self.grs(out)[:3], [GR_A, GR_B, GR_C])  # B (dept 25) before C at equal score 1

    def test_dates_add_candidates_and_never_filter_the_rest(self):
        self.understood.update(published_from="2026-12-01", published_to="2026-12-31", departments=[25])
        search.search("GRs from December")
        self.assertTrue(self.searched, "one search is over everything")
        dated = [s["filters"] for s in self.searches if s["filters"].published_from]
        self.assertEqual([(f.published_from, f.published_to) for f in dated], [(date(2026, 12, 1), date(2026, 12, 31))])
        self.assertFalse([s for s in self.searches if s["filters"].departments])

    def test_every_kind_of_source_has_its_own_places(self):
        search.search("tree cutting")
        kinds = {tuple(s["filters"].doc_types) for s in self.searches if s["filters"].doc_types}
        self.assertEqual(kinds, {types for types, _ in search.KINDS.values()})

    def test_parts_are_searched_by_themselves_and_take_turns(self):
        self.understood["parts"] = [{"question": "first?", "marathi": "एक"}, {"question": "second?", "marathi": "दोन"}]
        out = search.search("first and second?")
        self.assertEqual({s["text"] for s in self.searches}, {"first? एक", "second? दोन"})
        self.assertEqual(len(self.grs(out)), 3)

    def test_taking_turns(self):
        a, b, c = ({"id": x, "doc_id": x} for x in "abc")
        ordered = search._take_turns([[(a, 3.0), (b, 3.0)], [(c, 3.0), (a, 1.0)]])
        self.assertEqual([r["id"] for r, _ in ordered], ["a", "c", "b"])

    def test_without_gemini_search_still_answers_in_search_order(self):
        self.fail = {"understand", "rerank"}
        out = search.search("incinerators")
        self.assertFalse(out["reranked"])
        self.assertEqual(self.grs(out), [GR_A, GR_B, GR_C])
        self.assertIn("Not understood", out["understood"]["note"])

    def test_a_scope_filters_every_search_and_keeps_the_organisations_laws(self):
        search.search("connection fee", scope="pmc/water")
        for s in self.searches:
            law = s["filters"].doc_types == list(search.KINDS["law"][0])
            self.assertEqual(s["filters"].nodes, ["pmc"] if law else ["pmc/water"])

    def test_the_askers_department_comes_first_among_equals_only_when_none_is_named(self):
        self.scores = {1: 1, 2: 1, 3: 1, 4: 1, 5: 1}
        me = {"unit": "state/49"}
        self.assertEqual(self.grs(search.search("latest orders"))[0], GR_A)
        out = search.search("latest orders", profile=me)
        self.assertEqual(self.grs(out)[0], GR_C)
        self.assertEqual(out["personal"]["unit"], "state/49")
        self.assertEqual({r["gr_number"] for r in out["results"]}, {GR_A, GR_B, GR_C})  # nothing is hidden
        self.understood["names_department"] = True
        named = search.search("latest orders of Urban Development", profile=me)
        self.assertEqual(self.grs(named)[0], GR_A)
        self.assertIsNone(named["personal"])

    def test_one_good_match_of_the_askers_department_is_kept(self):
        r = [{"doc_id": x, "mine": x == "d"} for x in "abcd"]
        kept = search._keep_mine([(x, 3.0) for x in r[:3]] + [(r[3], 2.0)], 3)
        self.assertEqual([x["doc_id"] for x, _ in kept], ["a", "b", "d", "c"])
        poor = [(x, 3.0) for x in r[:3]] + [(r[3], 1.0)]
        self.assertEqual(search._keep_mine(poor, 3), poor)  # not a match that only shares the topic

    def test_limit(self):
        self.assertEqual(len(search.search("anything", limit=2)["results"]), 2)


if __name__ == "__main__":
    unittest.main()
