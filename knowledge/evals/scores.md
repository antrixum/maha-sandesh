# Test set scores (C.12)

One line per run of `evals/run.py` on `questions.json` (30 answerable questions, 16 English and
14 Marathi, from 15 GRs not used to tune search; 10 unanswerable). Keep the run's JSON in
`results/` and add its line here, so changes to search or answers can be compared.

| Date | Run | GRs indexed | search@1 | search@5 | cited | fact | language | citations real | refused | rewritten | s / question | $ / question | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-21 | c12-baseline | 506 | 29/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 10/10 | 4 | 9.2 | 0.0128 | Answers by gemini-3.5-flash (30 s limit, then gemini-3.1-flash-lite: 3 of 40 fell back). The one search@1 miss had its GR second. |
| 2026-12-23 | m09a-gr | 802 | 29/30 | 29/30 | 29/30 | 30/30 | 30/30 | 30/30 | 10/10 | 0 | 7.4 | about 0.02 | Search by parts, places per kind of source, dates no longer filter. The one miss: 12 near-identical GRs of 17 Dec 2026; the answer was right and cited a sister GR. Run 5 at a time. |
| 2026-12-23 | m09b-gr | about 805 | 29/30 | 29/30 | 29/30 | 30/30 | 30/30 | 30/30 | 10/10 | 0 | 7.7 | 0.0127 | With scope, city departments and personal relevance in place (none used in this set). Same single miss as m09a-gr. |
| 2026-12-23 | m10-live-gr | 809 | 28/30 | 29/30 | 29/30 | 30/30 | 30/30 | 30/30 | 10/10 | 1 | 7.4 | about 0.02 | On v2 after the deploy, with links saved. Same miss as before. The cost in the three m10-live files is too high: they ran side by side and counted each other's spend. |

# PMC test set scores (M.04)

`evals/run.py --questions evals/pmc_questions.json`: 15 answerable questions on PMC's five departments (11 English, 4 Marathi; 5 of them need a GR and a PMC document or Act together) and 5 unanswerable. search@5 and cited need every document the question names. With 15 questions, one is 7 points: treat a change of 1 as noise.

| Date | Run | Documents indexed | search@1 | search@5 | cited | fact | language | citations real | refused | rewritten | s / question | $ / question | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-23 | m04-pmc-baseline | 802 | 11/15 | 9/15 | 8/15 | 9/15 | 12/15 | 15/15 | 5/5 | 6 | 9.3 | 0.0191 | Before M.09. One-document questions: 7/10 found and cited; two-document: 2/5 found, 1/5 cited. Run 4 at a time. Language misses are the 3 "no evidence" answers. Rescored from the saved answers after the fact check was tightened. |
| 2026-12-23 | m09a-pmc | 802 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 5/5 | 0 | 9.0 | about 0.02 | As m09a-gr; charters not yet re-split. These changes were made while looking at this set's misses, so it no longer measures new questions: see the held-out set (M.11e). |
| 2026-12-23 | m09b-pmc | about 805 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 5/5 | 0 | 8.9 | 0.018 | As m09b-gr. |
| 2026-12-23 | m10-live-pmc | 809 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 15/15 | 5/5 | 0 | 10.3 | about 0.02 | On v2 after the deploy, charters split by service, links saved. |

## Held-out questions (`pmc_heldout.json`)

10 questions written from randomly drawn PMC documents after search was changed, without looking at what it finds. Not used for tuning.

| Date | Run | search@1 | search@5 | cited | fact | refused | Notes |
|---|---|---|---|---|---|---|---|
| 2026-12-23 | m09b-heldout | 6/8 | 7/8 | 8/8 | 7/8 | 2/2 | No false statement. The fact miss gave the tree counts site by site and left out the total (5,095). One search@1 miss is a third copy of the same circular; the other found its document only for one part of a two-part question. |
| 2026-12-23 | m10-live-heldout | 6/8 | 8/8 | 8/8 | 8/8 | 2/2 | On v2 after the deploy. |

## Links (M.08), checked by hand

49 of the links saved on v2, drawn at random among those in use (all 14 by AI, 25 by rule, 10 from PMC's own department tag): 45 right, 2 debatable (BharatNet to Road, Swadhar hostels to Social Welfare), 2 wrong, both sections found by rule. Reading all section links showed 4 mistakes in the rule; after the fix 10 links change, each checked, and nothing else moves.

## Following links (M.09), search only

On the 30 GR and 15 PMC questions, adding up to 6 passages one link away in the knowledge graph changed no result (15/15 and 29/30 both ways); the added passages scored 0 or 1. Off (`FOLLOW_LINKS` in `search.py`) until a set with questions that need it (M.11e). Measured with links worked out in memory, before any were saved.

## Personal relevance (M.09b), `evals/personal.py`

10 vague questions, right department in the first 5: PMC water engineer 10/10, Water Resources officer 6/10. The index held six Water Resources GRs, and none is about funds, committees, permissions or spending powers, which are the 4 misses. Questions that name a department: the first 5 overlap 0.88 between people, against 0.90 when the same person asks twice, and personal relevance was applied to none of them.
