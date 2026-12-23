"""Links between documents and departments or Acts (M.08): the rules, and what of the AI's reading is trusted."""
import json
import unittest
from types import SimpleNamespace as NS
from unittest.mock import patch

import setup_env  # noqa: F401
import links  # noqa: E402

DEPARTMENTS = {"pmc/water": {"id": "pmc/water", "name": "Water Supply", "name_mr": None, "duties": "Drinking water"},
               "pmc/road": {"id": "pmc/road", "name": "Road", "name_mr": None, "duties": "Roads"}}
GR = {"id": "d1", "external_id": "202612161321495525", "doc_type": "gr", "title": "पिण्याच्या पाण्याचा वापर", "title_en": None}
TEXT = "राज्यातील सर्व महानगरपालिका व नगरपरिषदा यांनी पिण्याच्या पाण्याचा वापर बांधकामासाठी होणार नाही याची काळजी घ्यावी."


def keys(text: str) -> list[str]:
    return list(links.cited([(1, text)]))


class Cited(unittest.TestCase):
    def test_marathi_sections_with_marathi_digits_and_letters(self):
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम, १९४९ च्या कलम ४५१(२) व (३) मधील"), ["mmc-1949", "mmc-1949/451"])
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम, १९४९ चे कलम ६० अ नुसार"), ["mmc-1949", "mmc-1949/60A"])

    def test_the_year_of_an_act_is_not_a_section(self):
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम कलम, 1949"), ["mmc-1949"])

    def test_english_sections_before_the_act(self):
        self.assertEqual(keys("under Section 210 of BPMC Act and Section 205 of BPMC Act"), ["mmc-1949", "mmc-1949/210", "mmc-1949/205"])
        self.assertEqual(keys("sections 9, 10 and 12 of the Land Acquisition Act, 1894"),
                         ["land-acquisition", "land-acquisition/9", "land-acquisition/10", "land-acquisition/12"])

    def test_a_section_goes_to_its_own_act(self):
        text = "एम.आर.टी.पी. ॲक्ट 1966 चे कलम 44 महाराष्ट्र महानगरपालिका अधिनियम 1949 चे कलम 253 अन्वये"
        self.assertEqual(sorted(keys(text)), ["mmc-1949", "mmc-1949/253", "mrtp-1966", "mrtp-1966/44"])
        self.assertEqual(sorted(keys("एम.आर.टी.पी. ॲक्ट 1966 चे कलम 44 व महाराष्ट्र महानगरपालिका अधिनियम")), ["mmc-1949", "mrtp-1966", "mrtp-1966/44"])

    def test_numbers_that_are_not_sections(self):
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम, 1949 (2) किमान वेतन अधिनियम. (3) इतर"), ["mmc-1949"])
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम (सन 1949 चा मुंबई अधिनियम क्रमांक 59)"), ["mmc-1949"])
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम अनुसूची ड मधील कलम 5"), ["mmc-1949"])

    def test_two_sections_with_a_slash(self):
        self.assertEqual(keys("महाराष्ट्र महानगरपालिका अधिनियम कलम 205/210 अन्वये"), ["mmc-1949", "mmc-1949/205", "mmc-1949/210"])

    def test_a_letter_in_brackets_is_a_section_if_the_act_has_one(self):
        pages = [(1, "महाराष्ट्र महानगरपालिका अधिनियमाचे कलम 60 (अ) नुसार")]
        for known, node in (("60A", "act/mmc-1949/s-60a"), ("60", "act/mmc-1949/s-60")):
            with patch("links._sections", return_value={f"mmc-1949/{known}": "Section"}):
                self.assertEqual([x.node for x in links.by_rule(GR, pages)], ["act/mmc-1949", node])

    def test_only_sections_we_have_are_linked_and_never_an_act_to_itself(self):
        pages = [(3, "section 210 of the BPMC Act, section 999 of the BPMC Act")]
        with patch("links._sections", return_value={"mmc-1949/210": "Section 210: Street lines"}):
            found = links.by_rule(GR, pages)
            self.assertEqual([(x.node, x.relation, x.page_no) for x in found], [("act/mmc-1949", "cites", 3), ("act/mmc-1949/s-210", "cites", 3)])
            self.assertEqual(links.by_rule({**GR, "doc_type": "act", "external_id": "mmc-1949"}, pages), [])


class ByAi(unittest.TestCase):
    def read(self, **answer) -> list[links.Link]:
        reply = {"reach": "all_cities", "reach_quote": "सर्व महानगरपालिका व नगरपरिषदा", "departments": [], **answer}
        with patch("links.graph.departments", return_value=DEPARTMENTS), patch("links.ai.generate", return_value=(NS(text=json.dumps(reply)), None)):
            return links.by_ai(GR, [(1, TEXT)])

    def test_a_sure_link_with_its_words_in_the_text_is_used(self):
        [link] = self.read(departments=[{"id": "pmc/water", "confidence": 0.9, "quote": "पिण्याच्या पाण्याचा वापर बांधकामासाठी"}])
        self.assertEqual((link.node, link.relation, link.review), ("pmc/water", "applies", "accepted"))

    def test_doubtful_links_wait_for_a_person(self):
        good = {"id": "pmc/water", "confidence": 0.9, "quote": "पिण्याच्या पाण्याचा वापर बांधकामासाठी"}
        for case in ({"departments": [{**good, "confidence": 0.5}]}, {"departments": [{**good, "quote": "हे शब्द मजकुरात नाहीत"}]},
                     {"departments": [good], "reach_quote": "काळजी घ्यावी बांधकामासाठी"}):
            self.assertEqual([x.review for x in self.read(**case)], ["waiting"], case)

    def test_other_bodies_and_unknown_departments_give_nothing(self):
        self.assertEqual(self.read(reach="other", departments=[{"id": "pmc/water", "confidence": 1, "quote": TEXT[:40]}]), [])
        self.assertEqual(self.read(departments=[{"id": "pmc/space", "confidence": 1, "quote": TEXT[:40]}]), [])


if __name__ == "__main__":
    unittest.main()
