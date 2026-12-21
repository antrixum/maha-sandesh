# Test set scores (C.12)

One line per run of `evals/run.py` on `questions.json` (30 answerable questions, 16 English and
14 Marathi, from 15 GRs not used to tune search; 10 unanswerable). Keep the run's JSON in
`results/` and add its line here, so changes to search or answers can be compared.

| Date | Run | GRs indexed | search@1 | search@5 | cited | fact | language | citations real | refused | rewritten | s / question | $ / question | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-21 | c12-baseline | 506 | 29/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 10/10 | 4 | 9.2 | 0.0128 | Answers by gemini-3.5-flash (30 s limit, then gemini-3.1-flash-lite: 3 of 40 fell back). The one search@1 miss had its GR second. |
