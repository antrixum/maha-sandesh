# TODO: municipal corporation first, then the other sources

Agreed 23 Dec 2026. The demo is Ask only, for Pune (PMC). Existing GRs stay, and one Ask answers from GRs and the new sources together. Courts and news come last. Research: [municipal-sources.md](municipal-sources.md). The wider plan is [tasks.md](tasks.md). A box is ticked only when its "Done when" has been seen to be true.

## Now, alongside everything else (others' replies take time)
- [ ] **M.00 Letters**: NITI Aayog and Ministry of Finance (permission), eCourtsIndia (may we store orders and show them to users). *I draft, you send.* Asking commits us to nothing.
  *23 Dec: drafts are in [municipal-letters.md](municipal-letters.md), ready for you to fill in and send.*

## Priority 1: PMC demo

**Step A: five departments, end to end** (Water Supply, Building Development, Road, Solid Waste, Tree Authority)
- [x] **M.01 Write up the research** in `docs/municipal-sources.md`, and the TODO in `docs/todo.md`; cross-link S.11, S.15, S.19, C.22 and C.26 in `docs/tasks.md`.
- [ ] **M.02 Record the PMC permission** (who, date, scope). *You: send me the letter or its details.*
- [x] **M.03 Migration 011 and graph import**: departments, themes, items and links from `docs/pmc-knowledge-graph.html`.
  Done when: all 36 departments and every link in that file are in Postgres.
  *23 Dec: built. All 36 departments, 275 items and all 32 links of that file load, and loading twice changes nothing. Live on v2: 36 departments, 275 items, 15 themes, 10 Acts.*
- [x] **M.04 PMC test set, written before search changes**: 15 questions on the five departments and 5 unanswerable; at least 5 need a GR and a PMC document in the same answer.
  *23 Dec: `knowledge/evals/pmc_questions.json`; baseline in `knowledge/evals/scores.md`: all documents found for 9 of 15, cited for 8, facts right for 9, 5 of 5 refused. You: have someone who reads Marathi check the expected facts.*
- [ ] **M.05 PMC connector** (`knowledge/connectors/pmc.py`): small pages, slow rate, daily, picks up changed files, reports its counts.
  Done when: a second run adds nothing, and a new circular appears within a day.
  *23 Dec: built. On PMC's live site a second run added nothing (Acts, disclosures, reports, projects). Every source starts switched off. Still to see: a new circular arriving within a day, on v2.*
  *23 Dec, later: the M.08 push broke the department lookup, so the next daily check would have failed; fixed, and tried on the live lists. One broken entry in PMC's committee decisions hangs their site; the connector now leaves out only that entry and counts it. Both go out with the next push.*
- [x] **M.06 Pipeline for non-GR documents**: keep the source's title, split Acts by section, check the text test on English PDFs, read web pages as well as PDFs.
  Done when: a question on the MMC Act cites the right section and page.
  *23 Dec: built. MMC Act: 560 sections, no OCR needed; UDCPR: 585 numbered parts. Section 63 is stored with its page. On v2 a real question on section 63 cited it at page 84.*
- [x] **M.07 Load the first set**: Acts and rules, then the five departments' RTI s.4 and s.60A disclosures, charters, reports, projects and 2025-26 circulars. Report the real cost per page.
  *23 Dec: 113 of 118 indexed (2,724 pages, 1,164 of them by OCR). The other 5 are reports whose links are dead on PMC's site. OCR cost about $0.0025 a page read, more than the $0.0015 of GRs, because of dense tables: use it for the Step B estimate.*
- [x] **M.08 Links**: departments by the three steps above, Act sections by rule, for these documents and the GRs already indexed (506 on 21 Dec) and new ones. Review list on the admin Knowledge page.
  Done when: at least 90% of a hand-checked sample of 50, GRs among them, is right.
  *23 Dec: built (`knowledge/links.py`, review list on the admin Knowledge page). Tried on all 691 GRs without saving: about 13 clearly reach PMC and are linked, a few more wait for a person, the rest concern other places. Live on v2 the same day: every document is linked, and of 49 links checked by hand 45 are right (92%), 2 debatable, 2 wrong; the rule behind the wrong ones is corrected. You: 18 unsure links wait on the admin Knowledge page, and are not used until you accept them.*
  - [x] **M.08b Source controls on the admin Knowledge page** (agreed 23 Dec 2026): for each outside source, an on/off switch, a **Check now** button, and the last check: when it ran, what it found, what was skipped and why, or the error.
    - Done when: a source can be switched on, checked and switched off from the page with no server command, and the counts shown match the `kb_sources.last_run` record.
    - *23 Dec: built and tried in a browser on a throwaway database with PMC's live Acts page: counted while off (9), switched on (9 new), checked again (0 new), switched off. Checking a source that is off only counts.*
