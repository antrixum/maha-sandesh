# MahaSandesh: old vs new feature changes

8 December 2026

## Summary

This compares the live app (mahasandesh.antrixum.com: `web/`, `admin/`, the API and the worker) with the redesign on the design canvas.

- **Retained:** every user-facing function of the live app, citizen and admin, is in the redesign.
- **Changed:** the look (navy only, one typeface, no gradients or emoji), plain-English labels, the admin split into three pages, the Pro offer moved into My alerts, and the subscriber pop-up turned into a full page.
- **New:** a GRs and delivery page that explains every match, a System health page, a sender-down warning, and designed states for errors, loading and empty results.
- **Removed:** nothing a user relies on. What goes is visual (saffron, gradients, category colours, emoji) plus the Pro pop-up.
- **Not yet designed:** Privacy and SMS consent pages (a template exists), and the Pro screens themselves (translation studio, GR assistant, API).

Base for the redesign: the design canvas as of 8 Dec 2026. The old side is described from the code in this repository.

## Retained

Same behaviour as today; only the styling and wording are new.

### Citizen portal

| Feature | Where in the redesign |
|---|---|
| Sign-up with name, WhatsApp number and consent, then a confirmation code | Home, then Sign-up step 2 |
| Sign-in with a WhatsApp code | Sign in |
| Six roles (citizen or farmer, official, consultant, student or teacher, contractor or business, banking) | Sign-up step 2 |
| Eleven topics (intents) | Sign-up step 2 |
| 53 departments, with search, select all and clear | Sign-up step 2 |
| Narrowing each department to some action types | Sign-up step 2, "Action types" on each department |
| Several districts, grouped by the six divisions, with select all and clear | Sign-up step 2 |
| Statewide GRs always included | Sign-up step 2 and How matching works |
| Skip corrigendums (शुद्धीपत्रक), on by default | Sign-up step 2 and My alerts |
| Estimated alerts a week (Very focused, Balanced, High volume) and an estimate on each role | Sign-up step 2 |
| Latest GRs list | Home |
| Change, pause or delete my alerts | My alerts |
| Free or Pro plan shown on the account | My alerts |
| Translate a GR into English, download the translation and the original PDF | Translate a GR |
| The five-step matching explanation (algorithm page) | How matching works |
| Terms, Privacy and SMS consent links | Footer on every page; Terms page designed |
| Link to the admin portal | Home footer, "Admin sign-in" |
| Reply STOP to stop alerts | Alert preview and Terms |

### Admin console

| Feature | Where in the redesign |
|---|---|
| Admin sign-in | Admin sign-in |
| Subscriber list with search, status tabs (All, Active, Paused, Pro) and counts | Subscribers |
| Profile filter including "Custom selection", and a division filter | Subscribers |
| Refresh with "last updated" time, and Export CSV | Subscribers |
| Subscriber profile: all choices, full number, open WhatsApp chat, pause or resume, Pro on or off, delete with confirmation | Subscriber detail |
| WhatsApp sender status | Subscribers, GRs and delivery, System health |
| Re-link the WhatsApp sender by scanning a QR code shown on the admin page | Subscribers, sender card |
| Intent-wise publication breakdown, by department, with Bars and Spider views | GRs and delivery |
| Loading, failed-to-load and no-results states | Subscriber table states |

## Changed

