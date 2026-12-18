# Task list: governance intelligence platform

Built from [implementation-plan.md](implementation-plan.md); the section numbers (§) point there for detail. Work from top to bottom within a phase unless a task says otherwise.

**How we track:** `[ ]` to do, `[~]` started or partly built, `[x]` ~~done~~. A task is ticked only when its "Done when" check has passed. The tick line gets the date and commit. "Built" items below were checked in the code on 18 Dec 2026, not tested on the live site.

**Next task: 1.01**

## Where the plan has changed

- **WhatsApp goes through Twilio**, not the Meta Cloud API directly (commit `293fa77`). §1.4 is adapted: Twilio templates, Twilio status callbacks and Twilio signature checks.
- **The redesign is already built** on `v2`, so §1.6 is reduced to the screens that were waiting for data.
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
- [ ] **X4** GCS bucket in `asia-south1` for source documents. Blocks 2.03
- [ ] **X5** News feed licence, Marathi and English district editions. Blocks Gate 2 and 3.05
- [ ] **X6** Access terms for research sources and journals. Blocks Gate 3 and 4.01
- [ ] **X7** Fill the Terms page placeholders (contact email, phone) and set the Pro price

---

## Phase 1: GR alert service and pilot

### Data foundation (§1.1)

- [ ] **1.01 Stop deleting GRs.** Make `GR_RETENTION_DAYS=0` mean "keep forever" and the default; today the code turns 0 back into 30. Do this first: GRs older than 30 days are removed every night. The production worker runs from `main`, so the fix must go there as well as to `v2`.
  Done when: cleanup with the default deletes nothing, and both workers run the fix.
- [ ] **1.02 Migration `db/migrations/001_phase1.sql`.** New `gov-res` columns (including `classification`), the tables `deliveries`, `wa_messages`, `saved_grs`, `alert_feedback`, `crux_reviews`, `ai_usage`, and the user columns for language and WhatsApp opt-in. Add the `messaging_consent` columns too: the API writes them, but `db/users_schema.sql` lacks them, and missing columns are silently dropped. Staging and production names.
  Done when: you have run it in Supabase and a test row saves in each table.
- [ ] **1.03 Save the classification** (intent, audience, beneficiaries, geography, amendment flag) and `detected_at` with each new GR.
  Done when: a staging scrape stores them.
- [ ] **1.04 Record AI use.** Log every Gemini call in the worker and translator to `ai_usage`: model, tokens, cost, purpose.
  Done when: one scrape and one translation both appear with a cost.

### Full text and crux (§1.2)

- [ ] **1.05 Extract full text.** Download each new GR PDF; add `pdf_text.py` with text extraction and OCR for scans; save text, page count and method.
  Done when: one text PDF and one scanned PDF both give readable Marathi.
- [ ] **1.06 Generate the crux** in English and Marathi from title plus full text, with glossary terms and a stored prompt version. Keep the regex shortcut and `summary_en`.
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

- [ ] **2.01** `knowledge/` service: FastAPI, Dockerfile, internal key, CI build, hub entry (§2.1)
- [ ] **2.02** Qdrant on AG1 with a volume; `kb_chunks` collection with dense and keyword vectors (§2.1)
- [ ] **2.03** Migration `002_knowledge.sql` and raw file storage. Needs X4 (§2.1)
- [ ] **2.04** Ingestion framework: connector steps, dedupe, page-aware chunks, schedule, "Run now" in admin (§2.2)
- [ ] **2.05** Backfill old GRs by date range, without sending alerts; check one month's count against the official site (§2.3)
- [ ] **2.06** Send new GRs to the knowledge service as they arrive (§2.3)
- [ ] **2.07** Check access terms for each legal source and record them (§2.4)
- [ ] **2.08** Connector: Maharashtra and India eGazette (§2.4)
- [ ] **2.09** Connector: India Code (§2.4)
- [ ] **2.10** Connector: Supreme Court and Bombay High Court (§2.4)
- [ ] **2.11** Connector: department circulars (§2.4)
- [ ] **2.12** Version chains: amended, superseded, withdrawn; admin confirms doubtful links (§2.4)
- [ ] **2.13** Retrieval: query understanding, hybrid search, reranking (§2.5)
- [ ] **2.14** Answers with citations, a citation check, and a plain "no evidence found" (§2.5)
- [ ] **2.15** Gold set of about 100 officer questions and the eval run in CI. Start alongside 2.13 (§2.8)
- [ ] **2.16** Chat storage, audit log and per-user limits (§2.6)
- [ ] **2.17** WhatsApp chat: short answer plus link to the full one (§2.6)
- [ ] **2.18** Web chat with a source viewer that opens the cited page (§2.6)
- [ ] **2.19** Archive search by meaning as well as words (§2.7)
- [ ] **2.20** GR page: version chain and related GRs; Detail includes earlier GRs (§2.7)
- [ ] **Gate 2:** citation completeness meets the target; news licences cleared (X5)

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