- [x] **M.09 Search and answers across sources**: scope, places per source kind, authority order, links followed 1-2 steps (scored on and off).
  Done when: GR scores do not drop (baseline 30/30 found, 30/30 cited, 10/10 refused), and the right document is in the top 5 for at least 13 of the 15.
  *23 Dec: built. PMC 15/15 found, cited and right; GRs 29/30, 29/30 and 10/10 refused (the miss is one of 12 near-identical GRs; the answer was right). On 10 new questions: 8 of 8 cited the right document, 2 of 2 refused. Following links changed nothing, so it is off (`evals/scores.md`).*
  *From the M.04 baseline, to fix here:*
  - [x] **Charters: split by service**, each passage naming its service. Asked about a new water connection (12 days, Rs 10), Ask answered 7 days and no fee, from two other certificates in the same charter.
  - [x] **Table documents** (work order register, monthly fines): a passage of rows must carry the document's title, month and column names. Neither question found its document.
  - [x] **Questions in two parts**: search each part, so the Act or PMC document is not crowded out by GRs. 1 of 5 such questions cited both documents.
  - [x] "The indexed GRs do not answer this question" and similar lines become source-neutral.
  - [x] **M.09b Personal relevance** (agreed 23 Dec 2026). The person's workplace, role and districts help only when the question names no department; the question always comes first.
    - A vague question also gets a second search within their department, so its documents are considered at all. For PMC staff, that is their department in the graph.
    - Between equally good matches, their department and district come first. Nothing is hidden: rules that apply to every department still appear.
    - The wording fits the role (officer: rule, limits, approving authority; citizen: eligibility, steps). Facts and citations do not change. If the answer differs by department, it says so.
    - Only department, role and districts go to the AI, never the name or phone number. The departments someone follows for alerts are not taken as where they work.
    - Done when: 10 vague questions asked as an irrigation (Water Resources) officer, a PMC water engineer and a citizen each find the right department's document in the top 5; questions that name a department find the same documents for all three; GR scores do not drop.
    - *23 Dec: built. Water engineer 10 of 10. Water Resources officer 6 of 10: only six of its GRs are indexed, none on the other 4 subjects; check again when older GRs are in. Only the department goes to the AI; districts just order results. Citizens get the wording, there being no "own department" to find.*
- [ ] **M.10 Ask page**: scope picker, source labels, related departments; English and Marathi; phone and desktop.
  *23 Dec: built and tried in a browser, phone and desktop, on a throwaway database with a made-up answer. To tick after trying it on v2.*
  - [ ] **M.10b Personal relevance on the page**: an optional question, "Which department or office do you work in?" (State or PMC department; new profile field, next migration), on sign-up and in Settings, with a switch to turn personalisation off.
    - The answer shows "Prioritised for Water Resources" with "Search all departments" beside it.
    - Done when: someone who skips the question or turns it off gets the same answers as today, and changing the department changes the next answer.
- [ ] **Gate M1**: you try the five departments on mahasandesh2.antrixum.com. *You: also approve the cost of Step B.*

**Step B: all departments**
- [x] **M.11a Pay lists** (agreed 24 Dec 2026): named employees' pay and retirement dates are left out of every PMC document before it is stored or indexed (`knowledge/paylists.py`). Four disclosures held them: Water Supply, Building Development and both Tree Authority ones.
- [ ] **M.11 Load the rest**: every department's disclosures, charters, reports and projects; circulars and committee decisions from Jan 2025, without staffing ones.
  Done when: at least 95% are indexed and each failure has a reason.
  *Estimate, 23 Dec, from PMC's lists and a sample of about 60 files: 688 circulars, 171 disclosures and charters, 93 reports, 41 projects and about 340 committee papers (over half are agendas), so 14,000 to 19,000 pages, more than the 8,000-10,000 first guessed for both steps. About $20-35. Around a quarter of the reports sampled have dead links on PMC's site.*
