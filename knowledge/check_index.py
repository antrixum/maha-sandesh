"""Checks the search index with one made-up passage, in a collection of its own.

  python check_index.py write     add the passage
  python check_index.py find      find it by meaning and by words (run again after a restart)
  python check_index.py clean     remove it

On the server:  docker exec mahasandesh2-knowledge python check_index.py write
"""
import sys

import index

NAME = "check"
ID = "00000000-0000-0000-0000-000000000001"
VECTOR = [1.0, 0.0, 0.0, 0.0]


def main(step: str) -> int:
    if step == "write":
        index.client().delete_collection(NAME)
        index.create_collection(NAME, len(VECTOR))
        index.put([index.Passage(ID, "मॅट्रिकोत्तर शिष्यवृत्ती योजना", VECTOR, {"departments": [21], "districts": []})], NAME)
        print("Passage added")
    elif step == "find":
        ways = {"meaning": {"vector": VECTOR}, "words": {"text": "शिष्यवृत्ती"}, "both": {"vector": VECTOR, "text": "शिष्यवृत्ती"}}
        found = {way: [h.id for h in index.search(**query, collection=NAME)] == [ID] for way, query in ways.items()}
        print("Found by " + ", ".join(f"{way}: {ok}" for way, ok in found.items()))
        return 0 if all(found.values()) else 1
    elif step == "clean":
        index.client().delete_collection(NAME)
        print("Removed")
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
