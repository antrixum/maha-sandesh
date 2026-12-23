"""Scores personal relevance (M.09b): the same questions asked by different people.

  docker exec mahasandesh2-knowledge python evals/personal.py      (search only, about $0.10)

  own department   a vague question finds a document of the person's own department in the first 5
  same documents   a question that names a department finds the same first 5 for everyone. The
                   reranker varies a little by itself, so asking twice as nobody is shown beside it
"""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import graph  # noqa: E402
import search  # noqa: E402


def own(result: dict, me: search.Asker) -> bool:
    nodes = graph.nodes_of_all([r["doc_id"] for r in result["results"]])
    return any(set(r["departments"]) & set(me.departments) or nodes.get(r["doc_id"], set()) & set(me.nodes) for r in result["results"])


def main(log=print) -> dict:
    data = json.loads((HERE / "personal_questions.json").read_text(encoding="utf-8"))
    people = data["people"]
    asks = [(q, p) for q in data["vague"] for p in people] + [(q, p) for q in data["named"] for p in [None, None, *people]]
    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(lambda a: search.search(a[0], profile={"unit": a[1]["unit"]} if a[1] else None), asks))
    scores: dict = {}
    n = len(data["vague"]) * len(people)
    for (q, p), result in zip(asks[:n], found[:n]):
        me = search.asker({"unit": p["unit"]})
        if me and me.name:
            ok = own(result, me)
            scores.setdefault(p["who"], []).append(ok)
            log(f"{'ok  ' if ok else 'MISS'} {p['who'][:22]:<22} {q[:60]} {[(r['gr_number'][-6:], r['passages'][0]['score']) for r in result['results']]}")
    rest = found[n:]
    each = 2 + len(people)
    overlap = {"asked twice": [], "different people": []}
    for i, q in enumerate(data["named"]):
        sets = [{r["gr_number"] for r in result["results"]} for result in rest[i * each:(i + 1) * each]]
        overlap["asked twice"].append(len(sets[0] & sets[1]) / max(1, len(sets[0])))
        overlap["different people"] += [len(sets[0] & s) / max(1, len(sets[0])) for s in sets[2:]]
        log(f"     named {q[:60]} applied: {[bool(r['personal']) for r in rest[i * each:(i + 1) * each]]}")
    summary = {"own department in the first 5": {who: f"{sum(v)}/{len(v)}" for who, v in scores.items()},
               "same documents": {k: round(sum(v) / len(v), 2) for k, v in overlap.items()}}
    log(json.dumps(summary, ensure_ascii=False))
    return summary


if __name__ == "__main__":
    main()