| Area | Old | New | Why |
|---|---|---|---|
| Colour and type | Saffron and blue, gradients, a colour for each category, emoji in headings | One navy (#1E3A6E) on warm white; status colours only for good, warning and bad, always with a word; IBM Plex Sans with Plex Devanagari | Calmer and more official; colour now means something |
| Labels | Internal names such as "Farmers & Agriculture", "Actions ⚙️" | Plain words: "Citizen or farmer", "Action types", "Skip corrigendums" | Easier for first-time users |
| Sign-up flow | One long form | Home takes name, number and consent; step 2 takes all choices, with a live estimate and alert preview beside them | Shorter first step; you see the effect of each choice |
| Alert preview | Generic sample | The real message format: summary, Marathi title, department, date, PDF link, corrigendum label | Matches what people actually receive |
| Matching explanation | A separate long algorithm page | Short "How matching works" on Home, linked to a page with the five checks, one worked GR and three people who do or do not get it | Easier to follow |
| Pro offer | A pop-up listing Translation studio, API & webhooks, AI chatbot | A card in My alerts with the same three features (the chatbot is called "GR assistant") and a Pro early-access button | Shown where it is relevant, not as an interruption |
| Admin layout | One dashboard page | Three pages: Subscribers, GRs and delivery, System health | Each job has its own page |
| Subscriber profile | A pop-up ("Citizen Profile") | A full page with choices, recent alerts, plan and account details | Room for the delivery history |
| Intent breakdown | On the main dashboard, labelled with a fixed "349 Resolutions" | On GRs and delivery, with a department and period filter, top intents called out, and how many subscribers follow the main one | Puts publication patterns next to delivery |
| Phone layout | Desktop page shrunk | Designed phone home screen | Most users arrive from WhatsApp on a phone |

## New

These have no screen in the live app. Some of the data already exists in the backend (the worker's /health report and its manual endpoints); the screens are new.

### Admin: GRs and delivery

- Figures for the last 7 days: new GRs, matched, delivered, waiting.
- A list of GRs with filters (All, Waiting, Sent, No match, Failed). Each GR shows who it matched and why, and who was skipped at which check.
- "Check for new GRs now" and "Send waiting alerts" buttons.
- A delivery log.

### Admin: System health

- Status of each service: website and API, GR checker, WhatsApp sender, translator, database.
- Scheduled jobs with last and next run.
- AI spend this month against the budget, by model.
- Recent events (for example, when the WhatsApp sender logged out) and the deployed version.

### Elsewhere

- A red banner on every admin page when the WhatsApp sender is down, with the number of alerts waiting.
- Subscriber detail: recent alerts sent to that person, with the reason each matched, and when consent was given.
- Sign in: wrong-code and locked states.
- Translate: in-progress and failure states.
- Designed Terms page, using the current Terms text.

## Removed or not yet designed

### Removed

| What | Replaced by |
|---|---|
| Saffron, gradients, category colours, emoji icons | Navy, neutral chips and line icons |
| Pro pop-up | Pro card in My alerts |
| "Citizen Profile" pop-up in admin | Subscriber detail page |
| Fixed "349 Resolutions" label on the intent chart | A "GRs counted" figure that follows the filters |
| The "MahaGRInfo" second name in the Terms | Only "MahaSandesh" on the designed page (keep it in the legal text if it is still needed) |

### Not yet designed

- Privacy and SMS consent pages. They exist in the live app; the Terms page is the template to follow.
- The Pro screens themselves: translation studio, GR assistant and API and webhooks. Only the offer is designed.
- Full list of all GRs ("See all GRs" on Home leads nowhere yet).

## Open issues and decisions needed

1. **The intent data is hard-coded today.** The live breakdown comes from a fixed list in `admin/admin.js`, not the database. Its totals (1,145) do not match the "349 Resolutions" shown beside it, and the Education row counts recruitment twice. The new page needs a query behind it.
2. **Placeholders to fill in:** contact email and phone on the Terms page, the Pro price, and the clean-up job time on System health (2:00 am is a guess).
3. **Estimates are illustrative:** the alerts-a-week numbers in the design are examples. The live calculation should come from the last 90 days of matches.
4. **Duplicate boards:** Admin-v2 and Admin sign-in v2 on the canvas are old copies and were not updated. Delete them or keep them as history.
5. **Sample numbers:** every admin page uses one consistent example (84 GRs a week, 9 subscribers, 6 alerts waiting since the sender went down at 9:40 am). They are not live figures.

Design canvas: https://claude.ai/artifact/HQihDvvSoxFFLJ66YrUrkE
