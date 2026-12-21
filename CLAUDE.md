# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Maharashtra Government Resolutions (GR) portal: a citizen-facing site for browsing/subscribing to GRs (with WhatsApp alert preferences), an admin console, and a Marathi→English GR translation engine powered by Gemini. Five separately deployable components, plus `db/migrations/` (the Postgres schema shared by `api/`, `worker/` and `knowledge/`: numbered `NNN_name.sql` files that the API applies itself when it starts, see below). v2 uses its own Postgres, not Supabase (`docs/POSTGRES.md`); `main`/v1 still uses Supabase:

| Folder | Component | Runtime |
|---|---|---|
| `api/` | Express API (`server.js`); also serves the built `web/` app same-origin by default | Node ≥ 18 |
| `translator/` | Python HTTP service (`server.py`) wrapping `gr_translator.py`; owns translation output files | Python 3 |
| `web/` | One React 19 + TypeScript app (Vite, react-router): public portal at `/`, admin console at `/admin` | Node ≥ 22.22 to build, static output |
| `knowledge/` | FastAPI service for the cited chat (`server.py`): search index and answers. Internal only; v2 stack only for now | Python 3.12 |
| `worker/` | GR scraper + classifier + WhatsApp notifier (TypeScript, with a Python `python_service/`). Formerly the standalone `gov-server` repo, merged in with its history; runtime names (npm package, PM2 app, systemd unit, `/health` service) are still `gov-server` | Node + Python 3 |

## Commands

```bash
# API (http://localhost:3000)
cd api && npm install && npm start

# Translator service (http://localhost:8001; needs GOOGLE_CLOUD_PROJECT + `gcloud auth application-default login`)
pip install -r translator/requirements.txt
python translator/server.py

# Knowledge service (http://localhost:8002) and its tests; see knowledge/.env.example
cd knowledge && pip install -r requirements.txt && uvicorn server:app --port 8002
python -m unittest discover tests        # also needs httpx; no network or keys
python check_ai.py                       # one real call of each kind, checks they were logged

# Translator CLI (bypasses HTTP)
python translator/gr_translator.py --code <GR_CODE> [--user-id <uuid>] [output_dir]
python translator/gr_translator.py <input.pdf> [output.pdf]

# Rebuild glossary embeddings (translator/data/glossary_vector_index.json)
python translator/build_glossary_vectors.py

# Web app: live reload on http://localhost:5173 (proxies /api and /translations to localhost:3000, or API_PROXY)
cd web && npm install && npm run dev
npm run typecheck
npm run build        # typecheck + web/dist, which the API serves; VITE_API_BASE=https://... for a separate host
```

For `worker/`, see its own section below. Apart from the worker's tests and `api/`'s `npm test`, there is no test suite and no lint script. `.oxlintrc.json` exists but oxlint is not a dependency.

## Architecture

**How the pieces connect**
- Browser → API: all calls go through `request()` / `apiUrl()` in `web/src/lib/api.ts`. The base is empty (same origin) unless `VITE_API_BASE` is set at build time. Links to `/translations/*` must use `apiUrl` too.
- API → translator: over HTTP at `TRANSLATOR_URL`, with an optional shared `TRANSLATOR_API_KEY` sent as `X-Translator-Key`. This uses `node:http`/`https` with a long timeout, not `fetch`, because translations can exceed undici's 300s headers timeout. The API proxies `GET /translations/:file` → translator `GET /files/:file`, so the browser keeps using same-origin `/translations/...` URLs.
- The translator owns every translation file in `translator/translations/` (`OUTPUT_DIR`), both the committed sample GR `202608071854394103` and generated output. The API has no translation files of its own.

