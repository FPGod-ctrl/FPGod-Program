---
name: fact-find
description: Stage 2 of the Legacy SOA pipeline. Fills Legacy Risk Advice's Personal Insurance Fact Find (a 20-page fillable PDF, v1.1) from a meeting transcript, plus the Initial Meeting Notes if they exist. Records the client's circumstances, health, work, existing cover and what they want to protect, without pre-empting the advice. Use when Tristan asks to "do the fact find", "fill the fact find", "fact find from this transcript", "redo the fact find" or "update the fact find". It runs as the second step, after meeting-notes and before soa-notes, when Tristan pastes a transcript or asks to "prep the SOA".
metadata:
  version: 2.0.0
  owner: Legacy Risk Advice
---

# Personal Insurance Fact Find

## Purpose

Capture the client's circumstances on the firm's **Personal Insurance Fact Find** (fillable PDF, 12 sections): why they want advice, who relies on them, finances, work and duties, health, existing cover, which covers they want reviewed, what they would need, and what they would pay. The fact find is **the client's record of what they asked for**. The SOA must answer it, so it must never pre-empt the recommendation.

This form replaced the 2026 XPLAN/Opex Word fact find on 11 Nov 2026. Tristan also has a general wealth "Client Fact Find" (v1.0); it is **not** used. Fact finds already signed on the old form stay as they are.

Firm identity, adviser details, the client data rule, SharePoint read-only, the email rule, folder layout and naming: see `../_shared/firm-settings.md` and `../_shared/firm-rules.md`.

## When to use

- After an initial or review meeting, once the transcript is available.
- As Stage 2 of the Stage 1-3 run (after `meeting-notes`, before `soa-notes`). The run, the case folder layout and the combined runner are described in `../meeting-notes/SKILL.md`.

## When not to use

- Do not use it to write the SOA, and never start the SOA without Tristan's command.
- Do not overwrite a fact find the paraplanner or client has already completed in the client file. That copy is the record (default, Q-FF-13).

## Inputs

| Input | Required? | What to take from it |
|---|---|---|
| Meeting transcript | **Required** | Every fact on the form. |
| Client names and preferred names | **Required** | Single or couple. Preferred names = `clients`; full names for the cover, declaration and authority pages. |
| Meeting date | **Required** | Cover date, and the age in each DOB (age as at the meeting date, default Q-FF-8). The file date stamp is the build date (default, Q-FF-9). |
| Initial Meeting Notes (this case) | Optional | Stay consistent. Transcript wins; report differences. |
| Adviser notes from Tristan | Optional | Take precedence over the transcript. |
| Existing client file | Only when Tristan names the folder or asks | DOBs, address, existing cover, super. Copy out first (`../case-folder-intake/SKILL.md`); read only (default, Q-FF-12). |
| Master `Personal Insurance Fact Find - master.pdf` | Needed for tooling | The form. Filled as a copy; never edited. |

## Steps

1. **Confirm** single or couple, the preferred names, the full names and the meeting date.
2. **Gather known facts** from the client file only if Tristan named the folder or asked.
3. **Read the whole transcript** and list every stated fact under the form's sections (`references/form-sections.md`).
4. **Write "What brings you here?" first** (`reason`): second person, motivation only, no product.
5. **Fill the sections in form order.** `TBC` for each fact that should be known but was not said. Leave a field out when it does not apply.
6. **Section 07 "seeking"**: `Yes` for each cover the client asked to have reviewed, `NotYet` for any they ruled out. This is the form's record of the scope of advice.
7. **Needs (Section 07) and budget (Section 08)**: only figures actually stated in the meeting. Never build a needs analysis to fill the boxes.
8. **Things the form has no box for** (Will / Power of Attorney, super balances, goals, extra rows): short lines in General notes (Section 09).
9. **Build** with the tooling below. Read the JSON report: every `TBC`, every total left blank, every warning.
10. **Run the checks** below, including looking at the rendered pages.
11. **Hand over**: the file path, every `TBC` in plain words, totals left blank, contradictions between the transcript, the notes and the client file, and any fact the SOA must also carry (for example "Will in place: Yes"). End with the version line (firm-rules §10.2). In a Stage 1-3 run, continue to `soa-notes` and hand over once at the end.

## Hard rules

- **Never invent a fact.** If it should be known but was not said, write `TBC` (the filler highlights it yellow). `[ADVISER TO CONFIRM]` only for an adviser decision.
- **"What brings you here?" = the client's motivation only**, second person ("Jane and John, you would like to review..."). No product, no insurer, no "top up", "replace", "switch", "cancel".
- **"What would you want your insurance to do?"** is the client's own aim in everyday words, never the adviser's recommended cover or amount.
- **Section 07 needs boxes**: stated figures only. A blank box is better than a made-up one.
- **Never fill**: declaration ticks, signatures, signing dates (the client does these), the logo buttons. The filler refuses them.
- **Never anything about a Tax File Number**, and no bank, card, Medicare or licence numbers (firm rule). The filler refuses text that mentions a TFN.
- **Dates of birth:** `5 June 1982 (44)`, age as at the meeting date (default, Q-FF-8).
- **Home address:** `STREET\nSUBURB STATE POSTCODE`, capitals. The field is one line, so it prints as `STREET, SUBURB STATE POSTCODE`.
- **Money:** `$270,000`, whole dollars. It prints as `270,000` under the form's ($) headings. Income annual gross per client; living expenses **monthly** (the form asks monthly); debt repayments monthly; premiums annual. Never give a total: the filler adds them.
- **Never copy facts from another client's fact find.**
- **Never write into SharePoint**, and never overwrite the client-file copy (default, Q-FF-13). The filler refuses an output path inside the SharePoint library.
- **Document only.** Nothing is written to the app's client tables (default, Q-FF-16).
- Australian spelling. AUD.

