# syntax=docker/dockerfile:1
# maha-sandesh knowledge service: search index and cited answers, on :8002 (internal only).
# Build from the repo root:  docker build -f knowledge/Dockerfile -t mahasandesh-knowledge .
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MALLOC_ARENA_MAX=2

WORKDIR /app/knowledge

COPY knowledge/requirements.txt ./
RUN pip install -r requirements.txt

COPY knowledge/*.py ./
COPY knowledge/connectors ./connectors
COPY knowledge/seeds/*.json ./seeds/
COPY knowledge/evals/*.py knowledge/evals/*.json ./evals/
RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin app
# Our copies of the original documents (C.04): the volume mahasandesh2-knowledge-files
# is mounted here, and takes this folder's owner when it is first created.
RUN mkdir -p /data/originals && chown -R app:app /data
ENV STORAGE_DIR=/data/originals

# Commit shown on the admin System health page (set by CI).
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA

USER app
EXPOSE 8002

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8002/health', timeout=4).status == 200 else 1)"

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8002"]