**api/server.js** (single file)
- Citizen sign-in is a 6-digit code on WhatsApp: `POST /api/auth/request-code` (purpose `signup` or `login`) has the worker send it (`POST /internal/send-code`, `X-Worker-Key`); `POST /api/auth/verify-code` checks it (3 tries, then a 15-minute lock; codes and locks are in memory), creates the profile on sign-up, and returns a signed session token (`usr.<payload>.<hmac>`, 30 days, key `USER_SESSION_SECRET` or derived from `DATABASE_URL`). `GET /api/me`, `POST /api/preferences` and `DELETE /api/profile` need `Authorization: Bearer <token>` and act only on the token's phone; Pro (`pro_sub`) can't be set from the portal. Passwords (C.28, migration 006, scrypt in `api/auth.js`) sit beside the code: `POST /api/auth/signup-password` makes a profile with no code but `phone_verified_at` empty, so the worker sends it no alerts until a code confirms the number; `POST /api/auth/login-password` (5 wrong for a number, or 30 for an address, lock it; the answer never says whether the number is registered); `verify-code` takes `new_password` (forgot password) and, when it confirms a number for someone not signed in to it, clears a stranger's password; `POST /api/me/password` (a wrong current password is a 400, because the portal signs people out on a 401). Tokens carry `iat`; `requireUser` refuses ones older than `users.sessions_valid_from`. Tests: `cd api && npm test` (the flow tests need `TEST_DATABASE_URL`, a throwaway Postgres whose schema they drop). There are no birth years any more. `GET /api/grs` lists the latest GRs (public, from `grs`, newest `ref_id` first, optional `departments=1,2`).
- Database: Postgres through `pg` (`api/db.js`, `DATABASE_URL`). On start-up `migrate()` applies each new `db/migrations/NNN_*.sql` once, in a transaction, recorded in `schema_migrations` (advisory-locked; retries for a minute while Postgres starts, then exits). A deployed migration is never edited: add the next number. Users are in `users`, keyed by `phone` (`91` + 10 digits); lookups normalize phone variants (`getPhoneVariants`). `upsertUserRecord` writes only the columns in `USER_COLUMNS` and leaves the rest (so preferences never touch `pro_sub`).
- Admin API (`/api/admin/*`): in-memory session tokens (`ADMIN_ACTIVE_SESSIONS`, lost on restart), with `ADMIN_USER`/`ADMIN_PASS`. Besides users/whatsapp: `GET /api/admin/grs?days=N` (GRs filtered by `ref_id` date prefix), `GET /api/admin/health` (rolls up the worker's `GET /internal/status`, the translator's `/health` and a Postgres count; version from `GIT_SHA`, set by CI as a build arg), `POST /api/admin/jobs/scrape|cleanup` (→ worker `POST /internal/jobs/:name`, returns 202 at once).
- Web app serving: `WEB_DIR` (default `../web/dist`, so build `web/` first; without a build the API runs API-only). Page addresses without a file extension get `index.html`; missing files and unknown `/api` paths are a 404. `/assets/*` is cached for good (hashed names). `/admin*` is sent with `noindex`. `SERVE_FRONTENDS=false` turns the API into API-only.