## Decision rules

| IF | THEN |
|---|---|
| A fact should be known but was not said | `TBC`. |
| A field does not apply (no postal address, no dependants) | Leave it out; the box stays blank. |
| Single client | One name in `clients`; one value per per-client list. Client 2 columns stay blank and the Client 2 authority page (page 20) is removed. |
| Health discussed, nothing disclosed | `conditions`: `No conditions disclosed`. |
| Health not discussed | `conditions`: `TBC`. |
| A condition was disclosed | `conditions` states it (condition, when, treatment, whether controlled); `medications` lists prescriptions. |
| An amount was given in another frequency | Convert where it is plain arithmetic from stated facts; otherwise `TBC` and note it in General notes. |
| A money cell is `TBC` | Its total is left blank. Tell Tristan which totals are missing (the report lists them). |
| More rows than the form has (5 dependants, 5 debts, 5 assets, 5 policies, 3 super funds) | Extras go in General notes. |
| Will, Power of Attorney, super balances, goals were discussed | Short lines in General notes, e.g. `Will in place: Yes (2019)`. |
| The SOA already exists | `reason` = the SOA "Why you are seeking advice" wording, word for word (default, Q-FF-3). |
| Review client with a previous fact find | Build from the transcript on the current form; use the old one only as known facts. Say what changed in General notes. |
| Transcript and Initial Meeting Notes differ | Transcript wins. Report it. |
| Transcript and older client file differ | Meeting wins. Report it. |

## Output

**One fillable PDF** (the filled form stays editable, so Tristan or the client can correct it).

File name: `<yyyy.MM.dd> - <Short> - Fact Find.pdf`, `<Short>` per firm-settings §9 (e.g. `Citizen J&J`). Date stamp = build date (default, Q-FF-9).

Where it goes: the case folder `2. Compliance docs (SOA, ROA, EO & Fact Find)/` (layout in `../meeting-notes/SKILL.md`). Never into SharePoint.

### Tooling

`python -E -P -X utf8 server/scripts/fill_fact_find_pdf.py <data.json> <out.pdf>` (the `-E -P` flags matter on this machine; plain `-I` hides pymupdf). The JSON shape is the script's docstring and `references/json-schema.md`. It fills the named fields, works out the totals the form's Acrobat scripts would, highlights `TBC`, ticks the Section 07 Yes / Not yet choices, sets the ranking drop-downs, pre-fills the declaration names and the authority pages' name, DOB and address, and prints a JSON report. In a Stage 1-3 run, `server/scripts/prep-soa-case.ps1` calls it. The Workbench's Fact Find step calls it too.

The old Word builder `generate_fact_find.py` and `Fact Find - master.docx` are kept only for rebuilding an old-form fact find on request.

## Fixed wording

- `TBC` (highlighted yellow).
- `No conditions disclosed` (health discussed, nothing found).
- Cover page adviser: `Tristan Biro` (default, Q-FF-1).

## Checks before handing over

- [ ] "What brings you here?" is second person and names no product, insurer, amount or action.
- [ ] Section 07 Yes / Not yet matches what the client asked to have reviewed.
- [ ] Needs and budget figures were all stated in the meeting.
- [ ] DOBs read `5 June 1982 (44)`. Address in capitals.
- [ ] Income annual, expenses monthly. Totals present, or the missing ones named.
- [ ] Every `TBC` is a fact that should be known.
- [ ] No declaration ticks, signatures, signing dates, TFN or account numbers.
- [ ] Single client: Client 2 blank, 19 pages.
- [ ] Render and look at every filled page (e.g. pymupdf `get_pixmap`): text fits its box, nothing cut off. Long text in a small box: shorten it or move the detail to General notes.
- [ ] Read the whole output for any other client's details.

## Known issues in the form itself (not fixed by the skill)

- The footers, and the Authority to disclose wording on pages 19-20, name **"Wealth Adviser"** (the vendor's placeholder) as the party the provider releases information to. Until the firm's own version of the form replaces it, tell Tristan in every handover.
- The logo spots are empty placeholders.
- The form has no Agreed scope of advice, goals table, estate planning or adviser expertise boxes.

## Decisions taken on defaults

- Q-FF-1, Q-FF-3, Q-FF-8, Q-FF-9, Q-FF-12, Q-FF-13, Q-FF-16 carry over from version 1.0.0. The others (goal rows, Not applicable boxes, Advice limitations, XPLAN row labels) applied only to the old form.
- `reason` stays in the second person to match the SOA, although the form's prompt says "in your own words". Open: Tristan to confirm.
- The SOA build's "fact find scope mirrors SOA scope" rule now maps to `reason` only; the form has no Agreed scope box. Open: Tristan to confirm.
