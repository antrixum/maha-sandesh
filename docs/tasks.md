# Task list: governance intelligence platform

Built from [implementation-plan.md](implementation-plan.md); the section numbers (§) point there for detail. The chat track comes first, then Phase 1. Work from top to bottom within each unless a task says otherwise.

**How we track:** `[ ]` to do, `[~]` started or partly built, `[x]` ~~done~~. A task is ticked only when its "Done when" check has passed. The tick line gets the date and commit. "Built" items below were checked in the code on 18 Dec 2026, not tested on the live site.

**Next task: C.04** (C.01 waits for you to run the SQL)

**Branch:** all work happens on `v2`. `main` stays untouched.

## Where the plan has changed

- **WhatsApp goes through Twilio**, not the Meta Cloud API directly (commit `293fa77`). §1.4 is adapted: Twilio templates, Twilio status callbacks and Twilio signature checks.
- **The redesign is already built** on `v2`, so §1.6 is reduced to the screens that were waiting for data.
- **Chat comes first** (decided 18 Dec 2026). The plan puts it after all of Phase 1; it now has its own track, with tasks for embedding, managing the knowledge base and answer feedback that the plan lacked.
- **Added: save the GR classification.** The plan omits it, but intent, audience and geography are never stored, and match reasons, the intent breakdown and the alerts-a-week estimate all need them (1.03).

## Already built (v2 branch)

- [x] ~~Portal redesign: home, sign-up choices, sign-in, my alerts, translate, how matching works, phone layout~~ (`f82f33f`)
- [x] ~~Terms, Privacy and SMS consent pages restyled~~ (`f82f33f`)
- [x] ~~Sign-in by WhatsApp code; birth-year and password login removed~~ (`f82f33f`; from Phase 5)
- [x] ~~Public list of latest GRs, `GET /api/grs`~~ (`f82f33f`; search and more filters are 1.17)
- [x] ~~Admin redesign: Subscribers, subscriber detail, GRs, System health, sender-down banner, "Check for new GRs now"~~ (`10810d9`)
- [x] ~~Portal and admin combined into one React + TypeScript app in `web/`~~ (18 Dec 2026)
- [x] ~~Choice of sender (Twilio or linked phone) for alerts, with tests~~ (`293fa77`)

## Outside work to start now (owner: you)

These have long lead times and hold up later tasks.

- [~] **X1** WhatsApp sign-in code template `mahasandesh_signin_code`: confirm approval, then set `TWILIO_CODE_CONTENT_SID` on the server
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

- [~] **C.01 Migration `db/migrations/001_knowledge.sql`** (§2.1, was 2.03). Tables `kb_sources`, `kb_documents`, `kb_pages`, `kb_chunks`, `kb_relations`, `ai_usage`, with staging and production names.
  Written and tested on a local Postgres (18 Dec 2026); waiting for you to run it.
  Done when: you have run it in Supabase and `001_knowledge_check.sql` shows 12 rows, all ok.
- [~] **C.02 Knowledge service** (§2.1, was 2.01). `knowledge/`: FastAPI, Dockerfile, internal key, `/health`, CI build and hub entry, for v2 only. Every Gemini call is logged to `ai_usage` with tokens and cost.
  Running on AG1 since 18 Dec 2026; key checks, the API connection and real Gemini calls work. Still to do: run C.01, then `docker exec mahasandesh2-knowledge python check_ai.py` must say `logged: True` twice.
  The hub branch `mahasandesh2-knowledge` must be merged to the hub's `main` before anyone runs Deploy App Group 1, or that deploy removes both new containers.
  Done when: it runs on AG1, the API can reach it, the public cannot, and System health shows it.
- [x] ~~**C.03 Qdrant on AG1** (§2.1, was 2.02) with its own volume, not public. Collection `kb_chunks` with meaning and keyword vectors, and filters for department, district, date, source type and status~~ (18 Dec 2026, `a98855d`; a test passage was found both ways on the server, also after a restart)

### Step 2: Small index (about 500 recent GRs)

- [ ] **C.04 Full text** (§1.2, was 1.05). Download the GR PDF, extract text page by page, OCR the scans, and detect PDFs whose old Marathi fonts extract as garbage so they go to OCR too. Keep the original file: a volume on AG1 until X4 is ready.
  Done when: a text PDF, a scanned PDF and an old-font PDF (if one is found) all give readable Marathi with correct page numbers.
