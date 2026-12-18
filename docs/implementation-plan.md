# Maha-Sandesh → Governance Intelligence Platform: phase-wise implementation plan

> **Order changed on 18 Dec 2026:** the cited chat (Phase 2) is built before the rest of Phase 1. [tasks.md](tasks.md) has the current order; migrations are numbered `001_knowledge.sql`, then `002_phase1.sql`.

## Context

`docs/governance-intelligence-platform-project-document.pdf` (Dec 2026), the deck `docs/governance-intelligence-presentation.pptx` and `docs/maha-sandesh-vs-chatgpt-and-claude.pdf` describe where the product goes next:

- **Layer 1:** GR alerts. Each alert carries a fixed "crux" (EN + MR) and the full analysis comes on reply.
- **Layer 2:** a governance intelligence assistant over five pillars (Legal, Evidence, Practice, Research, News). It sends a daily news digest, related-department and proximity alerts, and cited decision briefs. Governance: versioned sources, evidence grading, audit, human review.

The docs define 5 phases, each opened by a review gate. The live code only partly covers Phase 1:

| Doc requirement | Today |
|---|---|
| Crux: what it is, 3–5 key changes, why it matters, deadlines and amounts, short analysis, in EN + MR | `classifier.py` writes a 1–2 sentence `summary_en` from the **title only** |
| Searchable archive of every GR | Worker **deletes GRs after 30 days** (`GR_RETENTION_DAYS`, cleanup cron) |
| Approved WhatsApp Business sender + templates + SMS fallback | whatsapp-web.js QR session, single instance, no SMS |
| Reply "detail", chat | No inbound handling (`whatsappClient.ts` only has qr/ready/disconnect handlers) |
| Delivery log, waiting alerts, relevance metrics | `resolutionNotifier.ts` sends inline. If the sender is down, matches are only logged and lost |
| Saved GRs, full-text search | None |
| Redesign (3-page admin, GRs and delivery, System health) | Designed (`docs/redesign-feature-changes.md`), not built |

**Decisions taken:** plan all 5 phases in equal detail. Move to the WhatsApp Cloud API in Phase 1. Use a **separate vector DB (Qdrant container on AG1)** for embeddings, with document metadata in Supabase Postgres. Build the redesign inside Phase 1.

---

## Target architecture (end state)

Mapped onto the doc's 6 layers:

```
Sources ─► knowledge/ ingestion (connectors) ─► Supabase (kb_documents, kb_relations, indicators, news_items)
                                             └► Qdrant (chunk vectors + payload filters)
worker/  : GR scrape → crux → match → deliveries queue → sender (Cloud API / SMS / wwebjs fallback), cron jobs
api/     : portal + admin APIs, WhatsApp webhook, proxies to knowledge/ and worker/
knowledge/ (NEW, Python FastAPI): retrieval, answer/brief generation, citation validation, evals
translator/ : unchanged role (EN translation PDFs); its PDF extraction is reused
web/, admin/ : redesign + search, GR page, chat, digest, briefs
```

New containers in `antrixum/central-deployment-hub` (`app-group-1/`): `mahasandesh-knowledge` and `mahasandesh-qdrant` (volume `mahasandesh-qdrant-data`, not published through nginx). CI (`.github/workflows/build-deploy.yml`) gets a `knowledge` service build. Update `CLAUDE.md` with each new component.

Cross-cutting rules for all phases:
- Every Gemini call goes through `genai_client.make_genai_client()`. `knowledge/` gets a third identical copy, and embeddings pass `for_embeddings=True` (`gemini-embedding-001`, the same model as `translator/build_glossary_vectors.py`).
- New tables follow the `APP_ENV` naming (`<name>` in production, `<name>-staging` otherwise), like `gov-res`. DDL goes in `db/` as numbered migrations (`db/migrations/00N_*.sql`). Writes stay schema-tolerant (the `upsertUserRecord` pattern in `api/server.js`).
- Prompts are versioned in code (`prompts/<name>_vN`). The prompt version and model are stored with every generated artefact.
- Cost: one table, `ai_usage`, records every model call (service, model, tokens, cost, purpose). It feeds the System health "AI spend vs budget" panel.

---

## Phase 1: GR alert service and pilot (finish and harden)

