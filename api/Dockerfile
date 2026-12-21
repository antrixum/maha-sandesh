# syntax=docker/dockerfile:1
# maha-sandesh API: Express on :3000, also serving the React app (web/) same-origin.
# Build from the repo root:  docker build -f api/Dockerfile -t mahasandesh-api .
FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY api/server.js api/db.js api/auth.js ./
# Applied at start-up (db.js migrate()).
COPY db/migrations /app/db/migrations
COPY --from=web /app/web/dist /app/web/dist

# Commit shown on the admin System health page (set by CI).
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
