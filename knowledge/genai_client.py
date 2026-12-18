"""Builds the Gemini client. Gemini runs on Vertex AI only.

Usage is billed postpaid to the Google Cloud project in GOOGLE_CLOUD_PROJECT.
Credentials come from Application Default Credentials: in production the
service-account key named by GOOGLE_APPLICATION_CREDENTIALS, locally
`gcloud auth application-default login`.

The same file lives in translator/, worker/python_service/ and knowledge/; CI checks
that the copies are identical.
"""
import os


def vertex_project() -> str:
    return os.getenv("GOOGLE_CLOUD_PROJECT", "").strip()


def vertex_location() -> str:
    return os.getenv("GOOGLE_CLOUD_LOCATION", "").strip() or "global"


def embedding_location() -> str:
    # gemini-embedding-001 is not served from Vertex's "global" endpoint, and
    # gemini-3.1-flash-lite is only served from "global", so embeddings get
    # their own region.
    return os.getenv("GOOGLE_CLOUD_EMBEDDING_LOCATION", "").strip() or "asia-south1"


def gemini_configured() -> bool:
    return bool(vertex_project())


def describe_backend() -> str:
    return f"Vertex AI ({vertex_project()}, {vertex_location()})"


def make_genai_client(for_embeddings: bool = False):
    from google import genai

    project = vertex_project()
    if not project:
        raise ValueError("GOOGLE_CLOUD_PROJECT is not set (Gemini runs on Vertex AI)")
    location = embedding_location() if for_embeddings else vertex_location()
    return genai.Client(vertexai=True, project=project, location=location)
