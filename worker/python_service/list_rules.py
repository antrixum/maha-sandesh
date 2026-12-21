"""How far to read the GR site's list, and which new GRs get an alert (task 1.27).

The site's list is newest first by GR date, then grouped by department within a date (not
by upload time), and GRs can appear hours after their creation time, inside their date's
block. Its date filter needs a captcha, so it is never used: every scrape reads the plain
list as a visitor sees it.

  regular scrape (every 10 min)  pages until one has no GR dated today, then one more
                                 (at most TODAY_MAX_PAGES)
  sweep (hourly, and nightly)    a fixed number of pages, for GRs listed late

New GRs dated today or on the previous working day are classified and alerted. Older new GRs
(late uploads of old GRs, or gaps while the worker was down) are saved without an alert.

Kept free of the browser and the database so it can be tested on its own: python -m unittest test_list_rules
"""
import datetime

IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
TODAY_MAX_PAGES = 15


def today_ist(now: datetime.datetime | None = None) -> datetime.date:
    """Today in India: the container's clock is UTC, which is still yesterday before 05:30 IST."""
    return (now or datetime.datetime.now(datetime.timezone.utc)).astimezone(IST).date()


def parse_gr_date(text: str | None) -> datetime.date | None:
    """The list shows GR dates as DD-MM-YYYY."""
    try:
        day, month, year = (int(part) for part in (text or "").strip().split("-"))
        return datetime.date(year, month, day)
    except ValueError:
        return None


def alert_from(today: datetime.date) -> datetime.date:
    """The previous working day (Monday to Friday; public holidays are not known here)."""
    day = today - datetime.timedelta(days=1)
    while day.weekday() >= 5:
        day -= datetime.timedelta(days=1)
    return day


class TodayPages:
    """Regular scrape: keep reading until a page has no GR dated today, then read one more."""

    def __init__(self, today: datetime.date, max_pages: int = TODAY_MAX_PAGES):
        self.today, self.max_pages = today, max_pages
        self.pages = 0
        self.past_today = False

    def read_another(self, rows: list[dict]) -> bool:
        """Called after each page with its rows; False means stop."""
        self.pages += 1
        if self.past_today or self.pages >= self.max_pages:
            return False
        if not any(parse_gr_date(row.get("date")) == self.today for row in rows):
            self.past_today = True  # one more page, for GRs of the day before listed late
        return True


class FixedPages:
    """Sweep: a fixed number of pages."""

    def __init__(self, pages: int):
        self.max_pages = max(1, pages)
        self.pages = 0

    def read_another(self, rows: list[dict]) -> bool:
        self.pages += 1
        return self.pages < self.max_pages


def split_for_alerts(new_rows: list[dict], today: datetime.date) -> tuple[list[dict], list[dict]]:
    """(rows to classify and alert, rows to save without an alert). A date that cannot be read is not alerted."""
    since = alert_from(today)
    alert, quiet = [], []
    for row in new_rows:
        date = parse_gr_date(row.get("date"))
        (alert if date is not None and date >= since else quiet).append(row)
    return alert, quiet