### 1.1 Data foundation (`db/migrations/001_phase1.sql`)
- `gov-res`: add `full_text_mr`, `page_count`, `crux` (jsonb: `{en:{…}, mr:{…}}`), `crux_prompt_version`, `detected_at`, `extraction_method` (text | ocr), `fts` (tsvector over title + text, `simple` config so Marathi works).
- **Stop deleting GRs.** Change the cleanup job in `worker/src/index.ts` / `resolutionRepository.ts` (`cleanup` around line 360) so it only prunes derived caches. Default `GR_RETENTION_DAYS=0` means keep forever.
- New tables:
  - `deliveries`: user_id, ref_id, channel (wa | sms | wweb), kind (gr_alert | detail | digest | chat), status (queued → sent → delivered → read | failed), match_reason (from `checkUserMatch`), template, provider_msg_id, attempts, error, timestamps.
  - `wa_messages`: an inbound/outbound raw log for audit.
  - `saved_grs`: user_id, ref_id.
  - `alert_feedback`: delivery_id, useful | not_for_me.
  - `crux_reviews`: reviewer, ref_id, verdict, notes. This is accuracy sampling for the gate.
  - `ai_usage`
- Users table (`db/users_schema.sql`): `consent_at`, `consent_source`, `preferred_language` (en | mr | both), `wa_opt_in`. Change both `api/` and `worker/` together.

### 1.2 Full text + crux (worker Python)
- After scraping, download each new GR PDF. Extract text with PyMuPDF and use Gemini OCR for scanned PDFs. Port `extract_content_from_pdf` / `_gemini_ocr_extract` from `translator/gr_translator.py` (lines 487, 555) into `worker/python_service/pdf_text.py`, as an identical copy, like `genai_client`.
- Replace the title-only classification in `classifier.py` (`classify_with_gemini`, line 181) with a structured-output call on **title + full text**. It returns both the existing classification fields and the crux schema:
  - `what_it_is` (one line)
  - `key_changes[3..5]`
  - `who_must_act`
  - `deadlines_amounts_conditions`
  - `short_analysis`
  - `effective_from`
  - `references_cited[]` (earlier GRs named in the "संदर्भ" section; used in Phase 2)

  It runs once in EN and once in MR. Inject official Marathi/English terms through the glossary in `translator/data/glossary_vector_index.json` (`VectorGlossaryEngine`).
- Keep regex phase 0 and the geography post-processing.
- Keep `summary_en` filled from `crux.en.what_it_is`, so old readers keep working.

### 1.3 Delivery queue and sender abstraction (worker TS)
- `resolutionNotifier.ts` no longer sends inline. It writes `deliveries` rows (status `queued`, with `match_reason`).
- New `services/deliveryDispatcher.ts` drains the queue with retries and backoff. Rows stay `queued` while the sender is down, which feeds the "waiting" count and the red banner.
- New `services/senders/`: a `MessageSender` interface with three implementations:
  - `whatsappCloudSender.ts` (primary)
  - `smsSender.ts`: fallback after N failed WhatsApp attempts, or for users who are not on WhatsApp
  - `whatsappWebSender.ts`: wraps the existing `whatsappClient.ts`, fallback only
- `formatResolutionMessage` becomes template-parameter builders, one per language.

### 1.4 WhatsApp Cloud API
- Meta Business verification. Register templates (Utility category): `gr_alert_en`, `gr_alert_mr` with quick-reply buttons **Detail**, **Save**, **Not for me**, plus `otp_login` for the sign-in code.
- Webhook in API: `GET/POST /api/whatsapp/webhook`. It checks the verify token, validates `X-Hub-Signature-256` with the app secret, logs to `wa_messages`, and handles:
  - status callbacks, which update `deliveries`
  - STOP/START, which flip `is_active`
  - button replies:
    - Detail: queue a detail job
    - Save: add a `saved_grs` row
    - Not for me: record `alert_feedback`
  - free text: routes to a holding reply in Phase 1 and to chat in Phase 2