- [ ] **M.11b Older circulars and decisions by title only**; when one is among the best matches, its full text is read and indexed for next time, and the answer says it was found but not yet read.
- [ ] **M.11c Department duties** drawn from the RTI s.4 disclosures, each with its page. *You: check the 36 summaries.*
- [ ] **M.11d Schemes, projects and places in the graph**, only if M.09 showed that following links improves answers. *23 Dec: it did not, on questions that ordinary search already answers. Decide after M.11e.*
- [ ] **M.11e Test set grown** to 30 questions over at least 12 departments, plus 10 unanswerable.
  Done when: right document in the top 5 for at least 27 of 30, every citation real, 10 of 10 refused.
- [ ] **Gate M2**: you accept it for the demo.

## WhatsApp alerts: personas and matching (paused 24 Dec 2026)

Measured on the 580 real GRs of 7-20 Dec 2026, no district chosen, alerts a week: Citizen 2.5 before, 85 with AL.1 alone; Contractor 1.5 and 29.5; Banking 36.5 and 36.5; Official 10 and 12.5; Consultant 8 and 9.5; Student 0 and 9. The department list for five personas is live (`9757dd6`), but changes little until AL.1 is.

- [ ] **AL.1 Matching fix**: one set of group names for the classifier and the personas, "not applicable" means everyone, and funding GRs reach whoever picked "Funds and budgets". *Built, matcher checks pass; on the local branch `alerts-matching-wip`, not pushed. Do not put it live before AL.2 and AL.3.*
- [ ] **AL.2 Combine similar GRs** of one department on one day into one message. May need a new WhatsApp template, approved by WhatsApp. Estimate with AL.1: Citizen 51.5, Contractor 20, Banking 9 a week.
- [ ] **AL.3 Citizen's starting departments**: take out Disability Welfare and Cultural Affairs (people can still add them). With AL.1 and AL.2: about 18.5 a week, 7 on the busiest day. *You: decide whether disability welfare gets its own persona.*
- [ ] **AL.4 Correct the alerts-a-week figures** on the website (`est` in `web/src/data/reference.ts`, and `estimate()` in `choices.ts`), which are made up and mostly too low.
  Done when: AL.1-AL.4 are measured again on recent GRs and you accept the numbers; then they go live together.
- [ ] **AL.5 The existing subscriber** has a Citizen persona but no saved departments or topics, so gets every GR. Give them the persona's choices, once AL.1-AL.4 are live. Also decide whether an empty profile should mean "everything".
- [ ] **AL.6 Save each new GR's labels** (topic, audience, groups), so volumes and missed alerts can be checked without paying to classify again.
- [ ] **AL.7 PMC alerts, only when wanted**: PMC departments and the 15 stored subjects as a separate choice, not mixed into the 11 State topics. Today PMC documents send no alerts.
- [ ] *You:* check the consent wording at sign-in, the Marathi on the landing page, and whether Twilio needs the new opt-in description; decide whether subscribers may keep changing departments and topics.

## Priority 2: National evidence
- [ ] **M.12 Record the replies** to the M.00 letters; load only what is allowed.
- [ ] **M.13 NITI division reports**: those relevant to city departments first, then monthly.
- [ ] **M.14 Economic Survey 2025-26**: chapters 9-12 and 15 first; Excel figures wait for the `indicators` table (3.02).

## Priority 3: World Bank
- [ ] **M.15 Open-licence reports** on urban, water, waste, transport and housing topics.
- [ ] **M.16 Blogs and news**, once they agree to our use or confirm it counts as non-commercial.

## Priority 4: Courts (your decision pending)
- [ ] **M.17 Decide** on eCourtsIndia. Needs their written answer from M.00. Then use the Rs 200 free credit to count PMC cases. *You: create the account.*
- [ ] **M.17b Graph check**: measure speed and depth against the three conditions above; stay on Postgres or move.
- [ ] **M.18 Connector**: PMC's Supreme Court and High Court cases first, linked to departments and to the Acts they cite.

## Priority 5: News (your decision pending)
- [ ] **M.19 Compare suppliers** for a week on Pune and Marathi coverage: NewsAPI.ai's free 2,000 searches against the feeds; ask PTI for a price.
- [ ] **M.20 Daily news**: group repeats, link to departments, show headline, excerpt and link only. Never used as evidence for what the law says.

## Later
- [ ] Check discounted batch OCR before the full GR archive (C.18, estimated at $380); a second corporation, to prove nothing is PMC-only.
