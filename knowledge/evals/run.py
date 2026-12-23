"""Scores search, cited answers and refusals on the test set (C.12). Run where the knowledge
service runs (it needs the index, Postgres and Gemini; it costs about $0.02 a question):

  docker exec mahasandesh2-knowledge python evals/run.py              prints the scores
  docker exec mahasandesh2-knowledge python evals/run.py --json       the same as JSON, to keep
  docker exec mahasandesh2-knowledge python evals/run.py --with-added also the questions added on the
                                                                     admin Chat page (kb_eval_questions, C.16)

  docker exec mahasandesh2-knowledge python evals/run.py --questions evals/pmc_questions.json
                                                                     the PMC set (M.04)

--parallel N answers N questions at once (quicker; the seconds per question then run a little high).

Keep each run in knowledge/evals/results/ and add its line to evals/scores.md, so later
changes can be compared. Scores for an answerable question:
  search@1, search@5   its GR is first / in the first 5 GRs search found
  cited                the answer cites its GR (and is not "no evidence")
  fact                 every key fact is in the answer (digits compared without commas)
  language             the answer is in the question's language
  citations real       every cited passage exists and belongs to the GR the citation names
A question may name several documents in "docs" instead of one "gr": then search@1 means one of
them is first, and search@5 and cited need all of them. A list inside docs or facts is "any of",
and facts are looked for in the answer's statements only, not in its list of sources.
An unanswerable question scores "refused" when the answer is "no evidence found".
"""
import argparse
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import answer  # noqa: E402
import db  # noqa: E402
import search  # noqa: E402

_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def normal(text: str) -> str:
    """Lower case, Latin digits, no thousands separators."""
    text = text.translate(_DIGITS).lower()
    return re.sub(r"(?<=\d),(?=\d)", "", text)


def real_citations(sources: list[dict]) -> bool:
    if not sources:
        return True
    with db.connection() as conn:
        rows = dict(conn.execute(
            "SELECT c.id::text, d.external_id FROM kb_chunks c JOIN kb_documents d ON d.id = c.doc_id WHERE c.id = ANY(%s::uuid[])",
            ([s["passage_id"] for s in sources],)).fetchall())
    return all(rows.get(s["passage_id"]) == s["gr_number"] for s in sources)


def options(value) -> list[str]:
    return value if isinstance(value, list) else [value]


def wanted(item: dict) -> list[list[str]]:
    """The documents an answer needs; each is a list of ones that will do."""
    return [options(d) for d in item.get("docs") or [item["gr"]]]


def states(text: str, fact) -> bool:
    """The text says the fact, or any one of a list. A number must stand alone: 12 is not in 2012."""
    text = normal(text)
    return any(re.search(rf"(?<!\d){re.escape(normal(f))}(?!\d)", text) for f in options(fact))


def score_answerable(item: dict, out: dict) -> dict:
    docs = wanted(item)
    found = out.get("found_grs", [])
    claims = " ".join(c["text"] for c in out["claims"])
    cited = {s["gr_number"] for s in out["sources"]}
    return {
        "search@1": any(found[:1] == [d] for need in docs for d in need),
        "search@5": all(set(need) & set(found[:5]) for need in docs),
        "cited": out["status"] != "no_evidence" and all(set(need) & cited for need in docs),
        "fact": out["status"] != "no_evidence" and all(states(claims if item.get("docs") else out["text"], f) for f in item["facts"]),
        "language": bool(claims) and search.language(claims) == item["lang"],
        "citations real": real_citations(out["sources"]),
    }


def added_questions() -> dict:
    """Test questions added on the admin Chat page, in questions.json's shape."""
    with db.connection() as conn:
        rows = conn.execute("SELECT question, lang, gr, facts FROM kb_eval_questions ORDER BY id").fetchall()
    return {"answerable": [{"q": q, "lang": lang, "gr": gr, "facts": list(facts or [])} for q, lang, gr, facts in rows if gr],
            "unanswerable": [{"q": q, "lang": lang} for q, lang, gr, _ in rows if not gr]}