- [ ] **C.05 Passages** (§2.2, part of 2.04). Split by clause and paragraph. Each passage keeps its page, section, GR number, department and date.
  Done when: 10 GRs checked by hand have no passage cut mid-clause or with a wrong page.
- [ ] **C.06 Embedding** (new). Test `gemini-embedding-001` on our own data: do English questions find Marathi GRs? Choose the vector size, and store model and size with each passage. Add a command that re-indexes everything into a new collection and switches over when ready.
  Done when: results for each option are written down, one is chosen, and a re-index runs without search going down.
- [ ] **C.07 Indexing pipeline** (§2.2, rest of 2.04). Fetch, extract, split, embed, store. Skips unchanged files, retries failures, and can be stopped and resumed.
  Done when: running it twice adds nothing the second time, and a broken PDF is recorded as failed without stopping the rest.
- [ ] **C.08 New GRs indexed as they arrive** (§2.3, was 2.06).
  Done when: a GR from a v2 scrape can be searched within 15 minutes.
- [ ] **C.09 Load about 500 recent GRs** and measure the cost and time per GR, with an estimate for the full archive.
  Done when: at least 95% are indexed, every failure has a reason, and you have the estimate (D3).

### Step 3: Answers

- [ ] **C.10 Search** (§2.5, was 2.13). Understand the question (language, department, district, dates, GR number), search by meaning and keywords, then rerank. An exact GR number always finds that GR.
  Done when: the right GR is in the top 5 for at least 80% of the C.12 questions whose GR is indexed.
- [ ] **C.11 Cited answers** (§2.5, was 2.14). Answers in the language of the question. Every claim cites a GR and page, citations are checked before the answer is shown, and "no evidence found" is said plainly. Text inside documents is never treated as an instruction.
  Done when: every citation in the C.12 answers points to a real passage, and questions with no evidence get no invented answer.
- [ ] **C.12 First test set** (§2.8, start of 2.15). 30 questions we write ourselves from indexed GRs, in both languages, plus 10 that our sources cannot answer, with a script that scores search, citations and refusals. Real officer questions come later (D1, C.21).
  Done when: one command prints the scores, and they are kept for comparison.

### Step 4: Web chat (first usable version)

- [ ] **C.28 Sign in with mobile number and password** (added 18 Dec 2026), beside the WhatsApp code, so people can sign in when codes can't be sent. Do it before C.14: chat needs sign-in.
  - Sign up with a mobile number and password, or add a password in My alerts. Someone signed in can change it.
  - Passwords are stored only as salted hashes, in a new column (`003_password.sql`); the old plain `password` column is cleared and dropped.
  - A number that already has a profile needs a WhatsApp code once before a password can be set, so nobody can take over another person's profile. "Forgot password" works the same way.
  - A number that was never confirmed by code can use chat, but gets no WhatsApp alerts until it is confirmed.
  - Repeated wrong passwords lock the number for a while, and the message never says whether a number is registered.
  Done when: a new user signs up, signs out and signs in with no code; taking over an existing number is refused; and tests cover the lock.
- [ ] **C.13 Chat storage and audit** (§2.6, was 2.16). Conversations, messages with citations, and a log of what was searched, the model, time and cost. Users can delete their own conversations.
  Done when: a conversation can be reopened later, and every answer can be traced to its passages.
- [ ] **C.14 Chat page** (§2.6, was 2.18). New chat, history and follow-up questions. The answer appears as it is written. A citation opens the GR at that page. Each answer says "check before official use", and warns that newer GRs may have changed it until C.19 is done.
  Done when: a question, a follow-up and opening a citation all work on phone and desktop, in both languages.
- [ ] **C.15 Access and limits** (§2.6, part of 2.16). Applies D2: every signed-in user, 20 questions a day each to start with, plus a daily limit on total spend.
  Done when: someone not signed in or over a limit gets a clear message and no AI call is made.
- [ ] **C.16 Answer feedback** (new). Helpful / Wrong / Missing something, with a comment, listed in admin beside the question and its sources.
  Done when: a "Wrong" answer appears in admin and can be added to the test set.
