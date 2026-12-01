# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Maharashtra Government Resolutions (GR) portal: a citizen-facing site for browsing/subscribing to GRs (with WhatsApp alert preferences), an admin console, and a Marathi→English GR translation engine powered by Gemini. Node/Express backend + vanilla JS frontend (no framework, no bundler) + a Python translation pipeline invoked as a subprocess.

## Commands

```bash
npm install          # also runs postinstall: pip installs requirements.txt (failures ignored)
npm start            # node server.js on http://localhost:3000 (npm run dev is identical)
npm run build        # pip install + node build.js → writes dist/ (static bundle with env injected)

# Translation engine (requires GEMINI_API_KEY in env or .env)
python gr_translator.py --code <GR_CODE> [--user-id <uuid>] [output_dir]   # download from gr.maharashtra.gov.in + translate
python gr_translator.py <input.pdf> [output.pdf]                            # translate a local PDF

# Rebuild the glossary embedding index (data/glossary_vector_index.json)
python build_glossary_vectors.py
```

There is no test suite and no lint script. `.oxlintrc.json` exists but oxlint is not a dependency (and its React rules don't apply — there is no React).

## Architecture

**server.js (single Express file)** does everything server-side:
- Static serving: `public/` first, then the **repo root** (`express.static(__dirname)`), then an SPA fallback to `index.html`. So root-level `index.html`, `app.js`, `style.css`, `admin.*`, `algorithm.html` are served directly in production — `dist/` from `build.js` is *not* what `npm start` serves (Render runs `npm install` + `npm start`, see `render.yaml`).
- User auth/preferences (`/api/auth/*`, `/api/preferences`, `/api/profile`) backed by a Supabase table (default `gov-users-v2`) via the service-role key. Users are keyed by `phone`; the server normalizes phone variants (`getPhoneVariants`) when looking up. Passwords may also match a legacy composite of DOB + first name.
- `upsertUserRecord` is deliberately schema-tolerant: on Supabase "Could not find the 'X' column" / `PGRST204` errors it strips the column and retries; `pro_sub` is folded into the `interests` JSON when its column is missing. Keep this pattern when adding columns — the live table schema may lag the code. Preferences and `pro_sub` are also mirrored inside the `interests` JSON blob.
- Admin API (`/api/admin/*`) uses in-memory session tokens (`ADMIN_ACTIVE_SESSIONS`, lost on restart) with `ADMIN_USER`/`ADMIN_PASS` env vars.
- Translation API: `/api/translation/process` shells out to `python gr_translator.py --code ...` (`python` on Windows, `python3` elsewhere), parses the last JSON object from stdout, and returns URLs under `/translations/`. `/api/translation/sample` and `/download` serve a fixed pre-rendered sample GR (`202608071854394103`) from `public/translations/`.

**Frontend**: `app.js` (main portal, one big IIFE with a shared `state` object and `el` DOM cache) and `admin.js` (admin console) talk only to same-origin `/api/*` endpoints. Supabase URL/anon key come from `window.__SUPABASE_URL__` / `window.__SUPABASE_ANON_KEY__` (injected by `build.js`, with hard-coded fallbacks). Logged-in user is persisted in `localStorage` key `maha_gr_user`.

**gr_translator.py** pipeline (`fetch_and_process_gr` / `GRTranslator`):
1. Download the GR PDF from `gr.maharashtra.gov.in` (English path, then Marathi) into the output dir.
2. Extract text locally (PyMuPDF/pypdf); fall back to Gemini OCR for scanned PDFs.
3. RAG glossary: `VectorGlossaryEngine` loads `data/glossary_vector_index.json` (precomputed `gemini-embedding-001` vectors) and does in-memory cosine similarity to inject official terminology into the prompt.
4. Translate with a model fallback chain (`candidate_models`, currently `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3.5-flash`).
5. Render a gazette-style PDF with ReportLab (`AuthenticGRCanvas`) plus page-1 PNG previews for original and translation.
6. Log to a Discord webhook (`GR_TRANSLATION_LOG_WEBHOOK`, with several fallback env names). Translation logs no longer go to Supabase.

The script self-installs missing pip packages at import time (`_ensure_dependency`), since Render's Node runtime may not have run the pip step.

The glossary source terms live in `build_glossary_vectors.py` (`MAHARASHTRA_ADMINISTRATIVE_TERMS`); edit there and re-run it to regenerate the index — the JSON is committed and loaded at runtime.

## Environment

See `.env.example`. Key vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_GOV_USERS_TABLE`, `ADMIN_USER`, `ADMIN_PASS`, `GEMINI_API_KEY`, `GR_TRANSLATION_LOG_WEBHOOK`, `PORT`. `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` are only read by `build.js` (and as server fallbacks).

Generated translation artifacts (`translated_*.pdf/png/json`, `original_*_page_*.png`, numeric `*.pdf`) are gitignored; the committed files in `public/translations/` are the fixed sample.
