# Test set scores (C.12)

One line per run of `evals/run.py` on `questions.json` (30 answerable questions, 16 English and
14 Marathi, from 15 GRs not used to tune search; 10 unanswerable). Keep the run's JSON in
`results/` and add its line here, so changes to search or answers can be compared.

| Date | Run | GRs indexed | search@1 | search@5 | cited | fact | language | citations real | refused | rewritten | s / question | $ / question | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-21 | c12-baseline | 506 | 29/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 10/10 | 4 | 9.2 | 0.0128 | Answers by gemini-3.5-flash (30 s limit, then gemini-3.1-flash-lite: 3 of 40 fell back). The one search@1 miss had its GR second. |
| 2026-12-23 | m09a-gr | 802 | 29/30 | 29/30 | 29/30 | 30/30 | 30/30 | 30/30 | 10/10 | 0 | 7.4 | about 0.02 | Search by parts, places per kind of source, dates no longer filter. The one miss: 12 near-identical GRs of 17 Dec 2026; the answer was right and cited a sister GR. Run 5 at a time. |

# PMC test set scores (M.04)

`evals/run.py --questions evals/pmc_questions.json`: 15 answerable questions on PMC's five departments (11 English, 4 Marathi; 5 of them need a GR and a PMC document or Act together) and 5 unanswerable. search@5 and cited need every document the question names. With 15 questions, one is 7 points: treat a change of 1 as noise.

| Date | Run | Documents indexed | search@1 | search@5 | cited | fact | language | citations real | refused | rewritten | s / question | $ / question | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-23 | m04-pmc-baseline | 802 | 11/15 | 9/15 | 8/15 | 9/15 | 12/15 | 15/15 | 5/5 | 6 | 9.3 | 0.0191 | Before M.09. One-document questions: 7/10 found and cited; two-document: 2/5 found, 1/5 cited. Run 4 at a time. Language misses are the 3 "no evidence" answers. Rescored from the saved answers after the fact check was tightened. |
| 2026-12-23 | m09a-pmc | 802 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 5/5 | 0 | 9.0 | about 0.02 | As m09a-gr; charters not yet re-split. These changes were made while looking at this set's misses, so it no longer measures new questions: see the held-out set (M.11e). |
