"""charters.py: a citizen charter is split by service."""
import unittest

import setup_env  # noqa: F401
import charters  # noqa: E402

FORM = """नागरिकांची सनद
१. | खात्याचे नाव | पाणीपुरवठा विभाग
२. | विषय | {name}
३. | आवश्यक कागदपत्रे | अर्ज
४. | कालावधी | {days} दिवस
९) | आवश्यक फी | {fee}"""


class Services(unittest.TestCase):
    def test_a_passage_never_crosses_a_service(self):
        parts = charters.split([(1, FORM.format(name="नविन नळ जोड", days="१२", fee="१० रुपये")), (2, FORM.format(name="ना हरकत दाखला", days="७", fee="नाही"))])
        self.assertEqual([p.section for p in parts], ["सेवा: नविन नळ जोड", "सेवा: ना हरकत दाखला"])
        self.assertEqual([p.page_from for p in parts], [1, 2])
        self.assertIn("१० रुपये", parts[0].text)  # the fee row stays with its own service
        self.assertNotIn("१० रुपये", parts[1].text)
        self.assertIn("खात्याचे नाव", parts[1].text)  # and the row above the subject goes with it

    def test_two_services_on_one_page(self):
        parts = charters.split([(1, "१ | विषय | पहिली\n२ | खात्याचे नाव | पथ\n१० | फी | ५\n१ | विषय | दुसरी\n२ | खात्याचे नाव | पथ\n१० | फी | ९")])
        self.assertEqual([p.section for p in parts], ["सेवा: पहिली", "सेवा: दुसरी"])
        self.assertNotIn("| ५", parts[1].text)

    def test_a_letter_or_a_list_of_officers_is_not_a_charter(self):
        self.assertEqual(charters.split([(1, "विषय :- सनद प्रसिद्ध करणेबाबत.\nमहोदय,\nमाहिती सादर करीत आहोत.")]), [])


if __name__ == "__main__":
    unittest.main()
