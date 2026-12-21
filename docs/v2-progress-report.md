# v2 progress report

21 December 2026. Branch `v2`, live at https://mahasandesh2.antrixum.com. `main` (v1) has not been changed.

This report brings together what has been built on v2 so far, what was measured, and what was learned along the way. The task-by-task record is in [tasks.md](tasks.md). Server set-up is in [POSTGRES.md](POSTGRES.md) and the scraper rules are in `worker/docs/SCRAPER_STRATEGY.md`.

## Summary

- **Redesign:** the portal and admin console are one React + TypeScript app. Sign-in uses a WhatsApp code.
- **WhatsApp:** v2 sends sign-in codes and GR alerts through Twilio, using two approved templates.
- **Infrastructure:** v2 has its own Postgres, with its data on the DigitalOcean Volume. v1 and v2 both moved from AG1 to AG2, and AG1 was cleaned up.
- **Scraping:**
  - The scraper no longer relies on the captcha loophole.
  - Hourly and nightly sweeps catch GRs that the site lists late.
  - New GRs are saved even while WhatsApp is down.
- **Cited chat, Steps 1–3 (C.01–C.12) are done.** The working back end:
  - reads GR PDFs and indexes them (506 GRs, 4,695 passages);
  - searches in English and Marathi;
  - writes answers that cite passages and checks each citation;
  - has a test set and a scoring script.
- **Test set baseline:**
  - the right GR is in the top 5 for 30 of 30 questions;
  - every citation is real;
  - all 10 unanswerable questions are refused;
  - an answer takes 9.2 s and costs $0.013 on average.
- **Gemini spend:** all Gemini calls logged in v2's database so far total **$5.53**.
- **Next:** Step 4, the first web chat page (C.13 onwards).

## Changes, in order

### 16–19 December: redesign and sender

| Commit | Change |
|---|---|
| `8af7497`, `12db0ae` | CI deploys the `v2` branch to its own `mahasandesh2-*` containers. Fixed a compose check that could skip the deploy |
| `f82f33f` | Portal redesign: new citizen app with WhatsApp-code sign-in. Birth-year and password login removed. Public latest-GRs list (`GET /api/grs`) |
| `10810d9` | Admin redesign: Subscribers, subscriber detail, GRs and System health pages, plus a sender-down banner |
| `293fa77`, `103bfed`, `d93064e` | WhatsApp through Twilio by default (approved templates only), with the linked phone kept as an option. `GR_ALERTS_ENABLED` can switch alerts off |
| `357c2ca` | Portal and admin combined into one app in `web/` |
| `2cc814e` | GRs are kept forever by default (task 1.01) |
| `c64ed2b`, `4370852`, `a98855d` | Knowledge tables (C.01), the knowledge service (C.02) and the Qdrant search index (C.03) |
| `38d0bb0` | Favicon |

### 21 December: platform

| Commit | Change |
|---|---|
| `783e897` | Task list: one task per source from `four-pillar-sources.xlsx` (S.01–S.42) |
| `6d6a559` | Admin: fixed the "l is not a function" crash on page changes in newer Chrome (`scrollTo`) |
| `f5ef051`, `12121c9` | v2 moves from Supabase to its own Postgres (`mahasandesh2-postgres`, `postgres:18-alpine`) and deploys to AG2. It uses direct drivers (`pg` and `psycopg`) and the API applies migrations at start. The data folder must be mode 755 |
| (server) | v1 and v2 moved from AG1 to AG2. AG1's Maha Sandesh containers, volumes, images and secrets were removed, with a backup in AG1 `/root/backups/app-group-1-20261221` |
| `6ef28e3` | Task C.29 added: periodic Postgres backups |
| `a4fdc39` | v2 GR alerts switched on, through Twilio |

### 21 December: index and chat (Steps 2 and 3)

