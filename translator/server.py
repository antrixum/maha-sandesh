"""
MahaGR Translation Service — HTTP wrapper around gr_translator.py.

Endpoints:
  GET  /health                 liveness check
  POST /translate              {"gr_code": "<18 digits>"} -> download + translate a GR
                               with "cached_only": true, 404 unless it is translated already (never calls Gemini)
  GET  /files/<name>           serve a generated/sample file from OUTPUT_DIR
  POST /documents              body = a PDF, .docx, JPG or PNG; starts translating it (documents.py)
  GET  /documents/<id>         how far it is
  GET  /documents/<id>/<file>  translated.pdf, translated.png or original.png
       /documents needs X-Owner (whose document it is; set by the API from the session) and X-File-Name (URI-encoded)

Env:
  PORT                 listen port (default 8001)
  OUTPUT_DIR           where PDFs/PNGs are written and served from (default ./translations)
  GR_MAX_PARALLEL      GRs translated at the same time (default 3); one more is answered 429
  TRANSLATOR_API_KEY   if set, POST endpoints and /documents require header X-Translator-Key with this value
"""

import json
import os
import re
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import gr_translator  # noqa: E402  (loads .env, self-installs deps)
import documents  # noqa: E402

PORT = int(os.getenv("PORT", "8001"))
OUTPUT_DIR = Path(os.getenv("OUTPUT_DIR", str(HERE / "translations"))).resolve()
API_KEY = os.getenv("TRANSLATOR_API_KEY", "").strip()
MAX_TRANSLATIONS = max(1, int(os.getenv("GR_MAX_PARALLEL", "3") or 3))  # GRs translated at the same time

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

FILE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
CONTENT_TYPES = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".json": "application/json; charset=utf-8",
}
IMMUTABLE_EXT = {".png", ".jpg", ".jpeg"}

# Serialize work per GR code so concurrent requests don't write the same files.
_locks: dict = {}
_locks_guard = threading.Lock()
_translating = threading.BoundedSemaphore(MAX_TRANSLATIONS)


def _lock_for(code: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(code, threading.Lock())


class Handler(BaseHTTPRequestHandler):
    server_version = "MahaGRTranslator/1.0"

    # ---- helpers -------------------------------------------------------
    def _json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            return {}

    def _authorized(self) -> bool:
        return not API_KEY or self.headers.get("X-Translator-Key", "") == API_KEY

    # ---- routes --------------------------------------------------------
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/health"):
            return self._json(200, {"status": "ok", "service": "gr-translator"})
        if path.startswith("/files/"):
            return self._serve_file(path[len("/files/"):])
        if path.startswith("/documents/"):
            return self._document(path[len("/documents/"):])
        return self._json(404, {"error": "Not found"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if not self._authorized():
            return self._json(401, {"error": "Invalid translator API key."})
        if path == "/translate":
            return self._translate()
        if path == "/documents":
            return self._new_document()
        return self._json(404, {"error": "Not found"})

    def _translate(self):
        body = self._read_json()
        code = str(body.get("gr_code", ""))
        if not re.fullmatch(r"[0-9]{18}", code):
            return self._json(400, {"error": "Enter the 18-digit GR number."})
        if body.get("cached_only") and not gr_translator.is_cached(code, OUTPUT_DIR):
            return self._json(404, {"error": "Not translated yet."})
        try:
            with _lock_for(code):
                result = self._translated(code)
            if result is None:
                return self._json(429, {"error": "Many translations are running. Please try again in a minute."})
        except gr_translator.GRNotFound as e:
            return self._json(404, {"error": str(e)})
        except gr_translator.GRSiteUnavailable as e:
            print(f"[gr] {e}", file=sys.stderr, flush=True)
            return self._json(503, {"error": "gr.maharashtra.gov.in is not answering. Please try again later."})
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return self._json(500, {"error": f"Failed to process GR: {e}"})
        # Expose file names, not server-local paths.
        for key in ("original_pdf", "translated_pdf", "original_preview", "translated_preview"):
            if result.get(key):
                result[key] = Path(result[key]).name
        return self._json(200, result)

    @staticmethod
    def _translated(code: str):
        """The GR's files, translated now if need be; None when too many are being translated."""
        if gr_translator.is_cached(code, OUTPUT_DIR):
            return gr_translator.fetch_and_process_gr(code, str(OUTPUT_DIR))
        if not _translating.acquire(blocking=False):
            return None
        try:
            return gr_translator.fetch_and_process_gr(code, str(OUTPUT_DIR))
        finally:
            _translating.release()

    def _new_document(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > documents.MAX_BYTES:
                raise documents.DocumentError("The file is too large.", 413)
            data = self.rfile.read(length)
            return self._json(202, documents.create(self.headers.get("X-Owner", ""), unquote(self.headers.get("X-File-Name", "")), data))
        except documents.DocumentError as e:
            return self._json(e.status, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            print(f"[documents] upload failed: {type(e).__name__}", file=sys.stderr, flush=True)
            return self._json(500, {"error": "The document could not be saved."})

    def _document(self, rest: str):
        if not self._authorized():
            return self._json(401, {"error": "Invalid translator API key."})
        doc_id, _, name = rest.partition("/")
        owner = self.headers.get("X-Owner", "")
        try:
            if not name:
                return self._json(200, documents.view(doc_id, owner))
            data = documents.file_path(doc_id, owner, name).read_bytes()
        except documents.DocumentError as e:
            return self._json(e.status, {"error": str(e)})
        self.send_response(200)
        self.send_header("Content-Type", documents.FILES[name])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, no-store")
        self.end_headers()
        self.wfile.write(data)

    def _serve_file(self, name: str):
        if not FILE_NAME_RE.match(name):
            return self._json(400, {"error": "Invalid file name."})
        file_path = (OUTPUT_DIR / name).resolve()
        if file_path.parent != OUTPUT_DIR or not file_path.is_file():
            return self._json(404, {"error": "File not found."})
        ext = file_path.suffix.lower()
        data = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header(
            "Cache-Control",
            "public, max-age=604800" if ext in IMMUTABLE_EXT else "no-cache, must-revalidate",
        )
        self.end_headers()
        self.wfile.write(data)


def main():
    documents.start()
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"[gr-translator] listening on 0.0.0.0:{PORT}, output dir {OUTPUT_DIR}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
