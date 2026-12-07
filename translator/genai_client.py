"""Builds the Gemini client for either Vertex AI or AI Studio.

Production uses Vertex AI (GEMINI_USE_VERTEX=true), which bills the Google
Cloud project postpaid and logs in with the service account named by
GOOGLE_APPLICATION_CREDENTIALS. Without that flag the AI Studio key in
GEMINI_API_KEY is used, as before. Model names are the same on both.

The same file lives in translator/ and worker/python_service/; keep them in step.
"""
import os
from typing import Optional


def use_vertex() -> bool:
    return os.getenv("GEMINI_USE_VERTEX", "").strip().lower() in ("1", "true", "yes")


def gemini_configured() -> bool:
    if use_vertex():
        return bool(os.getenv("GOOGLE_CLOUD_PROJECT", "").strip())
    return bool(os.getenv("GEMINI_API_KEY", "").strip())


def describe_backend() -> str:
    if use_vertex():
        return f"Vertex AI ({os.getenv('GOOGLE_CLOUD_PROJECT', '').strip()}, {vertex_location()})"
    return "AI Studio API key"


def vertex_location() -> str:
    return os.getenv("GOOGLE_CLOUD_LOCATION", "").strip() or "global"


def embedding_location() -> str:
    # gemini-embedding-001 is not served from Vertex's "global" endpoint, and
    # gemini-3.1-flash-lite is only served from "global", so embeddings get
    # their own region.
    return os.getenv("GOOGLE_CLOUD_EMBEDDING_LOCATION", "").strip() or "asia-south1"


def make_genai_client(api_key: Optional[str] = None, for_embeddings: bool = False):
    from google import genai

    if use_vertex():
        project = os.getenv("GOOGLE_CLOUD_PROJECT", "").strip()
        if not project:
            raise ValueError("GEMINI_USE_VERTEX=true needs GOOGLE_CLOUD_PROJECT")
        location = embedding_location() if for_embeddings else vertex_location()
        return genai.Client(vertexai=True, project=project, location=location)

    key = (api_key or os.getenv("GEMINI_API_KEY", "")).strip()
    if not key:
        raise ValueError("GEMINI_API_KEY is not set (or set GEMINI_USE_VERTEX=true for Vertex AI)")
    return genai.Client(api_key=key)