| Commit | Task | Change |
|---|---|---|
| `9d95ce0` | C.04 | `extract.py` gets full text page by page, with Gemini OCR when the PDF's text layer is broken |
| `01c1d7a` | C.05 | `passages.py` splits GRs into cited passages by section and clause |
| `00921d9` | C.06 | Embedding chosen and `reindex.py` added, which re-indexes without downtime |
| `e15e733` | C.07 | Five-stage indexing pipeline, shown on the admin Indexing page as a GitLab-style graph (migration 003 `kb_runs`) |
| `a24752e` | C.08, C.09 | New GRs are queued automatically behind the admin flag `knowledge.auto_queue` (migration 004 `app_settings`). `backfill.py` reads the newest N pages of the plain list |
| `4c2f827` | C.10 | `search.py` (`POST /search`): understands the question, searches by meaning and keywords, then reranks. The indexer now runs 3 GRs at once (`INDEX_PARALLEL`) |
| `74fc63d` | C.09 | Cost and time figures recorded |
| `24328a4`, `5d7d139`, `0d7d1d3` | C.09 | OCR fixes for dense pages and output loops |
| `eb4003a` | 1.27 | Scraper reads the plain list only, with hourly and nightly sweeps |
| `c4a1725` | 1.07 (part) | GRs are saved while WhatsApp is down. Their alerts wait in `pending_alerts` (migration 005) |
| `60379c2` | C.11 | `answer.py` (`POST /answer`): answers that cite passages, with every claim checked before it is shown |
| `2976fe7` | C.12 | Test set and scoring script. Answers are capped and given a time limit |

## How the pieces now work

### Database

v2's database is `mahasandesh2-postgres` on AG2. Its data is on the DigitalOcean Volume at `/mnt/volume_blr1_01/mahasandesh2-postgres-data`, so it survives deleting the droplet. The compose file refuses to start Postgres if the volume isn't mounted.

Migrations:

| No. | Name | Adds |
|---|---|---|
| 001 | `core` | Core tables |
| 002 | `knowledge` | Knowledge tables |
| 003 | `kb_runs` | Indexing pipeline runs |
| 004 | `app_settings` | Feature flags |
| 005 | `pending_alerts` | Alerts waiting for the sender |

Migration 006 is reserved for task 1.02.

### Scraper (task 1.27)

The GR site's search needs a captcha. The old scraper set the date fields, and the site's Next link then submitted them, so the scraper was relying on a loophole. That is also why each scrape stopped after 2 pages.

The scraper now reads only the plain list, which is newest first:

| Run | When | What it reads |
|---|---|---|
| Regular scrape | Every 10 minutes | Until a page has no GR dated today, plus one more page (at most 15) |
| Hourly sweep | `5 * * * *` | 15 pages |
| Nightly sweep | `30 20 * * *` | 60 pages |

Alerts:

- Only new GRs dated today or the previous working day (IST) are classified and alerted.
- Older new GRs are saved without an alert.
- System health warns if a check runs for more than 30 minutes, or if there has been no good check for 30 minutes.

### Alerts while WhatsApp is down (task 1.07, part)

- New GRs are always saved.
- If the sender is down, their alerts (with the classification) wait in `pending_alerts`. They are sent after the first scrape once the sender is back, or dropped after 3 days.
- A scrape waits at most 60 s for the sender. Before this cap, a phone waiting for a QR scan stalled every later scrape.

### Indexing pipeline

Each GR goes through five stages, each recorded in `kb_runs` and shown on `/admin/indexing`:

1. **Download.** The original PDF is kept in the `mahasandesh2-knowledge-files` volume.
2. **Read text.**
   - The PDF's own text layer is used only when it passes a strict check.
   - Otherwise each page goes to Gemini OCR (`gemini-3.1-flash-lite`).
   - If a page's OCR runs past its output limit, it is retried once. If it does that again, the text is cut where the repetition starts.
3. **Split** into passages of about 300–1,500 characters. A passage never crosses a section, keeps its pages and clause, and a long table repeats its header row.
4. **Embed** with `gemini-embedding-001` at 768 dimensions. The text embedded is the Marathi title, the section and the passage.
5. **Index** in Qdrant (alias `kb_chunks`) with two vectors per passage: one for meaning and one for words (our own BM25 weights).

How the pipeline runs:

- A failed GR is tried again after 10 and then 20 minutes. After 3 tries it waits for "Run again".
- An unchanged file skips the remaining stages.
- Pausing the pipeline, or a restart, cancels the run between stages and queues the GR again.
- While `knowledge.auto_queue` is on, every GR in `grs` that is not yet queued is queued once a minute. The flag is on now.

### Search (C.10)

