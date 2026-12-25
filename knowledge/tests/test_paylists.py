import setup_env  # noqa: F401 - first, before any module that reads the environment

import unittest

import paylists
from extract import Page

BILL = "अ.क्र. | कर्मचारी क्र. | कर्मचाऱ्याचे नाव | बजेट कोड | टोटल अर्ण | एकूण वजावट | नेट पे | ऑडिटर्स रिमार्क | सेवानिवृत्तीचा दिनांक"
BILL_ROW = "९९ | 21994 | अबक कखग गघच | XE12B101A | 79645.00 | 2446.00 | 77199.00 | CHS Member | 29/02/2032"


def strip(*texts):
    pages, removed = paylists.strip([Page(n, t, "ocr") for n, t in enumerate(texts, 1)])
    return [p.text for p in pages], removed


class Strip(unittest.TestCase):
    def test_a_pay_bill_goes_and_the_next_section_stays(self):
        budget = "(Xi) Particulars of all plans\nअ.क्र. | विभागाचे नांव | कार्य | खर्च\n१ | पाणीपुरवठा | सेवकवर्ग वेतन | ३,२७,००,०००"
        texts, removed = strip(f"Bill No. 01\n{BILL}\n{BILL_ROW}", f"{BILL_ROW}\n| | एकूण | 6244317.17 |", budget)
        self.assertEqual(texts, ["Bill No. 01", "", budget])
        self.assertEqual(removed, 3)

    def test_a_table_goes_on_over_pages_without_a_heading(self):
        texts, removed = strip("X The monthly remuneration\nअ.क्र | Designation | कर्मचाऱ्याचे नाव | एकूण वेतन\n1 | City Engineer | अबक कखग | 190160",
                               "119 | Clerk - Typist | गघच छजझ | 77339\n(XI) The budget\nअ.क्र | वर्णन | तरतूद\n1 | बांधकाम | ५,००,०००")
        self.assertEqual(texts, ["X The monthly remuneration", "(XI) The budget\nअ.क्र | वर्णन | तरतूद\n1 | बांधकाम | ५,००,०००"])
        self.assertEqual(removed, 2)

    def test_pay_rows_go_even_when_their_heading_was_lost(self):
        self.assertEqual(strip(f"{BILL_ROW}\n३८. | २९६३६ | अबक कखग | बिगारी | ४४४०-७४४०"), ([""], 2))

    def test_staff_lists_and_pay_scales_of_posts_stay(self):
        for text in ("Sr.No. | Designation | Name | Phone\n७ | कार्यकारी अभियंता | श्री. अबक कखग | ८३०८८४९५००",
                     "अ.क्र. | सेवकाचे नांव | हुद्दा | दूरध्वनी\n१३ | श्री. अबक | लिपिक (वेतन) | ९८८९९३१८८७",
                     "अ.क्र. | पदाचे नाव | वेतनश्रेणी\n१ | लिपिक | ५२००-२०२००",
                     "1 | FE20A101A | कायम सेवकवर्ग वेतन | १३,२०,००,००० | ०.००"):
            self.assertEqual(strip(text), ([text], 0))

    def test_only_city_sources(self):
        self.assertTrue(paylists.applies_to({"source_id": "pmc-disclosure"}))
        self.assertFalse(paylists.applies_to({"source_id": "maharashtra-gr"}))


class OwnText(unittest.TestCase):
    def test_a_pay_page_in_the_pdfs_own_text_is_read_from_its_image(self):
        cells = "अ.क्र.\nकर्मचाऱ्याचे नाव\nवेतन\n" + "\n".join(f"{n}\nनाव {n}\n{45000 + n}.00" for n in range(1, 8))
        self.assertTrue(paylists.looks_like_one(cells))
        self.assertFalse(paylists.looks_like_one("कर्मचाऱ्याचे नाव व वेतन याबाबतची माहिती कार्यालयात उपलब्ध आहे."))


if __name__ == "__main__":
    unittest.main()
