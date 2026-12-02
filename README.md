# 🏛️ Maharashtra Government Resolutions (GR) Portal

> **शासन निर्णय नागरिक व व्यवसाय व्यासपीठ**  
> Institutional civic portal for browsing official Government Resolutions of Maharashtra with 5D AI tagging, district-level filtering, and instant WhatsApp alerts.

---

## 🚀 Features

* **34 Ministry Explorer:** Instant search across all 34 ministries with Marathi & English subject categorization.
* **5D AI Intelligence:** Real-time extraction of Intent (Tenders, Subsidies, Fund Sanctions, Service Rules), Audience Scope, Target Beneficiary, and Geography.
* **Secure Web Service Backend:** Node.js Express server (`server.js`) that safely interfaces with Supabase (`gov-users-v2`) using your `SUPABASE_SERVICE_ROLE_KEY`.
* **Zero CORS / AdBlocker Free:** Browser talks to same-origin relative endpoints (`/api/auth/*`, `/api/preferences`), eliminating all `Failed to fetch` errors caused by adblockers/Brave shields.
* **WhatsApp Notification Stream:** Real-time smartphone simulator demonstrating exact message formatting before subscribing.

---

## 🧩 Components

Each folder deploys on its own:

| Folder | What it is | Runtime |
|---|---|---|
| `api/` | Express API (auth, preferences, admin, translation proxy). By default it also serves `web/` and `admin/` | Node ≥ 18 |
| `translator/` | Gemini Marathi→English GR translation service (HTTP) and its output files | Python 3 |
| `web/` | Public portal (static) | any static host |
| `admin/` | Admin console (static) | any static host |
| `worker/` | Background worker: scrapes new GRs, classifies them with Gemini, stores them in Supabase and sends WhatsApp alerts. Deployed on a VM (see `worker/docs/DEPLOYMENT.md`) | Node + Python 3 |
| `db/` | Supabase users-table schema shared by `api/` and `worker/` | SQL |

`scripts/build-static.mjs` builds `web/` or `admin/` into `dist/<name>/` for standalone static hosting.

---

## 🛠️ Local Development

```bash
# Translator service (http://localhost:8001); needs GEMINI_API_KEY in translator/.env
pip install -r translator/requirements.txt
python translator/server.py

# API + frontends (http://localhost:3000); see api/.env.example
cd api && npm install && npm start

# Worker (http://localhost:3000 by default; set PORT to run it next to the API); see worker/.env.example
cd worker && npm install && npm run install:browsers && npm run python:install && npm run dev
```

---

## 🌐 Deploying to Render

`render.yaml` defines two web services:

* **gr-portal** (Node): build `npm install --prefix api`, start `node api/server.js`. Env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_GOV_USERS_TABLE`, `ADMIN_USER`, `ADMIN_PASS`, and `TRANSLATOR_URL` (the public URL of gr-translator).
* **gr-translator** (Python): build `pip install -r translator/requirements.txt`, start `python translator/server.py`. Env: `GEMINI_API_KEY`, `GR_TRANSLATION_LOG_WEBHOOK`. `TRANSLATOR_API_KEY` is generated and shared with gr-portal.

The worker is normally run on a VM, but a commented-out Render entry with `rootDir: worker` is included.

Optional: deploy `web/` and `admin/` as static sites (examples are commented out in `render.yaml`). Set `API_BASE` to the gr-portal URL, and optionally `SERVE_FRONTENDS=false` on gr-portal.
