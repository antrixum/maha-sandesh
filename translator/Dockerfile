# syntax=docker/dockerfile:1
# maha-sandesh translator: Gemini GR translation service on :8001.
# Build from the repo root:  docker build -f translator/Dockerfile -t mahasandesh-translator .
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8001 \
    OUTPUT_DIR=/data/translations

WORKDIR /app/translator

# Install every requirement at build time, so gr_translator.py's
# _ensure_dependency never has to pip-install at runtime.
COPY translator/requirements.txt ./
RUN pip install -r requirements.txt

COPY translator/*.py ./
COPY translator/data/ ./data/
# Committed sample output; copied into the (initially empty) volume on start
COPY translator/translations/ /app/seed-translations/
COPY translator/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod 755 /usr/local/bin/docker-entrypoint.sh \
 && useradd --uid 10001 --create-home --shell /usr/sbin/nologin app \
 && mkdir -p /data/translations \
 && chown -R app:app /data

USER app
VOLUME /data/translations
EXPOSE 8001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8001/health', timeout=4).status == 200 else 1)"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["python", "server.py"]