1. **Understand the question.** GR numbers and the language are found by rule. One Flash-Lite call finds the department, district, dates and a Marathi wording of the question.
2. **Search.** Meaning and keyword search run together. Only dates and GR numbers filter results. A GR named in the question goes first.
3. **Rerank.** Flash-Lite scores passages 0–3, and results are grouped by GR, up to 3 passages each.

If Gemini fails, search still returns results in search order.

### Answers (C.11)

1. `gemini-3.5-flash` writes at most 8 claims. Each claim cites numbered passages, and a list counts as one claim.
2. Each claim is checked:
   - it must cite passages it was given;
   - it must contain no links;
   - Flash-Lite must find it supported by the cited passages (checked 8 at a time).
3. If a check fails, the answer is rewritten once.
4. Claims that still fail are left out, and the answer is marked partial. If nothing is left, the answer says no evidence was found.

Safeguards:

- Document text is fenced off as data in every prompt.
- A claim whose check reply can't be read is not shown.
- If the answer model takes more than 30 s, Flash-Lite writes the answer instead.

### Test set (C.12)

The test set is in `knowledge/evals/questions.json`:

- 30 answerable questions from 15 GRs in 15 departments, none of them used for tuning. 16 are in English and 14 in Marathi, each with its key facts.
- 10 questions the index can't answer: other states, years before the index, general knowledge and an attempt to give the model instructions.

To run it:

```
docker exec mahasandesh2-knowledge python evals/run.py
```

A run takes about 6 minutes and costs about $0.50. Keep its JSON in `knowledge/evals/results/` and add a line to `knowledge/evals/scores.md`.

## Benchmarks

### Embedding choice (C.06)

The test used 20 questions (10 English, 10 Marathi) over 132 passages from 10 GRs, with meaning search only. The right GR came first in every option, so the table shows where the passage holding the answer ranked.

| Text embedded | Size | English: top 1 / top 3 / MRR | Marathi: top 1 / top 3 / MRR |
|---|---|---|---|
| Passage only | 768 | 8 / 9 / 0.87 | 5 / 9 / 0.68 |
| Passage only | 1536, 3072 | 7 / 9 / 0.82 | 5 / 9 / 0.68–0.70 |
| **Marathi title + section + passage (chosen)** | **768** | **7 / 10 / 0.83** | **7 / 10 / 0.82** |
| Marathi title + section + passage | 1536, 3072 | 6 / 9 / 0.78 | 7 / 9 / 0.81 |
| English and Marathi titles + section + passage | 768–3072 | 5–6 / 10 / 0.72–0.78 | 5–6 / 9–10 / 0.72–0.76 |

What this showed:

- Bigger vectors did no better.
- English questions do find Marathi GRs.
- Re-indexing doesn't interrupt search: 153 searches ran during a re-index and none failed.

### Indexing cost and speed (C.09)

| Measure | Value |
|---|---|
| GRs loaded | 506 GRs from 9–21 Dec (backfill of 50 list pages) |
| Indexed on the first pass | 503 of 506 (99.4%) |
| Indexed now | All 506 (4,695 passages) |
| Time per GR, one at a time | 9.7 s on average, 17.7 s at the 90th percentile |
| Pages per GR | 4.5 |
| Cost per GR | $0.0069, almost all OCR |
| OCR cost and time per page | About $0.001 and 3 s |
| Total for the 506 GRs | $3.57 |
| Whole archive (55,082 GRs), estimated | About $380, and about 2 days at 3 GRs at a time |
| Embedding cost | About $0.01 per 130 passages |

The 3 first-pass failures:

- a TLS error at download, which passed on retry;
- an OCR page that looped;
- an OCR page that passed on a later try.

### Search and answers

| Check | Search: right GR first | Search: right GR in top 5 | Right GR cited | Refused (unanswerable) | Time | Cost |
|---|---|---|---|---|---|---|
| C.10 first check (14 C.06 questions) | 12/14 | 14/14 | – | – | – | about $0.005 a search |
| C.11 first check (18 questions + 5 unanswerable) | – | – | 18/18 | 5/5 | about 9 s | $0.016 an answer |
| **C.12 baseline (30 + 10, unseen GRs)** | **29/30** | **30/30** | **30/30** | **10/10** | **9.2 s average** | **$0.0128 a question** |

C.12 baseline in more detail:

