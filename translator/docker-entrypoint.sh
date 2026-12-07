#!/bin/sh
set -eu
# Seed the committed sample translations into OUTPUT_DIR without overwriting
# anything already there (OUTPUT_DIR is a persistent volume on AG1).
mkdir -p "${OUTPUT_DIR}"
cp -rn /app/seed-translations/. "${OUTPUT_DIR}/" 2>/dev/null || true
exec "$@"