- [ ] **C.17 Admin: Knowledge page** (new). What is indexed, waiting or failed, by source. Upload a document with its type and licence, re-index, or remove.
  Done when: an uploaded circular can be cited in chat, and after removal it no longer can.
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

- [ ] **C.22 Access terms** for each legal source, checked and recorded (§2.4, was 2.07).
  Done when: every source below has a recorded yes or no.
- [ ] **C.23 Department circulars** (§2.4, was 2.11).
  Done when: new circulars are indexed on a schedule and cited in chat.
- [ ] **C.24 Maharashtra and India eGazette** (§2.4, was 2.08).
  Done when: as C.23, for gazette notifications.
- [ ] **C.25 India Code: Acts and rules** (§2.4, was 2.09).
  Done when: a question about an Act cites the section.
- [ ] **C.26 Supreme Court and Bombay High Court** (§2.4, was 2.10).
  Done when: a judgment is cited with its paragraph or page.
- [ ] **C.27 WhatsApp chat** (§2.6, was 2.17): a short answer plus a link to the full one. Needs 1.07, 1.08 and 1.11.
  Done when: a question from a test phone gets a cited answer and a working link.
- [ ] **Gate 2:** citation completeness meets the agreed target; news licences cleared (X5).

Statistics, best practice and news (Phase 3), then research and officers' own files (Phase 4), plug into the same index and chat.

---

## Phase 1: GR alert service and pilot (after chat, or alongside it)

### Data foundation (§1.1)

- [x] ~~**1.01 Stop deleting GRs.** `GR_RETENTION_DAYS=0` means "keep forever" and is the default~~ (18 Dec 2026, `2cc814e`; tested, deployed to v2)
  The production worker runs from `main`, so it keeps deleting GRs older than 30 days until v2 replaces it.
- [ ] **1.02 Migration `db/migrations/002_phase1.sql`.** New `gov-res` columns (including `classification`), the tables `deliveries`, `wa_messages`, `saved_grs`, `alert_feedback`, `crux_reviews`, and the user columns for language and WhatsApp opt-in. Add the `messaging_consent` columns too: the API writes them, but `db/users_schema.sql` lacks them, and missing columns are silently dropped. Staging and production names.
  Done when: you have run it in Supabase and a test row saves in each table.
- [ ] **1.03 Save the classification** (intent, audience, beneficiaries, geography, amendment flag) and `detected_at` with each new GR.
  Done when: a staging scrape stores them.
- [ ] **1.04 Record AI use.** Log every Gemini call in the worker and translator to `ai_usage` (created in C.01): model, tokens, cost, purpose.
  Done when: one scrape and one translation both appear with a cost.

### Full text and crux (§1.2)

- **1.05** moved to C.04.
- [ ] **1.06 Generate the crux** in English and Marathi from title plus the full text from C.04, with glossary terms and a stored prompt version. Keep the regex shortcut and `summary_en`.
  Done when: new staging GRs have a complete crux in both languages, and matching tests pass.

### Delivery (§1.3, §1.4)

- [ ] **1.07 Delivery queue.** The notifier writes `deliveries` rows with the match reason instead of sending. Also remove the rule that refuses to save new GRs while the sender is down.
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

- [ ] **3.01** Evidence connectors: Economic Surveys, NFHS, PLFS/NSS, SDG and NITI, Yojana/Kurukshetra (§3.1)
- [ ] **3.02** `indicators` table and the lookup tool for answers: source, year, geography, definition (§3.1)
- [ ] **3.03** Release alerts to the departments that own each indicator (§3.1)
- [ ] **3.04** Practice connectors, source-type labels and the comparison table (§3.2)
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

- [ ] **4.01** Open-access research connectors; licensed journals only under agreement. Needs X6 (§4.1)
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
- [ ] **5.05** Data residency: confirm AG1's location and decide model by model (`gemini-3.1-flash-lite` is `global` only)
- [ ] **5.06** Success dashboard (six indicators), source freshness, scheduled evals, security log review
- [ ] **5.07** Backups for Supabase, Qdrant and GCS, plus a restore drill
- [ ] **5.08** User guide, training material and phase report template; add districts
- [ ] **5.09** Air-gapped option: written assessment only
