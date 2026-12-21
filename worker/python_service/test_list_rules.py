"""Tests for list_rules (task 1.27). Run from worker/python_service: python -m unittest test_list_rules"""
import datetime
import unittest

from list_rules import FixedPages, TodayPages, alert_from, parse_gr_date, split_for_alerts, today_ist

D = datetime.date


def page(*dates: str) -> list[dict]:
    return [{"date": d} for d in dates]


class Dates(unittest.TestCase):
    def test_today_is_indian_time(self):
        utc = datetime.timezone.utc
        self.assertEqual(today_ist(datetime.datetime(2026, 12, 21, 19, 0, tzinfo=utc)), D(2026, 12, 22))  # 00:30 IST
        self.assertEqual(today_ist(datetime.datetime(2026, 12, 21, 18, 0, tzinfo=utc)), D(2026, 12, 21))  # 23:30 IST

    def test_parse(self):
        self.assertEqual(parse_gr_date("18-12-2026"), D(2026, 12, 18))
        self.assertIsNone(parse_gr_date(""))
        self.assertIsNone(parse_gr_date("31-02-2026"))
        self.assertIsNone(parse_gr_date("2026/12/18"))

    def test_previous_working_day(self):
        self.assertEqual(alert_from(D(2026, 12, 22)), D(2026, 12, 21))  # Tuesday -> Monday
        self.assertEqual(alert_from(D(2026, 12, 21)), D(2026, 12, 18))  # Monday -> Friday
        self.assertEqual(alert_from(D(2026, 12, 20)), D(2026, 12, 18))  # Sunday -> Friday


class HowFar(unittest.TestCase):
    today = D(2026, 12, 18)

    def read(self, reader, pages):
        read = 0
        for rows in pages:
            read += 1
            if not reader.read_another(rows):
                break
        return read

    def test_reads_past_today_then_one_more_page(self):
        pages = [page("18-12-2026")] * 9 + [page("18-12-2026", "17-12-2026"), page("17-12-2026"), page("17-12-2026"), page("17-12-2026")]
        self.assertEqual(self.read(TodayPages(self.today), pages), 12)  # 10 with today, 1 without, 1 more

    def test_quiet_morning_reads_two_pages(self):
        self.assertEqual(self.read(TodayPages(self.today), [page("17-12-2026")] * 5), 2)

    def test_stops_at_the_limit(self):
        self.assertEqual(self.read(TodayPages(self.today, max_pages=15), [page("18-12-2026")] * 40), 15)

    def test_fixed_pages(self):
        self.assertEqual(self.read(FixedPages(15), [page("01-12-2026")] * 40), 15)
        self.assertEqual(self.read(FixedPages(0), [page("01-12-2026")] * 40), 1)


class Alerts(unittest.TestCase):
    def test_today_and_previous_working_day_are_alerted(self):
        rows = [{"reference_id": n, "date": d} for n, d in
                enumerate(["21-12-2026", "18-12-2026", "17-12-2026", "", "22-12-2026"])]
        alert, quiet = split_for_alerts(rows, D(2026, 12, 21))  # a Monday
        self.assertEqual([r["reference_id"] for r in alert], [0, 1, 4])
        self.assertEqual([r["reference_id"] for r in quiet], [2, 3])


if __name__ == "__main__":
    unittest.main()
