# 🏛️ Maharashtra Government Resolutions (GR) Portal

> **शासन निर्णय नागरिक व व्यवसाय व्यासपीठ**  
> Institutional civic portal for browsing official Government Resolutions of Maharashtra with 5D AI tagging, district-level filtering, and instant WhatsApp alerts.

---

## 🚀 Features

* **34 Ministry Explorer:** Instant search across all 34 ministries with Marathi & English subject categorization.
* **5D AI Intelligence:** Real-time extraction of Intent (Tenders, Subsidies, Fund Sanctions, Service Rules), Audience Scope, Target Beneficiary, and Geography.
* **Secure Web Service Backend:** Node.js Express server (`server.js`) that stores subscribers and GRs in Postgres (`DATABASE_URL`; v2 runs its own, see `docs/POSTGRES.md`).
* **Same-origin API / AdBlocker Free:** The browser talks to same-origin relative endpoints (`/api/auth/*`, `/api/preferences`), avoiding `Failed to fetch` errors caused by adblockers/Brave shields. (The API itself still enables permissive CORS for standalone static hosting.)
* **WhatsApp Notification Stream:** Real-time smartphone simulator demonstrating exact message formatting before subscribing.

---

## 🧩 Components

Each folder deploys on its own:

| Folder | What it is | Runtime |
|---|---|---|
| `api/` | Express API (auth, preferences, admin, translation proxy). By default it also serves the built `web/` app | Node ≥ 18 |
| `translator/` | Gemini Marathi→English GR translation service (HTTP) and its output files | Python 3 |
| `web/` | React + TypeScript app (Vite): public portal at `/`, admin console at `/admin` | Node ≥ 22.22 to build; static output |
| `knowledge/` | Search index and cited answers behind the chat (HTTP, internal only; v2 only for now) | Python 3.12 |
| `worker/` | Background worker: scrapes new GRs, classifies them with Gemini, stores them in Postgres and sends WhatsApp alerts. Runs as a single container on AG2 | Node + Python 3 |
| `db/` | Postgres migrations shared by `api/`, `worker/` and `knowledge/`; the API applies them when it starts | SQL |

`npm run build` in `web/` writes `web/dist/`. To host it apart from the API, build with `VITE_API_BASE=https://api.example.com` and send unknown paths to `index.html`.

---

## 🛠️ Local Development

```bash
# Translator service (http://localhost:8001); needs GOOGLE_CLOUD_PROJECT in translator/.env and `gcloud auth application-default login` (Gemini runs on Vertex AI)
pip install -r translator/requirements.txt
python translator/server.py

# API (http://localhost:3000); see api/.env.example. Also serves the web app if web/dist is built
cd api && npm install && npm start

# Web app with live reload (http://localhost:5173, admin at /admin); sends /api to localhost:3000
cd web && npm install && npm run dev

# Worker (http://localhost:3000 by default; set PORT to run it next to the API); see worker/.env.example
cd worker && npm install && npm run install:browsers && npm run python:install && npm run dev
```

---

## 🌐 Production: Docker on AG2 (https://mahasandesh.antrixum.com)

Production runs as three containers on **app-group-2 (AG2, 165.232.187.167; moved from AG1 on 21 Dec 2026)**. The stack definition (compose service, nginx vhost, TLS) lives in [`antrixum/central-deployment-hub`](https://github.com/antrixum/central-deployment-hub) under `app-group-2/`.

| Container | Image | Built from | Notes |
|---|---|---|---|
| `mahasandesh-api` | `ghcr.io/antrixum/mahasandesh-api` | `api/Dockerfile` (+ `web/`) | :3000. nginx sends `mahasandesh.antrixum.com` here |
| `mahasandesh-translator` | `ghcr.io/antrixum/mahasandesh-translator` | `translator/Dockerfile` | :8001, internal only. Output in the `mahasandesh-translations` volume |
| `mahasandesh-worker` | `ghcr.io/antrixum/mahasandesh-worker` | `worker/Dockerfile` | internal only. **Exactly one instance.** WhatsApp session in the `mahasandesh-wwebjs` volume, data in `mahasandesh-worker-data` |

All Dockerfiles build from the repo root, e.g. `docker build -f worker/Dockerfile -t mahasandesh-worker .`

### CI/CD (`.github/workflows/build-deploy.yml`)

Every push to `main`:

1. detects which services changed (`api/`, `web/` → api; `translator/`; `worker/`)
2. runs the checks (API syntax, translator compile, worker typecheck + build + matching tests)
3. builds and pushes only the changed images as `:main` and `:sha-<commit>`
4. SSHes to AG2 and runs `docker compose pull` + `up -d --no-deps` for the three mahasandesh containers. Only containers whose image changed are recreated; nginx and the other AG2 apps aren't touched. It then waits for the health checks and calls `https://mahasandesh.antrixum.com/health` and `/api/health` through nginx.

"Run workflow" by hand rebuilds everything; tick **deploy_only** to just redeploy the current `:main` images.

Repo secrets: `AG2_SERVER_IP`, `AG2_SERVER_USER`, `AG2_SERVER_PASSWORD` (same as central-deployment-hub), optional `CR_PAT`.

### Configuration on the server

Secrets are never in git. Each container reads `/root/mahasandesh-<service>.env` on AG2 (`chmod 600`), which the hub's "Deploy App Group 2" workflow copies next to the compose file. Templates: [`deploy/env/`](deploy/env/). `TRANSLATOR_API_KEY` must be the same in the api and translator files.

### WhatsApp login

The worker prints the WhatsApp QR code to its console (it is not sent anywhere else). On first start, or after the phone unlinks:

```bash
docker logs -f mahasandesh-worker   # scan with WhatsApp > Linked devices
```

The session is kept in the `mahasandesh-wwebjs` volume, so redeploys don't ask again.

### Legacy: Render

`render.yaml` (gr-portal + gr-translator) is kept for reference only and is not used in production.