**web/** (React app, v2 branch): `src/App.tsx` routes `/` to `src/portal/` and `/admin/*` to `src/admin/`, which is loaded as its own chunk. Shared code: `src/components`, `src/lib`, and `src/data/reference.ts` (departments, topics, roles, divisions: the one copy for both sides). `main.tsx` turns the older hash links (`/#/how`, `/admin#/grs`) into real addresses. Styles: `base.css` (tokens, navy `#1E3A6E` only, IBM Plex Sans), then `portal.css` and `admin.css`, nested under `:where(.portal)` / `:where(.admin)` because they reuse class names; toasts and dialogs must render inside those wrappers. `public/` holds the images and the legal pages (`privacy`, `terms`, `sms-consent`), which stay plain HTML so messaging carriers can read them without JavaScript.
- Portal: `/`, `/latest`, `/choose`, `/sign-in`, `/my-alerts`, `/translate?code=`, `/how`. Per-department action types are saved in `department_intents` only when narrowed; otherwise the department follows the global topics (`preferred_intents`), which is how the worker's matching falls back. The alerts-a-week estimate is illustrative, not from real match counts.
- Admin: `/admin/subscribers`, `/admin/subscribers/<10-digit phone>`, `/admin/grs`, `/admin/indexing` (the knowledge pipeline's runs, stage by stage, through the API's `/api/admin/pipeline*` proxy to the knowledge service), `/admin/health`. It shows only data that exists: GR classification (intent, audience, geography) is never saved to `grs` (only `ref_id,title,gr_date,pdf_link,department_name`), and no delivery log exists, so there are no per-GR match explanations, delivery figures or intent breakdown. Worker job last-runs are in memory and reset on restart. Session token in `localStorage` `mahasandesh_admin_session`.

**translator/** pipeline (`fetch_and_process_gr` / `GRTranslator` in `gr_translator.py`)
1. Download the GR PDF from `gr.maharashtra.gov.in` (English path, then Marathi). Cached outputs are reused if present.
2. Extract text locally (PyMuPDF/pypdf); fall back to Gemini OCR for scanned PDFs.
3. RAG glossary: `VectorGlossaryEngine` loads `data/glossary_vector_index.json` (precomputed `gemini-embedding-001` vectors) and does in-memory cosine similarity to inject official terminology into the prompt. The source terms are `MAHARASHTRA_ADMINISTRATIVE_TERMS` in `build_glossary_vectors.py`; re-run it after editing.
4. Translate with a model fallback chain (`candidate_models`).
5. Render a gazette-style PDF with ReportLab (`AuthenticGRCanvas`), plus page-1 PNG previews.
6. Log to a Discord webhook (`GR_TRANSLATION_LOG_WEBHOOK`, with several fallback env names). The webhook avatar URL points at `web/mitra-emblem-clean.png` on GitHub `main`.

`server.py` serializes work per GR code and only serves plain file names from `OUTPUT_DIR`. `gr_translator.py` self-installs missing pip packages at import (`_ensure_dependency`).

**knowledge/** (built task by task from the chat track in `docs/tasks.md`): every Gemini call must go through `ai.py` (`generate`, `embed`), which logs tokens and cost to `ai_usage` on a background thread; add new models to its `PRICES`. Its database code is `db.py` (psycopg, `DATABASE_URL`; the tables come from the API's migrations). `extract.py` gets a document's text page by page: most GR PDFs have a broken text layer (Word fonts that map letters wrongly), so unless `judge_text_layer` accepts it every page goes to Gemini OCR, one call per page; originals are kept under `STORAGE_DIR` (volume `mahasandesh2-knowledge-files`). `passages.py` cuts the pages into cited passages by section and clause, keeping their pages. `embedding.py` decides what is embedded (Marathi title + section + passage, 768 dimensions); after changing that, run `reindex.py`, which fills a new collection and moves the alias, while search keeps working. Anything that writes passages to the index holds `db.index_lock()`. `pipeline.py` runs documents through five stages (download, read, split, embed, index), each recorded in `kb_runs` (migration 003) and shown on the admin Indexing page; its worker runs inside the service (`INDEXER`, default on) and, while the feature flag `knowledge.auto_queue` is on (table `app_settings`, migration 004, switched on the admin Indexing page), queues every GR in `grs` not queued yet, once a minute. The worker indexes `INDEX_PARALLEL` documents at once (default 3), one thread each. `search.py` (C.10, `POST /search`) understands the question (GR numbers by rule; department, district, dates and a Marathi wording by one Gemini call), searches by meaning and keywords, and reranks with Gemini; only dates and GR numbers filter, and if Gemini fails it still answers in search order. `answer.py` (C.11, `POST /answer`) writes the answer from the search's passages as claims that cite passage numbers (`ANSWER_MODEL`, default `gemini-3.5-flash`), checks each claim (cites given passages, no links, supported per a Flash-Lite check), rewrites once, then leaves out failing claims or says no evidence was found; document text is fenced off as data in every prompt. The test set is `evals/questions.json`; `docker exec mahasandesh2-knowledge python evals/run.py` prints the scores (about $0.50 a run); keep each run in `evals/results/` and a line in `evals/scores.md`. `departments.py` copies the worker's department codes. `index.py` is the only code that talks to Qdrant: each passage has a `meaning` vector (Gemini) and a `words` vector (our own BM25 weights, because Python's `\w` splits Marathi words), under the alias `kb_chunks`, so a re-index can fill a new collection and switch. Every test file imports `setup_env` first; set `TEST_QDRANT_URL` to run the index tests against a real server (use `127.0.0.1`, not `localhost`, on Windows). All routes except `/health` need `X-Knowledge-Key` (`KNOWLEDGE_API_KEY`, same value in the API). The API reaches it at `KNOWLEDGE_URL`; System health leaves it out while that is unset.

## worker/

Its own npm project (ESM, strict TS, `src/` → `dist/`). Run commands from `worker/`:

```bash
npm install && npm run install:browsers   # Playwright Chromium
npm run python:install                     # creates python_service/.venv (script uses Windows paths)
npm run dev                                # tsx watch src/index.ts (http://localhost:3000, same default port as api/)
npm run typecheck
npm run build && npm test                  # test imports dist/, so build first
npm run scrape                             # one-off scrape + sync, no server
npm run sync-only                          # sync the existing OUTPUT_FILE JSON to the database without scraping
```

`npm test` runs `scripts/test_matching_rules.mjs`. It's a single assert script for `checkUserMatch` with no runner, so a "single test" means editing that file.

**Flow:** `src/index.ts` runs Express (`/health`, `POST /admin/scrape`, `POST /admin/cleanup`) and two `node-cron` jobs: scrape every `SCRAPE_CRON` (default 10 min), and retention cleanup at `CLEANUP_CRON`, which deletes GRs older than `GR_RETENTION_DAYS` (default 0: every GR is kept). `gr_date` is `DD-MM-YYYY` text and is parsed in app code. Each scrape (`services/resolutionScraper.ts`) **spawns uvicorn** (`python_service/api.py`) on port 8000, waits for "Application startup complete.", then calls `GET /api/scrape/today`. The Python side does the Playwright scraping (`scraper.py`), dedupes against a local SQLite DB plus Postgres (`database.py`, psycopg), and classifies only new GRs with Gemini (`classifier.py`: regex phase 0, then a model fallback chain). It can also generate viral-news cards (`viral_news_service.py`). Node then inserts the new rows (`repositories/resolutionRepository.ts`) and sends WhatsApp messages to matching users (`services/resolutionNotifier.ts` → `services/whatsappClient.ts`). Layering: `index` → `services` → `repositories` → `domain`/`lib`/`config`.

**Constraints that aren't obvious:**
- Read `worker/docs/SCRAPER_STRATEGY.md` (its note at the top) before touching `scraper.py`. The site's search needs a captcha, so the scraper never uses the date fields or the Search button, and never works around the captcha: it reads the plain list (newest first by GR date, then by department). The regular scrape reads until a page has no GR dated today, plus one page; an hourly (15 pages) and a nightly (60 pages) sweep catch GRs listed late (`SWEEP_CRON`, `NIGHTLY_SWEEP_CRON`, `*_PAGES`; `off` disables). Only new GRs dated today or the previous working day (IST) are classified and alerted; older ones are saved quietly (`python_service/list_rules.py`, tests `python -m unittest test_list_rules`). `python_service/backfill.py --pages N` saves the newest N list pages to `grs` without alerts (task C.09).
- **WhatsApp sending** goes through `services/messageSender.ts`, never a provider directly. `WHATSAPP_PROVIDER=twilio` (default; `twilioClient.ts`, REST, approved templates only) or `webjs` (`whatsappClient.ts`, linked phone). If a required `TWILIO_*` value is missing, the worker logs an error and uses webjs. Sign-in codes choose separately: they use Twilio only when `TWILIO_CODE_CONTENT_SID` (an Authentication template) is set, otherwise a phone must stay linked. New GRs are always saved, even while the alert sender is down: their alerts then wait in `pending_alerts` (migration 005, with the classification, which `grs` does not keep) and go out after the first scrape once the sender is back, or are dropped after 3 days; a scrape waits at most 60 s for the sender (`ensureAlertSenderReady`). `npm test` runs `scripts/test_pending_alerts.mjs` only with `TEST_DATABASE_URL` (a throwaway Postgres; it drops the schema). `GR_ALERTS_ENABLED=false` stops alerts only (v2 had it until 21 Dec 2026; it is on now that v2 has its own subscribers): GRs are still saved and codes still go out; GRs saved meanwhile are never alerted later. The GR template `mahasandesh_gr_update` has 5 variables (`formatResolutionTemplateVariables`); its fixed text can't be changed in code, and WhatsApp rejects empty values and line breaks. `npm test` also runs `scripts/test_twilio_sender.mjs` (stubbed fetch).
- whatsapp-web.js needs a single process (`ecosystem.config.cjs`: PM2, 1 instance, fork). The session lives in `.wwebjs_auth/`, which is gitignored. Its paths are too long for git on Windows, so never add it. First login uses a QR code printed to the console only (`printQrToConsole` writes to stdout directly, so it shows whatever `LOG_LEVEL` is; it is deliberately not sent to Discord). In production: `docker logs -f mahasandesh-worker`. The admin page also shows it: the API's `GET /api/admin/whatsapp` (admin session) fetches the worker's `GET /internal/whatsapp`, which needs `X-Worker-Key` = `WORKER_API_KEY` (same value in both services; the API also needs `WORKER_URL`). The worker renders the QR as SVG; the admin page shows it as an `<img>` data URL and polls every 5 s while a scan is needed.
- Matching (`checkUserMatch`): inactive users and amendments are filtered first. `role_preset === "ALL_RESOLUTIONS"` gets everything. Otherwise the 5D preferences apply (`preferred_departments/intents/audiences/beneficiaries`, plus districts/divisions/regions). Department is a strict boundary: an intent match never overrides it. Legacy v1 users (a pipe-string `interests` or `department_name`, no `role_preset`) fall back to the old interest matching.
- **Shared users table with `api/`:** the portal writes preferences (`role_preset`, `preferred_*`, `department_intents`) to the `users` table that the worker reads, in the same Postgres (`DATABASE_URL`, `pg`; table names in `DB_TABLES`, `src/config/index.ts`). Schema: `db/migrations/001_core.sql`. Change preference fields on both sides together. GRs go to `grs` in every environment: separate environments have separate databases. The Python side (`python_service/database.py`, psycopg) uses the same table. `docs/STAGING.md` (Supabase tables) is out of date.
- Env: `worker/.env.example`. Python's `config.py` also loads `worker/.env`. Production runs it as the `mahasandesh-worker` container on AG2 (see below); `worker/docs/DEPLOYMENT.md` is the legacy VM guide.

## Environment & deploy

Per-service env templates for local dev: `api/.env.example`, `translator/.env.example`, `worker/.env.example`. The API and translator also load a repo-root `.env`. Generated translation files (`translated_*`, `original_*_page_*.png`, numeric `*.pdf`) are gitignored. The committed files in `translator/translations/` are the fixed sample.

**Production: Docker on AG2 (165.232.187.167; moved from AG1 on 21 Dec 2026), https://mahasandesh.antrixum.com.**
- Three images, each built from the repo root: `api/Dockerfile` (builds `web/` in a first stage and copies `web/dist` to `/app/web/dist`), `translator/Dockerfile` (`OUTPUT_DIR=/data/translations`; `docker-entrypoint.sh` seeds the committed samples into the volume with `cp -n`), and `worker/Dockerfile` (Playwright base image with the tag pinned to `playwright` in `worker/package-lock.json`, plus a Python venv at `python_service/.venv` for the uvicorn scraper). Keep the worker's base image tag in step when bumping Playwright. `.dockerignore` keeps `node_modules`, venvs, `.env*` and `.wwebjs_*` out of the context.
- `.github/workflows/build-deploy.yml`: on push to `main` it builds only the changed services (api = `api/`+`web/`), pushes `ghcr.io/antrixum/mahasandesh-<svc>:main` and `:sha-<sha>`, then SSHes to AG2 (secrets `AG2_SERVER_*`) and runs `docker compose pull` + `up -d --no-deps` for `mahasandesh-{translator,api,worker}`, waits for health, and curls `/health` and `/api/health` through nginx. It skips the deploy if AG2's compose file doesn't define the services yet.
- The compose services, nginx vhost and TLS domain list live in `antrixum/central-deployment-hub` (`app-group-2/`). Server-side secrets are `/root/mahasandesh-{api,translator,worker}.env` (templates in `deploy/env/`). In the stack, `TRANSLATOR_URL=http://mahasandesh-translator:8001`. Only the API is reachable through nginx; the worker's unauthenticated `/admin/*` routes must stay unpublished.
- Gemini runs on Vertex AI only (AI Studio keys are not supported; project `mahasandesh-prod`, service-account key `/root/mahasandesh-gcp-sa.json` mounted at `/run/secrets/gcp-sa.json`). Every Gemini client must come from `genai_client.make_genai_client()` (identical copies in `translator/`, `worker/python_service/` and `knowledge/`; CI compares them); embeddings pass `for_embeddings=True`, because `gemini-embedding-001` is not served from Vertex `global` and `gemini-3.1-flash-lite` is only served from `global`.
- The worker must run as exactly one container (WhatsApp session in the `mahasandesh-wwebjs` volume, data in `mahasandesh-worker-data`).

**v2 stack: branch `v2` → https://mahasandesh2.antrixum.com.** New planned changes go to the `v2` branch. The same workflow builds `:v2` images and deploys them to a separate set of containers, `mahasandesh2-{api,translator,worker,knowledge}` (main keeps deploying `mahasandesh-*`). `mahasandesh2-qdrant` (the search index) is defined only in the hub and is not redeployed by a push. Everything is the prod setup with a `2` suffix: env files `/root/mahasandesh2-{api,translator,worker,knowledge,postgres}.env`, volumes `mahasandesh2-{translations,wwebjs,worker-data}`, and its own nginx vhost and cert domain in the hub. It does not use Supabase: it has its own Postgres, `mahasandesh2-postgres` (defined only in the hub, like Qdrant; data on the DigitalOcean Volume at `/mnt/volume_blr1_01/mahasandesh2-postgres-data`; setup in `docs/POSTGRES.md`), and started with no subscribers on 21 Dec 2026, so v1 and v2 subscribers are separate. Its worker runs with `APP_ENV=staging`. It has its own WhatsApp session: once you link a number (`docker logs -f mahasandesh2-worker`), it messages the subscribers in v2's own users table. Its Discord webhooks are left empty.

`render.yaml` (gr-portal + gr-translator, with commented worker and static-site entries) and `worker/render.yaml` are legacy and not used in production.
