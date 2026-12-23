# Sources for the municipal corporation demo (Pune first)

Checked 23 Dec 2026. Existing GRs stay: these sources are added beside them, and one Ask answers from all of them. Tasks: [todo.md](todo.md). Letters asking for permission: [municipal-letters.md](municipal-letters.md).

## Summary

| Source | What is there | How we connect | Terms | When |
|---|---|---|---|---|
| PMC website | Acts, circulars, decisions, disclosures, reports, projects | Open JSON listing, no key | Free with prior written permission, which we have | Now |
| NITI division reports | About 345 PDFs | List pages, monthly | Free after emailing for permission, with credit | After PMC |
| Economic Survey 2025-26 | 16 chapters, data in Excel | Fixed PDF links, yearly | Needs Ministry of Finance permission | After PMC |
| World Bank | Documents, blogs, news | Documents API; web pages for the rest | Open Knowledge Repository mostly CC BY; blogs and news non-commercial | After those |
| eCourtsIndia | Court cases and orders | Paid API | Storing and showing orders is not addressed in its terms | Undecided |
| News | Pune and Marathi news | Feeds or a paid API | Differs by publisher | Undecided, last |

## PMC (Pune Municipal Corporation)

The site's own pages are filled from `https://webadmin.pmc.gov.in/api/listing-api/<type>?page_no=1&limit=50&order=desc&lang=en` (`lang=mr` gives Marathi titles; entries join on `nid`). It answers without a key. We do not use the key inside the site's JavaScript: it was issued to PMC's site, not to us.

| Type | Entries | Our source |
|---|---|---|
| `circular` | 9,592 | `pmc-circular` |
| `committee_decisions` | 2,371 | `pmc-decision` |
| `reports_and_dpr` | 186 | `pmc-report` |
| `rti_act` (RTI s.4 disclosures) | 74 | `pmc-disclosure` |
| `mmc_act` (MMC Act s.60A disclosures) | 74 | `pmc-disclosure` |
| `citizen_charter` | 37 | `pmc-disclosure` |
| `projects_initiatives` (web pages, no PDF) | 47 | `pmc-project` |
| `news` | 257 | not used yet |
| `/api/basic-page/important-acts` | 11 | `pmc-law` |
| `/api/budgetsNew` | 11 years | not used yet |

What we learned from trying it:

- **Department tags.** Nearly every entry names its department. PMC's list has 92 units (ward offices and others included); 36 are in our department list, and names are matched through aliases.
- **Text quality.** The seven Acts tried and the UDCPR have usable text, so they need no OCR. All 7 disclosures and charters sampled are scans, and the reports that opened were scans or had broken fonts.
- **Staffing.** Of the circulars since January 2025, 922 are about individual employees by their title. They are never downloaded.
- **Dead links.** 5 of 14 sampled reports returned 404. They show as failed, with the reason, on the admin Indexing page.
- **MRTP Act.** PMC's copy is PRS Legislative Research's, with its own disclaimer, so it is left out. Upload an official copy instead.
- **"Contours"** on the Acts page is a staffing pattern, not a law: left out.
- **Agendas** are listed beside decisions. They are labelled agendas, because a proposal is not a decision.

## Economic Survey

`https://www.indiabudget.gov.in/economicsurvey/doc/eschapter/echapNN.pdf`; chart data at `doc/tabchart/tabchartN.xlsx`; tables at `doc/stat/tabX.Y.pdf`. Useful chapters: 9 infrastructure, 10 environment and climate, 11 education and health, 12 employment and skills, 15 urbanisation. The site's policy bars reproduction without the Ministry of Finance's permission.

## NITI division reports

`https://www.niti.gov.in/division-reports`, `?page=0` to `34`, 10 a page, each with title, year, division and a direct PDF. Reproduction is free after emailing for permission, with acknowledgement; third-party content in the reports is excluded.

## World Bank

- **Documents:** `https://search.worldbank.org/api/v3/wds?format=json&qterm=...&count_exact=India` gives PDFs (13,794 results for "urban water", India). Check each document's licence.
- **Blogs and news:** no feed found. The site's terms allow non-commercial use only unless it consents, and robots.txt closes older news and site search.

## eCourtsIndia

A private company, not the government. The API covers the Supreme Court, High Courts, district courts and tribunals, with search by party, court, date and Act section. Pay as you go: Rs 0.60 a search, Rs 1.50 a case, Rs 5.25 an order as text; or Rs 10,000 a month. GST is extra and new accounts get Rs 200 of credit. Its terms forbid scraping and competing resale and do not say whether orders may be stored and shown. Get that in writing first. An alternative is Indian Kanoon's API (prepaid, attribution required).

## News

| Option | Found | Terms |
|---|---|---|
| Feeds: Pudhari, Lokmat, Hindustan Times, Indian Express, Times of India, Punekar News | Working on 23 Dec 2026 | Differ; TOI's are reportedly for personal use |
| NewsAPI.ai | $90 a month; 2,000 free searches once | May store and process with AI; may display headline, excerpt and link only |
| NewsData.io | $199.99 a month | Full-text rights not stated |
| PTI | Price on request | Contract |

News would never be used as evidence of what the law says.

## Do we need a graph database?

A graph, yes: useful answers join sources (court order, Act section, department, circular). A separate graph database, not yet. It lives in our Postgres (`kg_nodes`, `kg_edges`, `kg_doc_links`, migration 011), and only `knowledge/graph.py` touches it, so moving later means changing one file.

Look again before adding courts, and move if any of these is true:

- a real question needs 5 or more steps, or chains of any length (judgments citing judgments);
- graph queries take over 300 ms for 1 in 20 requests, after indexing;
- we need graph algorithms, such as the most influential judgments.
