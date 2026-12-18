"""Makes one tiny call of each kind and confirms both were logged to ai_usage.

On the server:  docker exec mahasandesh2-knowledge python check_ai.py
"""
import sys

import ai
from config import FAST_MODEL


def main() -> int:
    vectors, embedded = ai.embed(["शासन निर्णय"], purpose="check", task_type="RETRIEVAL_QUERY")
    response, generated = ai.generate("Reply with the word OK.", purpose="check", model=FAST_MODEL)
    logged = [usage.saved.result(timeout=30) for usage in (embedded, generated)]
    print(f"Embedding: {len(vectors[0])} numbers, {embedded.input_tokens} tokens, ${embedded.cost}, logged: {logged[0]}")
    print(f"Text: {(response.text or '').strip()!r}, {generated.input_tokens}+{generated.output_tokens} tokens, ${generated.cost}, logged: {logged[1]}")
    return 0 if all(logged) else 1


if __name__ == "__main__":
    sys.exit(main())
