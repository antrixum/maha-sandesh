# Maharashtra GR Portal: Scraping Strategy & Documentation

This document explains the core mechanics, discovered loopholes, and technical strategies used by the Python scraping microservice (`scraper.py`) to reliably extract Government Resolutions (GRs) from the Maharashtra Government Portal.

**CRITICAL WARNING FOR FUTURE DEVELOPERS:** Do not alter the filtering logic, early-stopping logic, or DOM manipulation methods without fully understanding the mechanisms described in this document. Doing so will break the scraper, trigger CAPTCHA blocks, or cause the system to silently miss data.

> [!IMPORTANT]
> **Since 21 Dec 2026 (task 1.27) the scraper never touches the date fields or the Search button**, and most of this page describes the old design. The site's search needs a captcha: clicking Search without one does nothing, so page 1 was always the plain list, but the Next link posted the injected dates and the site applied them from page 2 on. We no longer rely on that. Every read is of the plain list as a visitor sees it: newest first by GR date, then grouped by department within a date (not by upload time). GRs often appear hours after their creation time, inside their date's block (18 Dec 2026: 34 Revenue GRs listed after the evening's scrapes).
>
> - **Regular scrape** (every 10 min, `GET /api/scrape/today`): pages until one has no GR dated today, then one more page, at most 15.
> - **Sweeps** (`GET /api/scrape/sweep?pages=N`): 15 pages hourly (`SWEEP_CRON`, minute 5) and 60 nightly (`NIGHTLY_SWEEP_CRON`, 02:00 IST), for GRs listed late.
> - New GRs dated today or on the previous working day (IST) are classified and alerted; older new GRs are saved without an alert or classification. The rules are in `python_service/list_rules.py` (tests: `python -m unittest test_list_rules`).
> - System health flags a check that has run for over 30 minutes, or no successful check for 30 minutes.
>
> Do not try to get around the captcha.

---

## 1. The Captcha Loophole (DOM Injection Bypass)

The Maharashtra GR portal protects its search filters (Keyword, Department) with a strict CAPTCHA validation. If you attempt to search for a specific keyword or department using standard browser automation, the backend will block the request and demand a solved CAPTCHA.

### The Discovered Vulnerability
We discovered that the **Date Filter** on the portal is entirely unprotected by the backend CAPTCHA validation. However, the frontend HTML protects the Date fields by marking them as `readonly="readonly"`, forcing legitimate users to use the visual Calendar popup widget.

### The Implementation (What to do)
To exploit this, our scraper bypasses Playwright's standard `page.fill()` (which acts like a real user and fails against `readonly` fields). Instead, we use raw JavaScript execution (`page.evaluate()`) to forcefully mutate the DOM and inject our date strings directly into the hidden fields. 

```python
# DO THIS: Raw DOM mutation completely bypasses the readonly tag and the Captcha.
page.evaluate(f'document.getElementById("SitePH_txtFromDate").value = "{target_date}"')
page.evaluate(f'document.getElementById("SitePH_txtToDate").value = "{target_date}"')
```

### What NOT to do
```python
# NEVER DO THIS: Playwright will wait 120s for the readonly field to become editable and crash.
page.fill("#SitePH_txtFromDate", target_date)
page.fill("#SitePH_txtToDate", target_date)
```

---

## 2. The "Smart" Upload Date Filter (Catching the Bureaucratic Backlog)

When searching by date, the Maharashtra portal provides two radio buttons:
- `SitePH_rblDateFilter_0`: **Issued Date** (The day the GR was signed on paper)
- `SitePH_rblDateFilter_1`: **Created Date** (The day the GR was uploaded to the server)

### The Strategy
We strictly filter by **Created Date (1)**. Government departments frequently sign GRs on paper, but let them sit on a desk for weeks before scanning and uploading them. If we filtered by "Issued Date", a GR signed in July but uploaded in August would never be scraped by our daily August automation.

By strictly scraping the "Created Date", we ensure that **everything** published to the internet today is captured, regardless of how old the physical document is.

```python
# Selects the "Created/Upload Date" radio button
page.evaluate('document.getElementById("SitePH_rblDateFilter_1").checked = true')
```

---

## 3. Disabling Early-Stop Pagination

The previous iteration of the `gov-server` utilized an "Early-Stop Streak" (e.g., `earlyStopStreak = 2`). If the scraper saw 2 pages of GRs that already existed in the Supabase database, it would assume it had "caught up" and forcefully terminate the browser to save time.

### The Fatal Flaw
The Maharashtra portal **groups results by Department Code (01 to 55) before sorting them by time**. This means the pagination is *not* globally chronological. 

If the scraper saw two pages of old data for the Agriculture Department (Code 01) and stopped, it would completely miss a brand-new GR uploaded by the Energy Department (Code 53) sitting on Page 8.

### The Implementation
We rely purely on the Date Filter to naturally limit the total number of pages (usually 5 to 10 pages per day). We **hoard every single page** returned by the date filter, iterating until the "Next" button physically disappears from the DOM. We pass `early_stop_streak = 999` to explicitly disable early stopping.

---

## 4. Summary Checklist for Future Maintainers

> [!WARNING]
> If you are modifying `scraper.py`, review this checklist first:

- [x] **Never use `page.fill()` or `page.check()`** on the search filter form. Always use `page.evaluate()` to inject values via JavaScript.
- [x] **Never filter by "Issued Date" (`rblDateFilter_0`)** for daily cron jobs, as you will permanently miss backlogged uploads.
- [x] **Never re-enable early-stop pagination.** Always scrape the entire payload returned by the date filter, as departments are alphabetically ordered, not chronologically ordered.
- [x] **Use the Python Microservice as the Engine:** Do not attempt to move Playwright logic back into Node.js. Python manages its local SQLite database (`resolutions.db`) for lightning-fast deduplication before sending a clean JSON payload to Node for Supabase syncing.
