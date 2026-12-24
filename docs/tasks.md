# Task list: governance intelligence platform

Built from [implementation-plan.md](implementation-plan.md); the section numbers (§) point there for detail. The chat track comes first, then Phase 1. Work from top to bottom within each unless a task says otherwise.

**How we track:** `[ ]` to do, `[~]` started or partly built, `[x]` ~~done~~. A task is ticked only when its "Done when" check has passed. The tick line gets the date and commit. "Built" items below were checked in the code on 18 Dec 2026, not tested on the live site.

**Next: Gate C1** (yours: try the chat on the v2 site and accept the answers). Step 4's build tasks C.28, C.13, C.15, C.14, C.16 and C.17 were done 22 Dec 2026; after the gate, Step 5 starts. Progress, benchmarks and findings so far: [v2-progress-report.md](v2-progress-report.md).

**Branch:** all work happens on `v2`. `main` stays untouched.

## Where the plan has changed

- **WhatsApp goes through Twilio**, not the Meta Cloud API directly (commit `293fa77`). §1.4 is adapted: Twilio templates, Twilio status callbacks and Twilio signature checks.
- **The redesign is already built** on `v2`, so §1.6 is reduced to the screens that were waiting for data.
- **Chat comes first** (decided 18 Dec 2026). The plan puts it after all of Phase 1; it now has its own track, with tasks for embedding, managing the knowledge base and answer feedback that the plan lacked.
- **v2 has its own Postgres, not Supabase** (decided 21 Dec 2026). The container `mahasandesh2-postgres` keeps its data on the DigitalOcean Volume, so it survives the droplet; v2 started with no subscribers. Migrations in `db/migrations/` are applied by the API when it starts, not by hand, and tables have one name (`users`, `grs`, `kb_*`), without `-staging` copies. See `docs/POSTGRES.md`.
- **Added: save the GR classification.** The plan omits it, but intent, audience and geography are never stored, and match reasons, the intent breakdown and the alerts-a-week estimate all need them (1.03).

## Already built (v2 branch)

- [x] ~~Portal redesign: home, sign-up choices, sign-in, my alerts, translate, how matching works, phone layout~~ (`f82f33f`)
- [x] ~~Terms, Privacy and SMS consent pages restyled~~ (`f82f33f`)
- [~] **Translate: a GR, or your own document** (PDF, Word, JPG, PNG to English; signed in, private, deleted after 24 hours). Built 24 Dec 2026.
  Done when: a real Marathi PDF, a Word file and a phone photo come back correctly on the v2 site.
- [x] ~~Sign-in by WhatsApp code; birth-year and password login removed~~ (`f82f33f`; from Phase 5)
- [x] ~~Public list of latest GRs, `GET /api/grs`~~ (`f82f33f`; search and more filters are 1.17)
- [x] ~~Admin redesign: Subscribers, subscriber detail, GRs, System health, sender-down banner, "Check for new GRs now"~~ (`10810d9`)
- [x] ~~Portal and admin combined into one React + TypeScript app in `web/`~~ (18 Dec 2026)
- [x] ~~Choice of sender (Twilio or linked phone) for alerts, with tests~~ (`293fa77`)

## Outside work to start now (owner: you)

These have long lead times and hold up later tasks.

- [x] ~~**X1** WhatsApp sign-in code template `mahasandesh_signin_code` approved and used by v2~~ (19 Dec 2026). The GR template `mahasandesh_gr_update` is approved and set too, and v2 sends GR alerts through it since 21 Dec 2026 (`GR_ALERTS_ENABLED=true`; v2 has its own subscribers)
- [ ] **X2** SMS DLT registration: sender ID and templates. Takes weeks; blocks 1.14
- [ ] **X3** Name the pilot district and nodal officer. Blocks Gate 1
- [ ] **X4** GCS bucket in `asia-south1` for source documents. C.04 uses a volume until then; blocks C.18
- [ ] **X5** News feed licence, Marathi and English district editions. Blocks Gate 2 and 3.05
- [ ] **X6** Access terms for research sources and journals. Blocks Gate 3 and 4.01
- [ ] **X7** Fill the Terms page placeholders (contact email, phone) and set the Pro price

---

## Chat first (now)

The goal: citizens, officers and consultants ask a question in Marathi or English and get an answer based on GRs and other trusted sources, with the page cited. This track replaces most of Phase 2; "was" gives the old task number.

### Decisions and inputs (owner: you)

- [x] ~~**D2** Who can use chat at launch~~ Decided 18 Dec 2026: every signed-in user of the v2 site. The daily limit starts at 20 questions each and can be changed in settings
- [x] ~~**D4** Restart AG1 and deploy Qdrant~~ Done 18 Dec 2026, without restarting the other apps
- [ ] **D1** 30 real questions from officers or consultants, with the right GR for each if known. Moved to a later stage (18 Dec 2026): needed for C.21, no longer blocks C.12
- [ ] **D3** Monthly budget for AI use, and approval of the full-archive cost worked out in C.09. Blocks C.18

### Step 1: Foundation

- [x] **C.01 Migration `db/migrations/002_knowledge.sql`** (§2.1, was 2.03). Tables `kb_sources`, `kb_documents`, `kb_pages`, `kb_chunks`, `kb_relations`, `ai_usage` in v2's own Postgres.
  Applied by the API on AG2 on 21 Dec 2026; a test row saved in each table (in a rolled-back transaction).