- Respect the 24-hour session window. Free-form replies go only inside it, and templates are used outside it.
- SMS: an Indian provider with DLT-registered sender + templates (MSG91/Gupshup class). **Start DLT registration early; the lead time is weeks.**
- Env: `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `SMS_*` go in `deploy/env/*.example` and `worker/.env.example`.

### 1.5 "Detail": Level 2 analysis (GR-only version)
- Generated on demand from the GR full text and cached on `gov-res.detail` (jsonb, EN/MR). Contents: section-by-section summary, a table of old vs new values where the text has them, effect by department, risks, suggested actions, open questions. **Every point cites a page or paragraph.**
- Sent as a WhatsApp reply (the session is open because the user just pressed a button) with a link to the portal page `/gr/:ref`.
- Cross-pillar context (earlier GRs, other States, news) is added in Phases 2 and 3.

### 1.6 Portal and admin redesign (`web/`, `admin/`, `api/server.js`)
- Build the redesign as specified in `docs/redesign-feature-changes.md`: navy, IBM Plex Sans + Devanagari, Home/Sign-up step 2/My alerts/How matching works, Terms/Privacy/SMS consent, phone layout.
- New public API routes: `GET /api/grs` (list + filters + FTS), `GET /api/grs/:ref` (crux, detail, PDF, translation link), `GET/POST/DELETE /api/saved`, `GET /api/estimate` (alerts a week from the last 90 days of matches).
- Admin: three pages.
  - **Subscribers:** the existing pages, plus a subscriber detail page with recent deliveries and consent.
  - **GRs and delivery:** 7-day figures; a GR list filtered by All, Waiting, Sent, No match or Failed, each showing matched users with the reason and skipped users with the check that excluded them; "Check for new GRs now" (proxies worker `/admin/scrape` with `X-Worker-Key`); "Send waiting"; the delivery log; the intent breakdown from a real DB query, replacing the hard-coded list in `admin/admin.js`; the crux review queue.
  - **System health:** api/worker/translator/db/sender status, cron last and next run, AI spend from `ai_usage`, recent events, deployed version (sha).
  - The sender-down banner on every page.
- Route every new fetch through `apiUrl`.

### 1.7 Pilot metrics
- Publication → delivery latency (`deliveries.sent_at − gov-res.detected_at`), relevance rate (`alert_feedback`), crux accuracy (`crux_reviews`), WAU. Shown on admin System health / GRs pages.

### 1.8 Tests
- Extend `worker/scripts/test_matching_rules.mjs`.
- Add a test for the delivery queue state machine.
- Add a webhook signature test, and fixture PDFs (one text PDF, one scanned) for crux extraction.

**Gate 1:** pilot feedback reviewed. Delivery latency and crux accuracy (sampled through `crux_reviews`) accepted by the nodal officer.

---

## Phase 2: GR archive and Legal pillar, with cited chat

### 2.1 Knowledge service + Qdrant
- New `knowledge/`: Python FastAPI with a Dockerfile, `genai_client.py` copy, `X-Knowledge-Key` auth, internal-only port.
- Qdrant collection `kb_chunks`:
  - vectors: a dense vector (`gemini-embedding-001`) and a sparse BM25-style vector for hybrid search
  - payload indexes on `pillar`, `doc_type`, `authority_level`, `status`, `jurisdiction`, `departments[]`, `districts[]`, `published_at`, `effective_at`, `lang`
- Supabase tables (`db/migrations/002_knowledge.sql`):
  - `kb_documents`: id, pillar, source, issuer, jurisdiction, doc_type, authority_level, title, lang, url, storage_path, checksum, published_at, effective_at, status (current | amended | superseded | withdrawn), licence, retrieved_at, processing_meta
  - `kb_chunks`: doc_id, chunk_no, page, section, para, text, qdrant_id. This is the source of truth for citation text.
  - `kb_relations`: from_doc, to_doc, type (amends | supersedes | withdraws | refers_to | cites), confidence, confirmed_by
  - `kb_sources`: connector registry, schedule, last_run, licence status
- Raw files live in a GCS bucket in `asia-south1` (India residency) under the existing SA. Locally they fall back to a volume.

### 2.2 Ingestion framework (`knowledge/ingest/`)
- `Connector` interface: `discover() → fetch() → extract() → classify() → chunk() → embed() → upsert()`.
- Dedupe by checksum. Chunk by structure (clause, para, page), keeping the page and section numbers for pinpoint citations.
- Runs on a schedule (APScheduler in the service), and also from the admin page with "run now".

### 2.3 GR archive backfill
- A worker job (extend `python_service/backfill.py`) walks gr.maharashtra.gov.in by date range under the rules in `worker/docs/SCRAPER_STRATEGY.md`: DOM-injected dates, Created-date filter, early stop off. It throttles requests.
- Feeds `gov-res` (no alerts) and then `knowledge/` (pillar = legal, doc_type = GR).
- New GRs from the live scrape are pushed to `knowledge/` the same way.

### 2.4 Legal connectors
Each connector starts only after its access terms are checked (`kb_sources.licence`).
- Maharashtra and India eGazette notifications.
- India Code (Acts, rules).
- Supreme Court and Bombay High Court judgments and orders (official portals / eCourts judgments).
- Department circulars.
- **Version chains:** turn `references_cited` (from 1.2) and the "supersedes" wording in GR text into `kb_relations`. Each link carries a confidence score, and an admin confirms low-confidence links. The current version is computed from these relations, so an older GR is never presented as current.

### 2.5 Retrieval and answer engine (`knowledge/answer/`)
- **Query understanding:** language detection (MR/EN), query rewrite, filter extraction (department, district, date, pillar).
- **Retrieval:** hybrid Qdrant search. Rerank with the Vertex ranking API, or Gemini if that is unavailable. Rank binding instruments above guidance, current versions above superseded ones, and recent above old.
- **Generation:** structured output where each claim cites `chunk_id`s. Rendered as `[L1] p.4 §3`.
- **Citation validator:** checks that every claim has citations, that each cited chunk exists and supports the claim (an entailment check by the model), and that no URLs are invented. On failure it regenerates once, then answers with the limits stated.
- If no evidence is found, it says so plainly.
- Each answer is EN or MR, matching the user's language.

### 2.6 Chat (WhatsApp + web)
- Tables: `conversations`, `messages` (role, text, citations), `qa_audit` (query, filters, retrieved chunk ids, prompt version, model, answer, latency, cost).
- Context: the last N turns plus a rolling summary.
- Webhook free text → `knowledge/` `POST /chat` → the reply is queued in `deliveries` (kind = chat). WhatsApp gets a short answer and a link to the full cited answer on the portal.
- Per-user rate limits. A Pro/licence gate can be switched on.
- Web: a chat page with a source viewer that opens the PDF at the cited page.

### 2.7 Portal
- Archive search: Postgres FTS plus semantic search through `knowledge/`.
- GR page: version chain (amended, superseded, withdrawn, with dates), saved GRs, related GRs.
- The Level 2 "detail" now also includes earlier GRs and the chronology.

### 2.8 Evals (`knowledge/evals/`)
- A gold set of about 100 officer questions with their expected source documents.
- Metrics: retrieval recall@k, citation completeness, citation correctness, refusal correctness.
- Runs in CI against staging. Every prompt change is gated on it.

**Gate 2:** citation completeness on sampled answers meets the agreed target, and news feed licences are cleared.

---

## Phase 3: Evidence, Practice and News pillars

### 3.1 Evidence
- Connectors: Economic Survey (Union and Maharashtra), NFHS district and State fact sheets, PLFS/NSS, SDG India Index / NITI district rankings, NITI reports, Yojana/Kurukshetra.
- Numbers go into an `indicators` table: indicator, definition, geography, level, period, value, unit, source doc + page. The source documents are also chunked into Qdrant.
- The answer engine gets an **indicator tool**: structured SQL lookups, and round-to-round comparison only when the definitions match. Every figure is stated with source, year, geography and definition, and the engine says plainly when no district-level figure is published.
- Release alerts (use case I): a new release is matched to the departments that own its indicators through `indicator_department_map`.

### 3.2 Practice
- Connectors: World Bank Open Knowledge Repository (API), ADB and other MDB publications, programme evaluations (e.g. 3ie), State case studies.
- Every document gets a `source_type` label: independent evaluation, government report, MDB case study or news feature.
- The comparison output is a fixed table: approach, where documented, conditions needed, outcome reported, source type, fit/what to check locally.

### 3.3 News
- **Decision needed:** a licensed feed provider or publisher agreements for Marathi + English district editions.
- Daily ingestion around 5:00 am, then:
  - story extraction
  - clustering across outlets (embedding similarity, giving "reported in N papers")
  - tagging: departments, topic, districts, entities, tone
  - linking each story to its GR or official source through retrieval
- Stored as `news_items`, `news_clusters` and `news_topics` (topic trend over days).
- Only a summary, metadata and the link are stored, unless the licence allows full text.
- Reported claims are always labelled as reports.

### 3.4 Topic → department map
- `topic_department_map` (topic, primary dept, related depts), seeded from the table in section 8E of the doc and editable in admin. Districts can extend it, and users can follow extra topics (`user_topics`).
- **Related-department alerts** (use case E): one generated line per department on why it matters to them.

### 3.5 Proximity
- `geo_links` seed data: district adjacency, river basins, crop belts, highways.
- Each item gets an urgency tier from the distance table in section 8F:
  - own district: immediate alert
  - neighbouring district: alert if the item could spread, otherwise digest
  - division: digest
  - State: digest, with an immediate alert for new GRs and decisions
  - national: weekly roundup
- Sends are scheduled through `deliveries`.

### 3.6 Morning digest and Collector brief
- Built at 7:00 and sent at 7:30 as a WhatsApp template (`digest_en`/`digest_mr`, with a link) plus a full digest page on the portal: by department, then district first, then topic trend and tone, with "needs your attention" links.
- Collector cross-department brief: links between stories are labelled *found in reports*, *suggested by research* or *not established*.
- On-demand chronology: local → regional → State → national → global timeline from the news archive + KB.

### 3.7 Comparative policy analysis
- Cross-State comparison of GRs, rules and programme designs, using the Practice + Legal pillars.
- Scope: other States' documents are ingested as Practice sources unless a Legal connector covers them.

**Gate 3:** licences and permissions cleared for research sources.

---

## Phase 4: Research pillar and decision briefs

### 4.1 Research connectors
- Open access first: Europe PMC/PubMed, OpenAlex, WHO IRIS, UNICEF/UNDP/UNESCO/WEF repositories, Indian institutional repositories (TISS, IITs, IISc, IIMs, AIIMS, JNU, where open).
- Licensed journals (Lancet, Nature, Science, BMJ, JAMA) only under agreement.

### 4.2 Research quality grading
Metadata per document:
- publication type
- peer-review status
- study design (systematic review, RCT, observational…)
- context/geography
- date
- stated limits

It produces an evidence grade. The prompts enforce the rule that one study is never presented as consensus.

### 4.3 Global report scanning (use case G)
- Page-level detection of India, Maharashtra, region or district mentions, plus findings for analogous conditions (semi-arid, coastal, tribal).
- Department alert with page numbers.
- "India-only" summaries keep the global findings and the India findings apart.

### 4.4 Structured decision brief
- Fixed schema: issue, findings by pillar with refs, options, risks, suggested actions (basis + owner department), monitoring indicators, local data to check before acting.
- Output as a WhatsApp short form, a portal page and DOCX/PDF export (ReportLab patterns from `translator/`), each marked "Draft — verify before formal use".

### 4.5 Drafting
- Office notes, briefing papers, meeting briefs and action plans from templates. Users can edit them on the portal and download them.
- Logged in `qa_audit` with "used after review" feedback, which feeds the doc's success indicator.

### 4.6 Risk & compliance flags
- Legal, financial, procedural, implementation and evidence risks, each flagged for verification.
- Pillar-conflict detection: a guideline says one thing while the data or news shows another. A pillar with no evidence is called out.

### 4.7 Officer-supplied local data (use case A, step 3)
- Upload CSV/XLSX/PDF through the portal or as WhatsApp media.
- Scoped to the conversation or the user's org. Never added to the shared KB.
- Parsed into a temporary table/collection. Answers cite the file and row.
- Retention policy applies.

**Gate 4:** security and data-protection review passed. Cover the DPDP Act 2023, consent records, retention, and access logs.

---

## Phase 5: Scale-up

- **Orgs and RBAC:**
  - `organisations` (district, department or municipal body) with licences
  - `memberships` with roles: officer, consultant, org admin, reviewer, super admin
  - org-scoped uploads and analytics
  - replace the in-memory `ADMIN_ACTIVE_SESSIONS` and env `ADMIN_USER/PASS` with persisted sessions and per-user admin accounts
  - remove the legacy DOB + first-name password fallback
- **Scaling:** once wwebjs is off the critical path, the worker's single-instance rule applies only to the fallback. The dispatcher and knowledge service can scale horizontally, with a queue lock via `SELECT … FOR UPDATE SKIP LOCKED` on `deliveries`.
- **Hosting/residency:** confirm where AG1 is hosted. Use Vertex `asia-south1` where models are served there. **Flag:** `gemini-3.1-flash-lite` is only served from `global`, so decide per model whether data residency allows it.
- **Monitoring:**
  - success-indicator dashboard: WAU, latency, relevance, accuracy, citation completeness, briefs used
  - source-freshness monitor per connector
  - scheduled eval runs
  - security log review
  - backups for Supabase, Qdrant snapshots and GCS
- **Rollout:** more districts and municipal bodies, a user guide, training material, and a phase report template.
- **Air-gapped option:** assess on-prem Qdrant + Postgres + a self-hosted model; documentation only, no build.

---

## Critical files

- `worker/python_service/classifier.py`, new `pdf_text.py`; `worker/src/services/resolutionNotifier.ts`, new `deliveryDispatcher.ts`, `senders/*`; `worker/src/index.ts` (cleanup), `worker/src/repositories/resolutionRepository.ts`
- `api/server.js`: new routes (WhatsApp webhook, grs, saved, admin grs/deliveries/health, chat proxy)
- `web/*`, `admin/*`: redesign, search, GR page, chat, digest
- `db/users_schema.sql` + new `db/migrations/*`
- New `knowledge/` service and Dockerfile; `.github/workflows/build-deploy.yml`; `deploy/env/*`; `CLAUDE.md`

## Reused pieces
- `make_genai_client()` (`translator/genai_client.py`, `worker/python_service/genai_client.py`)
- `extract_content_from_pdf` / `_gemini_ocr_extract` (`translator/gr_translator.py`)
- `VectorGlossaryEngine` + `glossary_vector_index.json` (Marathi terms in crux prompts)
- `checkUserMatch` (match reasons for deliveries), `domain/geography.ts` (seed for `geo_links`), `domain/departments.ts`
- The worker's internal-key pattern (`WORKER_API_KEY`), used for the `knowledge/` key too
- The `apiUrl` helper in frontends

## External dependencies to start now (long lead times)
1. Meta Business verification + WhatsApp template approval
2. SMS DLT registration
3. News feed licence
4. Pilot district + nodal officer
5. Research/journal access terms
6. A GCS bucket in asia-south1

## Verification (per phase)
- **Phase 1:**
  - `npm run build && npm test` in `worker/`, plus new queue and webhook tests.
  - Local scrape (`npm run scrape`) on staging: new GRs have `full_text_mr` and `crux` in EN and MR.
  - A matched user gets a template message with Detail, Save and Not for me buttons on a WhatsApp test number. Each button updates its table, and Detail returns a page-cited analysis.
  - Stop the sender: deliveries stay `queued`, the admin banner shows, and on restart they drain.
  - Delete fixtures older than 30 days: they are **not** removed.
  - The admin pages render live figures.
- **Phase 2:**
  - Backfill count matches the portal's count for a sample month.
  - The eval harness passes its thresholds.
  - A chat answer to a GR question cites a page that opens in the source viewer.
  - A superseded GR shows its chain and is not quoted as current.
- **Phase 3:**
  - A digest for a test WCD user on a fixed news fixture day matches the expected grouping and proximity tiers.
  - A related-department alert fans out to the depts in `topic_department_map`.
  - Indicator answers carry source, year and definition.
- **Phase 4:**
  - Brief export opens in Word/PDF with references and the "verify before formal use" mark.
  - Research answers show grades.
  - An uploaded CSV is cited by file and row, and is not retrievable by another user.
- **Phase 5:**
  - RBAC tests: an org admin cannot see another org.
  - Restore drill from backups.
  - The dashboard shows all six success indicators.
