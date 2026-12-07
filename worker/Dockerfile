# syntax=docker/dockerfile:1
# maha-sandesh worker (gov-server): GR scraper + classifier + WhatsApp notifier.
# Node (Express :3000, cron, whatsapp-web.js) that spawns the Python FastAPI
# scraper (python_service/, uvicorn on 127.0.0.1:8000) for each scrape.
# Run exactly ONE container: the WhatsApp session in .wwebjs_auth/ is single-process.
# Build from the repo root:  docker build -f worker/Dockerfile -t mahasandesh-worker .

# ---- build: TypeScript -> dist/ ------------------------------------------------
FROM node:22-bookworm-slim AS build
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /src/worker
COPY worker/package.json worker/package-lock.json ./
RUN npm ci
COPY worker/tsconfig.json ./
COPY worker/src/ ./src/
COPY worker/scripts/ ./scripts/
RUN npm run build && npm test

# ---- runtime: Playwright image (Node + Chromium + system libs) ----------------
# Keep the tag (and PLAYWRIGHT_VERSION below) in step with "playwright" in
# worker/package-lock.json.
FROM mcr.microsoft.com/playwright:v1.60.0-noble

ENV NODE_ENV=production \
    APP_ENV=production \
    PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHATSAPP_SESSION_DIR=/app/worker/.wwebjs_auth \
    OUTPUT_FILE=/app/worker/data/government-resolutions.json

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/worker

# Python scraper in python_service/.venv (resolutionScraper.ts looks for
# .venv/bin/uvicorn there). Python Playwright is pinned to the same version as
# the Node one and this base image, so both use the image's Chromium. (A newer
# Python Playwright downloads another Chromium and garbage-collects this one.)
ARG PLAYWRIGHT_VERSION=1.60.0
COPY worker/python_service/requirements.txt ./python_service/requirements.txt
RUN python3 -m venv python_service/.venv \
 && python_service/.venv/bin/pip install -r python_service/requirements.txt "playwright==${PLAYWRIGHT_VERSION}" \
 && python_service/.venv/bin/playwright install chromium \
 && chmod -R a+rX /ms-playwright

COPY worker/package.json worker/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /src/worker/dist/ ./dist/
COPY worker/python_service/ ./python_service/

# Persistent state (named volumes on AG1): WhatsApp session and data/.
# Created here so fresh volumes inherit pwuser ownership.
RUN mkdir -p .wwebjs_auth data dist/news_cards \
 && chown -R pwuser:pwuser /app/worker

USER pwuser
VOLUME ["/app/worker/.wwebjs_auth", "/app/worker/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--max-old-space-size=1024", "dist/index.js"]