- [x] **C.02 Knowledge service** (§2.1, was 2.01). `knowledge/`: FastAPI, Dockerfile, internal key, `/health`, CI build and hub entry, for v2 only. Every Gemini call is logged to `ai_usage` with tokens and cost.
  Running on AG1 since 18 Dec 2026; key checks, the API connection and real Gemini calls work. Moved to AG2 on 21 Dec 2026, where `check_ai.py` logged both calls to `ai_usage` (done 21 Dec 2026).
  Done when: it runs on AG1, the API can reach it, the public cannot, and System health shows it.
- [x] ~~**C.03 Qdrant on AG1** (§2.1, was 2.02) with its own volume, not public. Collection `kb_chunks` with meaning and keyword vectors, and filters for department, district, date, source type and status~~ (18 Dec 2026, `a98855d`; a test passage was found both ways on the server, also after a restart)
- [ ] **C.29 Periodic backups of v2's Postgres** (added 21 Dec 2026). Today the only copy is the DigitalOcean Volume on AG2, which survives the droplet but not its own loss or a bad write. See `docs/POSTGRES.md`.
  - Daily `pg_dump -Fc` of `mahasandesh2-postgres` by cron on AG2, kept 14 days in `/root/backups` (off the volume).
  - Copy each dump off the droplet too (a GCS bucket in `mahasandesh-prod` or DigitalOcean Spaces), kept 90 days; a failed run alerts on Discord.
  - Weekly snapshot of `volume-blr1-01` through the DigitalOcean API, keeping the last 4 (it also holds AG2's other apps' data, so agree this with their owners).
  - Done when: a dump from the off-droplet copy restores into a scratch database with matching row counts, and the steps are in `docs/POSTGRES.md`.

### Step 2: Small index (about 500 recent GRs)

- [x] **C.04 Full text** (§1.2, was 1.05). Download the GR PDF, extract text page by page, OCR the scans, and detect PDFs whose old Marathi fonts extract as garbage so they go to OCR too. Keep the original file: a volume on AG2 until X4 is ready.
  Done when: a text PDF, a scanned PDF and an old-font PDF (if one is found) all give readable Marathi with correct page numbers.
  Done 21 Dec 2026 (`knowledge/extract.py`). Finding: almost every GR PDF is made in Word with fonts whose text layer maps letters wrongly ("निर्णय" comes out as "जनर्य", "ननर्णय", "वनणगय"...): only 3 of 124 December 2026 GRs and none of 11 from 2013-2017 had a usable one. So the text layer is used only when it passes a strict check, and otherwise every page is read by Gemini OCR (`gemini-3.1-flash-lite`), one call per page. Tested on GRs with good text, broken fonts and a 22-page scan: readable Marathi and English, page numbers exact. About $0.001 and 3 seconds a page. No Kruti Dev-style (Latin letter) font found yet; the check sends one to OCR. Pages often print Devanagari digits while the text layer stores 0-9: OCR copies the page, and search treats both the same. Originals are kept in the volume `mahasandesh2-knowledge-files`.
- [x] **C.05 Passages** (§2.2, part of 2.04). Split by clause and paragraph. Each passage keeps its page, section, GR number, department and date.
  Done when: 10 GRs checked by hand have no passage cut mid-clause or with a wrong page.
  Done 21 Dec 2026 (`knowledge/passages.py`). Drops running headers, page footers and digital-signature stamps; cuts at the sections (title block, references, preamble, decision, notification, annexures, distribution list), then at clauses, lettered parts, bullets, paragraphs and tables; passages of about 300-1500 characters that never cross a section, prefer to end where a clause ends, and repeat a long table's header row. Each keeps its pages, section and clause ("४(अ).२"); GR number, department and date come from its document. Checked on 10 GRs (2 to 22 pages, tables, annexures, an English and Marathi notification): 131 passages, every page range right (checked automatically), no clause cut, the two full GRs read end to end. Clause labels are a best guess where OCR loses bold headings.