- Key fact present: 30/30.
- Answer in the question's language: 30/30.
- Citations real (each passage belongs to the cited GR, checked in the database): 30/30.
- Answers rewritten: 4. Claims dropped: 0.
- Answer time: median 6.9 s; the slowest answers took 16.7, 34.7, 35.0 and 38.7 s.
- The answer model fell back to Flash-Lite for 3 of 40 questions.
- The one search@1 miss is a Marathi question about the controlling officer for locomotor-disability skill centres (GR 202612171334242435). That GR ranked second.

**Caveat:** the index holds only two weeks of GRs, so these scores will drop once the archive is loaded (C.18). Add harder questions then.

### Scraper

On the first production run after 1.27, the regular scrape read 4 pages, found 0 new GRs and took about 20 s.

## Findings and lessons

### The GR site

- **Most GR PDFs have a broken text layer.** They are made in Word with fonts that map letters wrongly: "निर्णय" comes out as "जनर्य" or "वनणगय". Only 3 of 124 December 2026 GRs, and none of 11 from 2013–2017, had a usable text layer. So OCR is the normal path, and OCR is nearly all of the indexing cost.
- **The site lists some GRs hours late.** On 18 December, 34 Revenue Department GRs appeared late. This, and worker stalls, were the real causes of missed GRs, not the 2-page limit.
- **Pages often print Devanagari digits while the text layer stores 0–9.** OCR copies what the page shows, and search treats both forms the same.

### Gemini on Vertex

- **OCR can loop.** One page repeated a table line for 500,000 characters. Raising the output limit didn't help; a retry, then cutting at the repetition, did.
- **Region limits:**
  - `gemini-embedding-001` isn't served from Vertex `global`;
  - `gemini-3.1-flash-lite` is served only from `global`.
  - `genai_client.make_genai_client(for_embeddings=True)` handles this.
- **Embeddings take one text per request on Vertex.** Embedding and OCR therefore send 4 requests at once.
- **Shared clients:** two threads each making a Gemini client closed one client mid-request. `ai._client` now makes each client once, under a lock.
- **`gemini-3.5-flash` speed is uneven.** Single calls with small outputs sometimes took 46–110 s. A request time limit (`HttpOptions(timeout=…)`) works on Vertex: a probe with a 1 s limit failed after 1.0 s.
- **Long answers overflowed the citation check.** An answer that listed many award-winning gram panchayats as separate claims produced check output too long to parse. Capping claims and checking in batches fixed it.

### Operations

- **Run SQL by stdin.** Sending SQL to the server through stdin avoids shell expansion of `$$`.
- **Indexing runs in parallel.** The indexer works on 3 GRs at once. One known gap: after an unexpected thread error, a run stays "running" until the next restart's recovery.
- **The key file must stay readable.** `/root/mahasandesh-gcp-sa.json` must stay mode 644, because the containers run as non-root users.
- **Never run the hub's "Deploy App Group 2".** It restarts every app on AG2. Change single services with `docker compose up -d --no-deps <service>`.

## Open items

### Waiting on you

- **v1 WhatsApp is not linked on AG2.** Until it is, v1 scrapes save nothing; they were seen stalled from 15:41 IST on 21 December. Link it by scanning the QR shown by `docker logs -f mahasandesh-worker`.
- **Hub PR #9 is unmerged.** It adds the `mahasandesh2-knowledge-files` volume, which is already applied on AG2. Its merge was blocked here, so it needs you.
- **Old WhatsApp session in git history.** The public repo's history holds a June 2026 WhatsApp session. Log out old linked devices and consider making the repo private.
- **Consent is not stored.** The users table has no `messaging_consent` or `messaging_consent_at` columns, so consent given at sign-up is dropped.
- **Daily chat limit not confirmed.** 20 questions a day per user is a suggestion; confirm it before the chat page ships.

### Next tasks

- **C.08:** auto-queueing is built and switched on, but no new GR has arrived since the backfill. Its check, that a freshly scraped GR is searchable within 15 minutes, still needs to be seen on a real new GR.
- **C.13 onwards:** Step 4, the web chat page.
- **1.07:** the rest of the task, the `deliveries` queue, which needs migration 006 (task 1.02).
- **C.29:** periodic Postgres backups. Today the only copy is the DigitalOcean Volume.
- **C.18:** load the whole archive (about $380), then grow the test set.
