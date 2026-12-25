"""The labelling step and place detection, without Gemini: python -m unittest test_classifier"""
import unittest

import classifier
from classifier import ClassificationTelemetry, apply_invariants, check_phase_0_regex, label
from departments import get_department_code_from_name
from geography import detect_geography_from_text
from scraper import get_canonical_reference_id


def labels(intent="GENERAL_ADMINISTRATIVE", level="STATEWIDE", **places):
    return {"intent": intent, "audience_scope": "CITIZEN_PUBLIC", "beneficiaries": [], "is_amendment": False, "summary_en": "A sentence.",
            "geography": {"level": level, "regions": [], "divisions": [], "districts": [], **places}}


def districts(title, **options):
    return detect_geography_from_text(title, **options)["districts"]


class Places(unittest.TestCase):
    def test_places_the_gr_is_for(self):
        for title, expected in {
            "पुणे जिल्ह्यातील शाळांना अनुदान": ["Pune"],
            "कोल्हापूरमधील रस्त्यांची कामे": ["Kolhapur"],
            "नागपुरातील रुग्णालयास निधी": ["Nagpur"],
            "बृहन्मुंबई महानगरपालिका": ["Mumbai City"],
            "मुंबई उपनगर जिल्हा": ["Mumbai Suburban"],
            "पोलीस आयुक्त, नागपूर यांना वाहने": ["Nagpur"],
        }.items():
            self.assertEqual(districts(title), expected, title)

    def test_places_that_say_nothing_about_where_it_applies(self):
        for title in ["कृषी आयुक्त, पुणे यांच्याकडून राज्यातील शेतकऱ्यांना अनुदान", "मुंबई पोलीस अधिनियम, १९५१ मध्ये सुधारणा",
                      "मा. उच्च न्यायालय, मुंबई यांचे आदेश", "मा. मुंबई उच्च न्यायालय नागपूर खंडपीठ यांचे आदेश", "कुलाबा वेधशाळा"]:
            self.assertEqual(districts(title), [], title)
        self.assertEqual(detect_geography_from_text("देशातील नामांकित विद्यापीठांमध्ये शिष्यवृत्ती")["regions"], [])

    def test_a_statewide_label_is_only_overruled_when_the_title_is_clear(self):
        self.assertEqual(districts("बैठक पुणे", certain_only=True), [])
        self.assertEqual(districts("जि. पुणे येथे नवीन इमारत", certain_only=True), ["Pune"])
        self.assertEqual(districts("लातूर जिल्हा रुग्णालय", certain_only=True), ["Latur"])
        self.assertEqual(apply_invariants("बैठक पुणे", labels())["geography"]["level"], "STATEWIDE")
        self.assertEqual(apply_invariants("लातूर जिल्हा रुग्णालय", labels())["geography"]["districts"], ["Latur"])


class Labels(unittest.TestCase):
    def test_keywords_do_not_overrule_a_tender_or_a_blood_bank(self):
        self.assertEqual(apply_invariants("५ कोटी रुपयांची निविदा", labels("TENDER_AND_PROCUREMENT"))["intent"], "TENDER_AND_PROCUREMENT")
        self.assertEqual(apply_invariants("शासकीय रक्त बँक स्थापन करणे", labels())["intent"], "GENERAL_ADMINISTRATIVE")
        self.assertEqual(apply_invariants("जिल्हा बँक पीक कर्ज", labels())["intent"], "BANKING_AND_FINANCE")

    def test_the_shortcut_is_for_seniority_lists_only(self):
        self.assertIsNone(check_phase_0_regex("बायोमेट्रिक हजेरी प्रणाली खरेदी"))
        self.assertIsNotNone(check_phase_0_regex("लिपिक संवर्गाची सेवाज्येष्ठता यादी"))

    def test_each_batch_is_saved_and_a_failure_leaves_the_rest_for_later(self):
        rows = [{"reference_id": f"{i:018d}", "title": f"GR {i}", "department": "Finance"} for i in range(1, 8)]
        saved, calls = {}, []

        def fake(batch, telemetry):
            calls.append([r["reference_id"] for r in batch])
            if len(calls) == 3:
                raise RuntimeError("quota")
            # the first answer leaves one GR out
            return {r["reference_id"]: labels() for r in batch if len(calls) != 1 or r is not batch[1]}

        original, classifier.classify_batch_with_gemini = classifier.classify_batch_with_gemini, fake
        try:
            left = label(rows, ClassificationTelemetry(), saved.update)
        finally:
            classifier.classify_batch_with_gemini = original
        self.assertEqual(calls[1], [rows[1]["reference_id"]], "asked again on its own")
        self.assertEqual(sorted(saved), [r["reference_id"] for r in rows[:3]])
        self.assertEqual(left, 4)

    def test_departments_and_numbers(self):
        self.assertIsNone(get_department_code_from_name("-"))
        self.assertEqual(get_canonical_reference_id("", "https://x/Marathi/202612041048238320.pdf"), "202612041048238320")
        self.assertEqual(get_canonical_reference_id("", "https://x/Marathi/202612041048238320....pdf"), "202612041048238320")


if __name__ == "__main__":
    unittest.main()