- [x] **C.06 Embedding** (new). Test `gemini-embedding-001` on our own data: do English questions find Marathi GRs? Choose the vector size, and store model and size with each passage. Add a command that re-indexes everything into a new collection and switches over when ready.
  Done when: results for each option are written down, one is chosen, and a re-index runs without search going down.
  Done 21 Dec 2026. Test: 20 questions about the 10 C.05 GRs (10 English, 10 Marathi, asking about content, not repeating titles), meaning search alone over their 132 passages. The right GR came first for all 20 in every option. Rank of the passage that holds the answer:

  | Text embedded | Size | English: top 1 / top 3 / MRR | Marathi: top 1 / top 3 / MRR |
  |---|---|---|---|
  | passage only | 768 | 8 / 9 / 0.87 | 5 / 9 / 0.68 |
  | passage only | 1536, 3072 | 7 / 9 / 0.82 | 5 / 9 / 0.68-0.70 |
  | Marathi title + section + passage | **768** | **7 / 10 / 0.83** | **7 / 10 / 0.82** |
  | Marathi title + section + passage | 1536, 3072 | 6 / 9 / 0.78 | 7 / 9 / 0.81 |
  | English and Marathi titles + section + passage | 768-3072 | 5-6 / 10 / 0.72-0.78 | 5-6 / 9-10 / 0.72-0.76 |

  Chosen: Marathi title + section + passage, 768 dimensions (`knowledge/embedding.py`, `EMBED_DIMS`). Bigger vectors did no better; asking for 768 gives the same vector as cutting 3072 down. So English questions do find Marathi GRs; the misses are near misses (the answer's neighbour in the same GR), which keyword search and the reranker (C.10) are there for. Cost: about $0.01 per 130 passages. `kb_chunks.embed_model` and `embed_dims` record each passage's embedding. `knowledge/reindex.py` fills `kb_chunks_v<next>` while search uses the old one, catches up under the index lock (`db.index_lock`), then moves the alias in one step and drops the old collection. Checked on AG2 against throwaway Postgres and Qdrant: 153 searches during a re-index, none failed or came back empty; a passage written halfway was caught up. Two fixes found on the way: embedding and OCR run 4 requests at once (Vertex takes one text per embedding request), and `ai._client` makes each Gemini client once under a lock (two threads making one each closed a client mid-request).
  For C.07: write a document's passages while holding `db.index_lock()`; replaced passages get new ids; `kb_documents.title` is the Marathi subject from the GR's title block (the portal's English title goes in `title_en`).
- [x] **C.07 Indexing pipeline** (§2.2, rest of 2.04). Fetch, extract, split, embed, store. Skips unchanged files, retries failures, and can be stopped and resumed.
  Done when: running it twice adds nothing the second time, and a broken PDF is recorded as failed without stopping the rest.
  Done 21 Dec 2026 (`knowledge/pipeline.py`, table `kb_runs` in `db/migrations/003_kb_runs.sql`, admin page `/admin/indexing`). Five stages (Download, Read text, Split, Embed, Index), each recorded with its status, times, a summary, facts and its error; the admin Indexing page shows them as a GitLab-style pipeline graph per run, with the queue, counts, Pause/Resume, "Queue newest GRs" and "Run again". The worker runs inside the knowledge service (`INDEXER`, on by default); `python pipeline.py queue|run|status` works from the command line. A failed GR is tried again after 10 and 20 minutes (3 tries), then waits for Run again; pausing or a restart cancels the run between stages and the GR is queued again; an unchanged file skips the rest. The document's title becomes the Marathi subject from the title block (`passages.title_of`, right on all 10 samples), the portal's English title stays in `title_en`.
  Checked on AG2 against throwaway Postgres and Qdrant with the 6 newest real GRs and 2 broken test GRs: 6 indexed in about 50 s ($0.003-0.007 each), the missing file failed at Download and the damaged PDF at Read text without stopping the others; queueing again added 0; a second pass over unchanged files skipped them (48 passages before and after); pause held a queued GR; a restart while reading pages canceled that run and the GR was indexed again with new passage ids; failures were retried as "retry" runs.
- [~] **C.08 New GRs indexed as they arrive** (§2.3, was 2.06). Built 21 Dec 2026 (`a24752e`): while the flag `knowledge.auto_queue` is on (it is), the knowledge worker queues every GR in `grs` not queued yet, once a minute. Not ticked: no new GR has reached v2 since the backfill, so the 15-minute check has not been seen on a real one.
  Done when: a GR from a v2 scrape can be searched within 15 minutes.
- [x] ~~**C.09 Load about 500 recent GRs**~~ (21 Dec 2026: `backfill.py --pages 50` saved 500 GRs of 9-21 Dec; 503 of 506 indexed = 99.4%, 3 failed with reasons shown: a TLS error at download (indexed on retry) and two pages where OCR hit its output limit: one repeated a table line for 500,000 characters (now retried, then cut at the repetition), one passed on a later try. 9.7 s per GR one at a time (90th percentile 17.7 s), 4.5 pages and $0.0069 per GR, almost all OCR; $3.57 in all. Whole archive of 55,082 GRs: about $380 and, at 3 at a time, about 2 days.) and measure the cost and time per GR, with an estimate for the full archive. Expect OCR on nearly every page (C.04): about $0.001 a page, so roughly $2-3 for 500 GRs. v2's `grs` only goes back to 21 Dec 2026 and v1's Supabase holds 76 GRs, so the 500 must be scraped by date; the worker scraper returned today's list when asked for 2011 and 2016, so check its date filter first.
  Done when: at least 95% are indexed, every failure has a reason, and you have the estimate (D3).

### Step 3: Answers

- [x] ~~**C.10 Search**~~ (§2.5, was 2.13). C.12 baseline: right GR in the top 5 for 30/30. Built 21 Dec 2026: `knowledge/search.py`, `POST /search`. On the 14 C.06 questions whose GR was indexed: right GR in the top 5 for 14/14, first for 12/14 after reranking (Gemini Flash-Lite as reranker; the Vertex ranking API is not tried yet); about $0.005 a search. The full check waits for C.12's test set. Understand the question (language, department, district, dates, GR number), search by meaning and keywords, then rerank. An exact GR number always finds that GR.
  Done when: the right GR is in the top 5 for at least 80% of the C.12 questions whose GR is indexed.
- [x] ~~**C.11 Cited answers**~~ (§2.5, was 2.14). C.12 baseline: every citation real (30/30), 10/10 unanswerable refused. Built 21 Dec 2026: `knowledge/answer.py`, `POST /answer`. Claims cite numbered passages; links, unknown passages and unsupported claims (a Flash-Lite check) fail, the answer is rewritten once, then failing claims are left out ("partial") or it says no evidence was found. On 18 indexed C.06 questions the right GR was cited in 18/18 answers, 5/5 unanswerable questions were refused (one was an injection attempt), 4 answers were rewritten once, none trimmed; about 9 s and $0.016 an answer (Gemini 3.5 Flash writes). The full check waits for C.12. Answers in the language of the question. Every claim cites a GR and page, citations are checked before the answer is shown, and "no evidence found" is said plainly. Text inside documents is never treated as an instruction.
  Done when: every citation in the C.12 answers points to a real passage, and questions with no evidence get no invented answer.
- [x] ~~**C.12 First test set**~~ (21 Dec 2026: `knowledge/evals/questions.json`, 30 questions from 15 GRs in 15 departments that search was not tuned on, 16 English and 14 Marathi, plus 10 unanswerable; `evals/run.py` scores search, citations, key facts, language and refusals; runs kept in `evals/results/` and `evals/scores.md`. Baseline: search@5 30/30, search@1 29/30, right GR cited 30/30, key facts 30/30, citations real 30/30, refused 10/10; 9.2 s and $0.013 a question. The first run also found two faults, now fixed: long answers overflowed the citation check, and the answer model sometimes took 100 s, so it now has a 30 s limit with Flash-Lite as fallback.) 30 questions we write ourselves from indexed GRs, in both languages, plus 10 that our sources cannot answer, with a script that scores search, citations and refusals. Real officer questions come later (D1, C.21).
  Done when: one command prints the scores, and they are kept for comparison.

### Step 4: Web chat (first usable version)

- [x] **C.28 Sign in with mobile number and password** (added 18 Dec 2026), beside the WhatsApp code, so people can sign in when codes can't be sent. Do it before C.14: chat needs sign-in.
  Built 22 Dec 2026: migration `006_passwords.sql` (v2's own Postgres never had the plain `password` column, so there was nothing to clear); `api/test/` covers the lock, takeover, forgot password and change password against a real Postgres; tried in the browser locally. A stranger who signs up with someone's number loses the password and every session as soon as the owner confirms the number by code.
  - Sign up with a mobile number and password, or add a password in My alerts. Someone signed in can change it.
  - Passwords are stored only as salted hashes, in a new column (`003_password.sql`); the old plain `password` column is cleared and dropped.
  - A number that already has a profile needs a WhatsApp code once before a password can be set, so nobody can take over another person's profile. "Forgot password" works the same way.
  - A number that was never confirmed by code can use chat, but gets no WhatsApp alerts until it is confirmed.
  - Repeated wrong passwords lock the number for a while, and the message never says whether a number is registered.
  Done when: a new user signs up, signs out and signs in with no code; taking over an existing number is refused; and tests cover the lock.
- [x] **C.13 Chat storage and audit** (§2.6, was 2.16). Conversations, messages with citations, and a log of what was searched, the model, time and cost. Users can delete their own conversations.
  Done when: a conversation can be reopened later, and every answer can be traced to its passages.
  Built 22 Dec 2026: migration `007_chat.sql` (`chat_conversations`, `chat_messages`, `chat_audit`), `api/chat.js`, and the knowledge service's `POST /chat`. An answer keeps a copy of each passage it cites, so it reads the same after a re-index; its audit row has the passage ids, the GRs found and cited, what search understood, the models and prompt versions, tokens, cost (added up as the calls are made, `ai.track`) and time. Follow-ups send the last 3 turns; one Flash-Lite call rewrites the question to stand alone before searching, and the answer keeps the language it was asked in. Deleting a conversation keeps its audit rows without the question (for limits and spend). Tests: `api/test/chat_flow.test.mjs` and `knowledge/tests` (follow-ups, the stream).
- [x] **C.14 Chat page** (§2.6, was 2.18). New chat, history and follow-up questions. The answer appears as it is written. A citation opens the GR at that page. Each answer says "check before official use", and warns that newer GRs may have changed it until C.19 is done.
  Done when: a question, a follow-up and opening a citation all work on phone and desktop, in both languages.
  Built 22 Dec 2026: `/chat` (nav "Ask about GRs"), with a history list (a drawer on phones), new question, follow-ups, delete, and "N of 20 questions left today". One change from the wording: answers are checked before they are shown (C.11), so the page streams each step as it happens (searching, writing, checking, rewriting) and then shows the checked answer, rather than unchecked text word by word. Each statement has numbered citations; a citation opens a viewer with the passage, its page and section, and buttons for our copy of the PDF at that page (`/api/kb/documents/<id>/file#page=N`) and the official copy. Every answer carries the "check before official use / a newer GR may have changed this" line, in its own language. Tried in Chrome with a stub knowledge service: English and Marathi questions, a follow-up, a citation, signing in from the chat and back, at desktop and 390 px widths. Not yet tried on the v2 site with real answers: that is Gate C1.
- [x] **C.15 Access and limits** (§2.6, part of 2.16). Applies D2: every signed-in user, 20 questions a day each to start with, plus a daily limit on total spend.
  Done when: someone not signed in or over a limit gets a clear message and no AI call is made.
  Built 22 Dec 2026 (`api/chat.js`; the settings are in `app_settings`, migration 007). Before any AI call the API checks: signed in; chat switched on; the person's questions today (IST) under `chat.daily_questions` (20); all answers' cost today under `chat.daily_spend_usd` (**$5 to start, my guess until D3 sets the budget**: about 300-400 answers); and no other question of theirs still being answered. Failed answers count toward the spend but not toward the person's 20. The admin Chat page shows today's questions, people, spend and failures, the last 14 days, and changes the limits or switches the chat off. Tests in `api/test/chat_flow.test.mjs` check that nothing reaches the knowledge service when a limit is hit.
- [x] **C.16 Answer feedback** (new). Helpful / Wrong / Missing something, with a comment, listed in admin beside the question and its sources.
  Done when: a "Wrong" answer appears in admin and can be added to the test set.
  Built 22 Dec 2026 (migration `008_chat_feedback.sql`). Under each answer: Helpful, Wrong or Missing something; Wrong and Missing ask for an optional comment; pressing the chosen one again removes it. The admin Chat page lists feedback (to review, by rating) with the question, the comment, the answer and the full text of its sources, what was searched, the GRs found, models, cost and time. "Add to test set" saves the question with its language, the GR that answers it (or none, for a question that must get "no evidence") and key facts to `kb_eval_questions`; `docker exec mahasandesh2-knowledge python evals/run.py --with-added` scores them with `questions.json` (without the flag, scores stay comparable with earlier runs). Tried in Chrome with a stub knowledge service: a Wrong rating with a comment showed in admin and was added as test question #1.
- [x] **C.17 Admin: Knowledge page** (new). What is indexed, waiting or failed, by source. Upload a document with its type and licence, re-index, or remove.
  Done when: an uploaded circular can be cited in chat, and after removal it no longer can.
  Built 22 Dec 2026 (`knowledge/documents.py`, migration `009_kb_removed.sql`, admin `/admin/knowledge`). Counts by source (indexed, waiting, indexing, failed, removed) and a filterable, searchable list of documents with their kind, number, pages, licence, passages and error. "Upload a document" takes a PDF (up to 50 MB, the nginx limit on AG2) with its title, kind (circular, notification, order, act, rule, guideline, report...), language, licence (required), and optional number, date, English title and issuer; it is saved as our copy under source `admin-upload` and indexed by the same worker as GRs (an upload keeps the title it was given; without a number it gets `U-<date>-<hex>`). Answers name it by its kind ("Circular WRD/2026/45") instead of "GR". "Remove" (asks once more) deletes its pages, passages and index points and keeps the row and file, so the chat cannot find or cite it, its PDF link answers 404, and auto-queue does not bring a GR back; "Restore" / "Re-index" index it again from our copy. Tried in Chrome against the real knowledge service locally (Qdrant in memory, Gemini replaced by fakes): an uploaded circular was indexed in seconds and cited in the chat as "Circular WRD/2026/45"; after Remove the same question got "No evidence found" and the PDF link 404; Restore made it citable again. Not yet tried on v2 with real OCR and answers.
- [ ] **Gate C1:** you try it on the v2 site and accept the answers. It is open to every signed-in user from launch (D2); officers' real questions are tested in C.21.

### Step 5: Whole archive

- [ ] **C.18 Load the full GR archive** (§2.3, was 2.05) by date range, slowly, without sending alerts. Needs D3 and X4.
  Done when: one month's count matches the official site and at least 95% are indexed.
- [ ] **C.19 Which GR is current** (§2.4, was 2.12). Links for amended, superseded and withdrawn GRs; admin confirms doubtful ones. Answers prefer the current GR and say when an older one was replaced.
  Done when: for 20 known chains, chat never presents a replaced GR as current.
- [ ] **C.20 Archive search and GR page** (§2.7, was 2.19 and 2.20). Search by meaning as well as words. The GR page shows its version chain and related GRs. Needs 1.16 and 1.17.
  Done when: a question in plain words finds the right GR, and its page shows what replaced it.
- [ ] **C.21 Full test set in CI** (§2.8, was 2.15). Adds the real questions from D1, up to 100 in all; a prompt or model change that lowers the score is blocked.
  Done when: a deliberately bad prompt fails the run.

### Step 6: More sources and WhatsApp

- [ ] **C.22 Access terms** for each legal source, checked and recorded (§2.4, was 2.07). (see M.02 and M.12 in [todo.md](todo.md))
  Done when: every source below has a recorded yes or no.
- [ ] **C.23 Department circulars** (§2.4, was 2.11).
  Done when: new circulars are indexed on a schedule and cited in chat.
- [ ] **C.24 Maharashtra and India eGazette** (§2.4, was 2.08).
  Done when: as C.23, for gazette notifications.
- [ ] **C.25 India Code: Acts and rules** (§2.4, was 2.09).
  Done when: a question about an Act cites the section.
- [ ] **C.26 Supreme Court and Bombay High Court** (§2.4, was 2.10). (see M.17 and M.18 in [todo.md](todo.md))
  Done when: a judgment is cited with its paragraph or page.

**Legal pillar sources** (Law rows of [four-pillar-sources.xlsx](four-pillar-sources.xlsx); the S number is the sheet's No.). Each source is done when its access terms are recorded (C.22) and its documents are indexed and cited in chat.
  - [ ] **S.01 GRs: National**: Gazette of India, https://egazette.gov.in/Default.aspx (C.24). Same link as S.03: confirm where national GRs are published, or merge with S.03
  - [~] **S.02 GRs: State**: Maharashtra GR portal, https://gr.maharashtra.gov.in/1145/Government-Resolutions. Already scraped for alerts; indexing is C.04 to C.09, whole archive C.18
  - [ ] **S.03 Gazette notifications: National**: Gazette of India, https://egazette.gov.in/Default.aspx (C.24)
  - [ ] **S.04 Gazette notifications: State**: Maharashtra Gazette (DGPS), https://dgps.maharashtra.gov.in (C.24)
  - [ ] **S.05 Supreme Court orders**: Supreme Court judgments, https://sci.gov.in/judgements-judgement-date (C.26)
  - [ ] **S.06 High Court orders**: Bombay High Court order search, https://bombayhighcourt.nic.in/ord_qrywebcase.php (C.26)
  - [ ] **S.07 Acts**: India Code, https://www.indiacode.nic.in/community-list (C.25)
  - [ ] **S.08 Rules**: National Portal, Acts and Rules, https://india.gov.in/my-government/acts-and-rule (C.25)
  - [ ] **S.09 Regulations**: National Portal, Acts and Rules, https://india.gov.in/my-government/acts-and-rule (C.25). Same link as S.08
  - [ ] **S.10 Circulars**: Maharashtra government portal, https://www.maharashtra.gov.in/1145/Government-Resolutions (C.23). The link opens the GR list, not circulars: find the circulars page
- [ ] **C.27 WhatsApp chat** (§2.6, was 2.17): a short answer plus a link to the full one. Needs 1.07, 1.08 and 1.11.
  Done when: a question from a test phone gets a cited answer and a working link.
- [ ] **Gate 2:** citation completeness meets the agreed target; news licences cleared (X5).

Statistics, best practice and news (Phase 3), then research and officers' own files (Phase 4), plug into the same index and chat.

---

## Phase 1: GR alert service and pilot (after chat, or alongside it)

### Data foundation (§1.1)

- [x] ~~**1.01 Stop deleting GRs.** `GR_RETENTION_DAYS=0` means "keep forever" and is the default~~ (18 Dec 2026, `2cc814e`; tested, deployed to v2)
  The production worker runs from `main`, so it keeps deleting GRs older than 30 days until v2 replaces it.
- [x] ~~**1.27 Don't miss GRs on busy days.**~~ (21 Dec 2026: checked and built. The 2-page stop came from the Next link applying the injected date fields, so the scraper relied on the captcha loophole; real losses were worker stalls and GRs listed hours late, e.g. 34 Revenue GRs on 18 Dec. Now: plain list only; the regular scrape reads until past today's GRs plus a page, sweeps read 15 pages hourly and 60 nightly; new GRs from today or the previous working day are alerted, older ones saved quietly; System health warns after 30 minutes without a good check. 1.07 then made GRs save while WhatsApp is down.) Check, then choose a strategy. Each scrape (every 10 minutes) reads only the first 2 pages of the GR site's list, about the newest 20 GRs: the date filter it was built on never applies, because Search needs a captcha (see `worker/docs/SCRAPER_STRATEGY.md`, checked 21 Dec 2026). The list is newest first, by date, then grouped by department, so a GR can be missed if more than about 20 arrive between two scrapes, or if a department's upload lands behind others of the same date. 18 Dec 2026 had about 100 GRs.
  First check: compare a day's GRs on the site (all its list pages for that date) with what `grs` holds, for a few busy days, and look at how often scrapes find more than 15 new GRs. Options to weigh: read pages until a whole page is already known plus a margin; a deeper sweep every hour or night (as `backfill.py --pages N` does) without alerts for old GRs, or with them; how late alerts may be; how hard we may load the site. Never work around the captcha.
  Done when: the check's numbers are written down, a strategy is chosen and built, and a test day with more than 20 GRs is fully captured.
- [ ] **1.02 Migration `db/migrations/006_phase1.sql`** (003 to 005 are taken by C.07, C.08 and 1.07). New `grs` columns (including `classification`), the tables `deliveries`, `wa_messages`, `saved_grs`, `alert_feedback`, `crux_reviews`, and the user columns for language and WhatsApp opt-in. (The `messaging_consent` columns already exist in `001_core.sql`.)
  Done when: the API applies it on start-up and a test row saves in each table.
- [ ] **1.03 Save the classification** (intent, audience, beneficiaries, geography, amendment flag) and `detected_at` with each new GR.
  Done when: a staging scrape stores them.
- [ ] **1.04 Record AI use.** Log every Gemini call in the worker and translator to `ai_usage` (created in C.01): model, tokens, cost, purpose.
  Done when: one scrape and one translation both appear with a cost.

### Full text and crux (§1.2)

- **1.05** moved to C.04.
- [ ] **1.06 Generate the crux** in English and Marathi from title plus the full text from C.04, with glossary terms and a stored prompt version. Keep the regex shortcut and `summary_en`.
  Done when: new staging GRs have a complete crux in both languages, and matching tests pass.

### Delivery (§1.3, §1.4)

- [~] **1.07 Delivery queue.** The notifier writes `deliveries` rows with the match reason instead of sending. ~~Also remove the rule that refuses to save new GRs while the sender is down.~~ (21 Dec 2026: done. New GRs are always saved; while the sender is down their alerts wait in `pending_alerts` (migration 005, with the classification) and go out after the first scrape once it is back, or are dropped after 3 days. The wait for the sender is capped at 60 s, which ended the stall where a phone waiting for a QR blocked every later scrape. Still to do: the `deliveries` queue.)
  Done when: with the sender off, GRs are saved and alerts wait as `queued`.
- [ ] **1.08 Dispatcher.** Send queued rows with retries and backoff, without duplicates, and put the senders behind one interface.
  Done when: the sender comes back and the queue drains once; state tests pass.
- [ ] **1.09 Alert templates** in English and Marathi carrying the crux, with **Detail**, **Save** and **Not for me** buttons. Submit to WhatsApp through Twilio.
  Done when: both are approved and a test number receives each.
- [ ] **1.10 Language choice** (English, Marathi or both) on the portal, used by the dispatcher.
  Done when: changing it changes the next alert.
- [ ] **1.11 WhatsApp webhook:** check Twilio's signature, log to `wa_messages`, update delivery status.
  Done when: a real alert moves from sent to delivered to read, and a bad signature is refused.
- [ ] **1.12 Replies:** STOP/START, the Save and Not for me buttons, and a holding reply to free text. Respect the 24-hour window.
  Done when: each reply changes the right record from a test phone.
- [ ] **1.13 "Detail" analysis (§1.5).** Generate on request, cite a page for every point, cache it, and reply with a link to the GR page. Needs 1.16 for the link.
  Done when: pressing Detail returns a cited analysis, and a second press uses the cached copy.
- [ ] **1.14 SMS fallback** after repeated WhatsApp failure or for people not on WhatsApp. Needs X2.
  Done when: a forced WhatsApp failure arrives as an SMS.

### Portal and admin (§1.6)

- [ ] **1.15 Saved GRs:** API and a list in My alerts.
  Done when: a GR saved on WhatsApp shows on the portal and can be removed.
- [ ] **1.16 GR page:** crux, detail, PDF and translation link, with `GET /api/grs/:ref`.
  Done when: the link from an alert opens it on a phone.
- [ ] **1.17 All GRs page** with text search and filters (the "See all GRs" link).
  Done when: a Marathi word from inside a GR finds it.
- [ ] **1.18 Real alerts-a-week estimate** from the last 90 days of GRs, replacing the illustrative formula. Needs stored classifications to build up (1.03).
  Done when: the figure matches a hand count for one profile.
- [ ] **1.19 Admin: GRs and delivery.** 7-day figures, status filters, who matched and why, who was skipped and why, delivery log, "Send waiting".
  Done when: figures agree with the `deliveries` table.
- [ ] **1.20 Admin: intent breakdown** from stored data, by department and period.
  Done when: totals equal the GRs counted.
- [ ] **1.21 Admin: subscriber detail** shows recent alerts with reasons, and consent.
  Done when: a test subscriber's alerts appear.
- [ ] **1.22 Admin: System health** adds AI spend against budget, recent events, and the waiting count in the red banner.
  Done when: stopping the sender shows the banner with the right count.
- [ ] **1.23 Admin: crux review queue** for accuracy sampling.
  Done when: a verdict is saved and counted.

### Pilot (§1.7, §1.8)

- [ ] **1.24 Pilot figures:** delivery time, relevance, crux accuracy, weekly active users.
  Done when: all four show in admin.
- [ ] **1.25 Tests in CI:** matching, queue, webhook signature, PDF fixtures.
  Done when: CI runs them on every push.
- [ ] **1.26 Go live:** merge `v2` to `main`, run the migration and settings in production, update `CLAUDE.md`.
  Done when: a real GR reaches a pilot user from production.
- [ ] **Gate 1:** nodal officer accepts delivery time and crux accuracy.

---

## Phase 2: GR archive, Legal pillar and cited chat

All of it (2.01 to 2.20 and Gate 2) moved to the chat track above.

## Phase 3: Evidence, Practice and News

- [ ] **3.01** Evidence connectors: Economic Surveys, NFHS, PLFS/NSS, SDG and NITI, Yojana/Kurukshetra (§3.1). One task per source below (Evidence rows of [four-pillar-sources.xlsx](four-pillar-sources.xlsx)); each is done when its access terms are recorded, its documents are indexed, and its figures go into `indicators` (3.02) where it has any.
  - [ ] **S.11 Economic Survey: Union**: Economic Survey 2025-26, https://www.indiabudget.gov.in/economicsurvey/ (see M.14 in [todo.md](todo.md))
  - [ ] **S.12 Economic Survey: State**: Economic Survey of Maharashtra 2025-26 (PDF), https://mls.org.in/PDF2026/budjet/ESM_25_26_Eng%20Book.pdf. A single year's PDF: find where each year is published
  - [ ] **S.13 NFHS survey rounds**: NFHS-6, https://rchiips.org/NFHS/nfhs6.shtml, and NFHS-5 fact sheets, https://rchiips.org/NFHS/factsheet_NFHS-5.shtml
  - [ ] **S.14 NSS survey rounds**: MoSPI survey compendium (PDF), https://mospi.gov.in/sites/default/files/publication_reports/HSD%20Final%20Compendium.pdf. PLFS (§3.1) has no row yet
  - [ ] **S.15 NITI Aayog reports**: https://www.niti.gov.in/reports (see M.13 in [todo.md](todo.md))
  - [ ] **S.16 SDG India Index**: NITI Aayog SDG page, all editions, https://niti.gov.in/index.php/divisions/division/sustainable-development-goal
  - [ ] **S.17 Yojana**: Publications Division archives, https://www.publicationsdivision.nic.in/journals/index.php?route=page%2Farchives
  - [ ] **S.18 Kurukshetra**: Publications Division archives, same link as S.17
- [ ] **3.02** `indicators` table and the lookup tool for answers: source, year, geography, definition (§3.1)
- [ ] **3.03** Release alerts to the departments that own each indicator (§3.1)
- [ ] **3.04** Practice connectors, source-type labels and the comparison table (§3.2). One task per source below (Practice rows of [four-pillar-sources.xlsx](four-pillar-sources.xlsx)); each is done when its access terms are recorded and its documents are indexed with a source-type label.
  - [ ] **S.19 World Bank: best practices**: Open Knowledge Repository, https://openknowledge.worldbank.org/ (see M.15 in [todo.md](todo.md))
  - [ ] **S.20 Other MDBs: best practices**: ADB reports, https://www.adb.org/publications/reports
  - [ ] **S.21 International case studies**: UN good practices in public governance (PDF), https://desapublications.un.org/file/1111/download
  - [ ] **S.22 National case studies**: NITI Aayog best practices compendium 2023 (PDF), https://niti.gov.in/sites/default/files/2023-05/Best-Practices.pdf
  - [ ] **S.23 State case studies**: NITI Aayog good practices resource book 2015 (PDF), https://www.niti.gov.in/sites/default/files/2019-01/Resource_Book_on_Good_Practices.pdf
  - [ ] **S.24 Programme evaluations**: 3ie impact evaluations, https://3ieimpact.org/evidence-hub/publications/impact-evaluations, and World Bank Independent Evaluation Group, https://ieg.worldbankgroup.org/node/97
  - [ ] **S.25 Documented practice**: ADB South Asia working papers, https://www.adb.org/publications/series/south-asia-working-papers?page=1
  - [ ] **S.26 Relevant news extracts: global**: current reports by UN agencies, https://www.un.org/en/media/accreditation/reports.shtml. Labelled as news feature
  - [ ] **S.27 Relevant news extracts: local**: News On AIR, https://www.newsonair.gov.in. Labelled as news feature; check its terms with X5
- [ ] **3.05** News ingestion at 5:00 am. Needs X5 (§3.3)
- [ ] **3.06** News processing: clusters, tags, tone, topic trend, links to GRs (§3.3)
- [ ] **3.07** Topic-to-department map, editable in admin; followed topics (§3.4)
- [ ] **3.08** Related-department alerts (§3.4)
- [ ] **3.09** Proximity data and urgency tiers (§3.5)
- [ ] **3.10** Morning digest: 7:30 WhatsApp template and portal page (§3.6)
- [ ] **3.11** Collector brief and on-demand chronology (§3.6)
- [ ] **3.12** Comparison of policies across States (§3.7)
- [ ] **Gate 3:** licences cleared for research sources (X6)

## Phase 4: Research and decision briefs

- [ ] **4.01** Open-access research connectors; licensed journals only under agreement. Needs X6 (§4.1). One task per source below (Research rows of [four-pillar-sources.xlsx](four-pillar-sources.xlsx)); each is done when its access terms are recorded and its documents are indexed with a quality grade (4.02). "Test before sharing" is the sheet's note: the link needs checking first.
  - [ ] **S.28 Lancet**: Lancet Regional Health Southeast Asia, https://www.thelancet.com/journals/lansea/home. Test before sharing; licensed journal
  - [ ] **S.29 Nature**: research articles, https://www.nature.com/nature/research-articles. Test before sharing; licensed journal
  - [ ] **S.30 Science**: https://www.science.org/journal/science. Test before sharing; licensed journal
  - [ ] **S.31 BMJ**: BMJ research, https://www.bmj.com/research. Licensed journal
  - [ ] **S.32 JAMA**: https://jamanetwork.com/journals/jama. Test before sharing; licensed journal
  - [ ] **S.33 WHO research**: WHO IRIS repository, https://iris.who.int
  - [ ] **S.34 WHO guidance**: WHO guidelines, https://www.who.int/publications/guidelines/en/
  - [ ] **S.35 WHO evidence reviews**: Alliance for Health Policy and Systems Research, https://ahpsr.who.int/publications/i. The link looks cut short: check it
  - [ ] **S.36 UNICEF**: UNICEF reports, https://www.unicef.org/reports
  - [ ] **S.37 UNDP**: UNDP India publications, https://www.undp.org/india/publications
  - [ ] **S.38 UNESCO**: UNESDOC digital library, https://unesdoc.unesco.org
  - [ ] **S.39 WEF**: WEF reports, https://www.weforum.org/reports
  - [ ] **S.40 TISS**: working paper series, https://tiss.ac.in/view/6/research/tiss-working-paper-series/, and Indian Journal of Social Work, https://journals.tiss.ac.in/ijsw/index.php/ijsw/issue/archive
  - [ ] **S.41 IISc**: IISc ePrints, https://eprints.iisc.ac.in/
  - [ ] **S.42 IIMs**: IIM Ahmedabad working papers, https://econpapers.repec.org/paper/iimiimawp/. Test before sharing
- [ ] **4.02** Research quality grading (§4.2)
- [ ] **4.03** Global report scanning with page-numbered alerts (§4.3)
- [ ] **4.04** Decision brief: WhatsApp short form, portal page, Word and PDF export (§4.4)
- [ ] **4.05** Drafting: office notes, briefing papers, meeting briefs, action plans (§4.5)
- [ ] **4.06** Risk flags and conflicts between pillars (§4.6)
- [ ] **4.07** Officer uploads, private to the user or organisation (§4.7)
- [ ] **4.08** DPDP Act work: consent records, retention, access logs (Gate 4)
- [ ] **Gate 4:** security and data-protection review passed

## Phase 5: Scale-up

- [ ] **5.01** Organisations, licences, memberships and roles
- [ ] **5.02** Per-user admin accounts with saved sessions, replacing the shared login
- [ ] **5.03** Organisation-scoped uploads and analytics, with tests that one cannot see another
- [ ] **5.04** Run several dispatchers and knowledge servers safely (queue locking)
- [ ] **5.05** Data residency: confirm AG2's location and decide model by model (`gemini-3.1-flash-lite` is `global` only)
- [ ] **5.06** Success dashboard (six indicators), source freshness, scheduled evals, security log review
- [ ] **5.07** Scheduled backups for Qdrant and GCS, plus a regular restore drill (Postgres is C.29)
- [ ] **5.08** User guide, training material and phase report template; add districts
- [ ] **5.09** Air-gapped option: written assessment only
