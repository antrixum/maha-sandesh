# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Maharashtra Government Resolutions (GR) portal: a citizen-facing site for browsing/subscribing to GRs (with WhatsApp alert preferences), an admin console, and a Marathi→English GR translation engine powered by Gemini. Four separately deployable components:

| Folder | Component | Runtime |
|---|---|---|
| `api/` | Express API (`server.js`); also serves `web/` + `admin/` same-origin by default | Node ≥ 18 |
| `translator/` | Python HTTP service (`server.py`) wrapping `gr_translator.py`; owns translation output files | Python 3 |
| `web/` | Public portal (vanilla JS, no framework/bundler) + `algorithm.html` | static |
| `admin/` | Admin console (vanilla JS) | static |

## Commands

```bash
# API (http://localhost:3000)
cd api && npm install && npm start

# Translator service (http://localhost:8001; needs GEMINI_API_KEY)
pip install -r translator/requirements.txt
python translator/server.py

# Translator CLI (bypasses HTTP)
python translator/gr_translator.py --code <GR_CODE> [--user-id <uuid>] [output_dir]
python translator/gr_translator.py <input.pdf> [output.pdf]

# Rebuild glossary embeddings (translator/data/glossary_vector_index.json)
python translator/build_glossary_vectors.py

# Build a frontend as a standalone static site -> dist/<name>/
API_BASE=https://api.example.com node scripts/build-static.mjs web|admin
```

There is no test suite and no lint script. `.oxlintrc.json` exists but oxlint is not a dependency (and its React rules don't apply — there is no React).

## Architecture

**How the pieces connect**
- Browser → API: frontends call `apiUrl("/api/...")`. `apiUrl` prefixes `window.__API_BASE__`, which is empty (same origin) unless set in `web/config.js` / `admin/admin-config.js`. `scripts/build-static.mjs` regenerates those files from env. On a standalone host, `app.js` also rewrites static `/translations/*` and `/admin` links, and `admin.js` rewrites `/` links (`__ADMIN_URL__`, `__PORTAL_URL__`). New fetch calls or cross-service links must go through `apiUrl`.
- API → translator: over HTTP at `TRANSLATOR_URL`, with an optional shared `TRANSLATOR_API_KEY` sent as `X-Translator-Key`. This uses `node:http`/`https` with a long timeout, not `fetch`, because translations can exceed undici's 300s headers timeout. The API proxies `GET /translations/:file` → translator `GET /files/:file`, so the browser keeps using same-origin `/translations/...` URLs.
- The translator owns every translation file in `translator/translations/` (`OUTPUT_DIR`), both the committed sample GR `202608071854394103` and generated output. The API has no translation files of its own.

**api/server.js** (single file)
- User auth/preferences (`/api/auth/*`, `/api/preferences`, `/api/profile`) backed by a Supabase table (default `gov-users-v2`) using the service-role key. Users are keyed by `phone`; lookups normalize phone variants (`getPhoneVariants`). Passwords may also match a legacy composite of DOB + first name.
- `upsertUserRecord` is deliberately schema-tolerant: on Supabase "Could not find the 'X' column" / `PGRST204` errors it strips the column and retries. If the `pro_sub` column is missing, the value is folded into the `interests` JSON. Keep this pattern when adding columns, since the live table schema may lag the code.
- Admin API (`/api/admin/*`): in-memory session tokens (`ADMIN_ACTIVE_SESSIONS`, lost on restart), with `ADMIN_USER`/`ADMIN_PASS`.
- Frontend serving: `WEB_DIR`/`ADMIN_DIR` (default `../web`, `../admin`) are served as static files. `/admin` → `admin/index.html`. Unknown non-`/api` paths fall back to `web/index.html`. `SERVE_FRONTENDS=false` turns the API into API-only. Admin assets are mounted at the root too, so file names in `web/` and `admin/` must not collide (hence `admin-config.js`).

**translator/** pipeline (`fetch_and_process_gr` / `GRTranslator` in `gr_translator.py`)
1. Download the GR PDF from `gr.maharashtra.gov.in` (English path, then Marathi). Cached outputs are reused if present.
2. Extract text locally (PyMuPDF/pypdf); fall back to Gemini OCR for scanned PDFs.
3. RAG glossary: `VectorGlossaryEngine` loads `data/glossary_vector_index.json` (precomputed `gemini-embedding-001` vectors) and does in-memory cosine similarity to inject official terminology into the prompt. The source terms are `MAHARASHTRA_ADMINISTRATIVE_TERMS` in `build_glossary_vectors.py`; re-run it after editing.
4. Translate with a model fallback chain (`candidate_models`).
5. Render a gazette-style PDF with ReportLab (`AuthenticGRCanvas`), plus page-1 PNG previews.
6. Log to a Discord webhook (`GR_TRANSLATION_LOG_WEBHOOK`, with several fallback env names). The webhook avatar URL points at `web/mitra-emblem-clean.png` on GitHub `main`.

`server.py` serializes work per GR code and only serves plain file names from `OUTPUT_DIR`. `gr_translator.py` self-installs missing pip packages at import (`_ensure_dependency`).

## Environment & deploy

Per-service env templates: `api/.env.example` and `translator/.env.example`. Both services also load a repo-root `.env` for local dev. `render.yaml` defines `gr-portal` (Node) and `gr-translator` (Python) web services, with optional static-site entries commented out. Generated translation files (`translated_*`, `original_*_page_*.png`, numeric `*.pdf`) are gitignored. The committed files in `translator/translations/` are the fixed sample.
