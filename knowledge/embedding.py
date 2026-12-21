"""What goes into a passage's meaning vector, and the vectors for passages and questions.

Each passage is embedded with its document's title and its section on top:
  <title>\n<section>\n<text>
A passage such as "२. सदर प्रकल्पाचे कार्यान्वयन..." says little alone; the title says what it is about.
In the C.06 tests (20 questions, half English and half Marathi, over 10 GRs) this found the
passage holding the answer in the top 3 every time, against 18 of 20 for the text alone. Adding
the English title as well made it worse. The title is the document's own (kb_documents.title,
in Marathi for a GR), not the portal's English one.
"""
import ai
from config import EMBED_DIMS, EMBED_MODEL

MODEL, DIMS = EMBED_MODEL, EMBED_DIMS


def passage_text(title: str, section: str | None, text: str) -> str:
    return "\n".join(part.strip() for part in (title, section or "", text) if part and part.strip())


def passages(texts: list[str], ref: str | None = None) -> list[list[float]]:
    """Vectors for passage_text() strings, in order."""
    if not texts:
        return []
    vectors, _ = ai.embed(texts, purpose="embed", task_type="RETRIEVAL_DOCUMENT", dims=DIMS, ref=ref)
    return vectors


def question(text: str) -> list[float]:
    vectors, _ = ai.embed([text], purpose="embed-question", task_type="RETRIEVAL_QUERY", dims=DIMS)
    return vectors[0]