def run(items: dict, log=print, parallel: int = 1) -> dict:
    started = time.time()
    rows = []
    todo = [(kind, item) for kind in ("answerable", "unanswerable") for item in items[kind]]
    with ThreadPoolExecutor(parallel) as pool:
        for (kind, item), out in zip(todo, pool.map(lambda pair: answer.answer(pair[1]["q"]), todo)):
            row = {"kind": kind, "lang": item["lang"], "q": item["q"], "gr": item.get("gr"), "docs": item.get("docs"), "status": out["status"],
                   "rewritten": out["rewritten"], "dropped": len(out["dropped"]), "seconds": out["seconds"],
                   "found_grs": out.get("found_grs", [])[:5], "cited": sorted({s["gr_number"] for s in out["sources"]}),
                   "claims": [c["text"] for c in out["claims"]], "text": out["text"]}
            row["scores"] = score_answerable(item, out) if kind == "answerable" else {"refused": out["status"] == "no_evidence"}
            failed = [k for k, ok in row["scores"].items() if not ok]
            log(f"{'ok  ' if not failed else 'MISS'} {kind[:6]} {item['lang']} {out['status']:<11} {out['seconds']:>5.1f}s "
                f"{item['q'][:70]}{'  <- ' + ', '.join(failed) if failed else ''}")
            rows.append(row)

    def share(kind, key, lang=None):
        picked = [r for r in rows if r["kind"] == kind and (lang is None or r["lang"] == lang)]
        return {"n": len(picked), "ok": sum(r["scores"][key] for r in picked)}

    keys = ["search@1", "search@5", "cited", "fact", "language", "citations real"]
    summary = {key: share("answerable", key) for key in keys}
    summary["by language"] = {lang: {key: share("answerable", key, lang) for key in ("search@5", "cited")} for lang in ("en", "mr")}
    summary["refused"] = share("unanswerable", "refused")
    summary["rewritten"] = sum(r["rewritten"] for r in rows)
    summary["claims dropped"] = sum(r["dropped"] for r in rows)
    summary["seconds per question"] = round(sum(r["seconds"] for r in rows) / len(rows), 1)
    with db.connection() as conn:
        cost = conn.execute("SELECT coalesce(sum(cost_usd), 0) FROM ai_usage WHERE created_at >= to_timestamp(%s) "
                            "AND purpose IN ('answer', 'check-citations', 'understand', 'rerank', 'embed-question')",
                            (started,)).fetchone()[0]
        indexed = conn.execute("SELECT count(*) FROM kb_documents WHERE index_status = 'indexed'").fetchone()[0]
    summary["cost per question usd"] = round(float(cost) / len(rows), 4)
    return {
        "run_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "version": (os.environ.get("GIT_SHA") or "")[:7] or None,
        "models": {"answer": answer.ANSWER_MODEL, "fast": answer.FAST_MODEL},
        "indexed_documents": indexed,
        "summary": summary,
        "questions": rows,
    }


def report(result: dict) -> str:
    s = result["summary"]
    pct = lambda v: f"{v['ok']}/{v['n']} ({100 * v['ok'] // max(1, v['n'])}%)"  # noqa: E731
    lines = [f"Scores, {result['run_at']}, version {result['version'] or '-'}, {result['indexed_documents']} documents indexed"]
    lines += [f"  {key:<16} {pct(s[key])}" for key in ("search@1", "search@5", "cited", "fact", "language", "citations real")]
    lines.append(f"  {'refused':<16} {pct(s['refused'])}  (unanswerable questions)")
    for lang, v in s["by language"].items():
        lines.append(f"  {lang}: search@5 {pct(v['search@5'])}, cited {pct(v['cited'])}")
    lines.append(f"  rewritten {s['rewritten']}, claims dropped {s['claims dropped']}, "
                 f"{s['seconds per question']} s and ${s['cost per question usd']} a question")
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--json", action="store_true", help="print the full result as JSON (progress goes to stderr)")
    parser.add_argument("--questions", default=str(HERE / "questions.json"))
    parser.add_argument("--with-added", action="store_true", help="also the questions added on the admin Chat page")
    parser.add_argument("--parallel", type=int, default=1, help="questions answered at once")
    args = parser.parse_args()
    items = json.loads(Path(args.questions).read_text(encoding="utf-8"))
    if args.with_added:
        more = added_questions()
        for kind in ("answerable", "unanswerable"):
            items[kind] = items[kind] + more[kind]
    progress = (lambda line: print(line, file=sys.stderr, flush=True)) if args.json else (lambda line: print(line, flush=True))
    result = run(items, progress, args.parallel)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
    print(report(result), file=sys.stderr if args.json else sys.stdout)
