import fs from 'node:fs/promises';
import path from 'node:path';
import { complete, aiEnabled } from '../ai.js';
import { env } from '../../config/env.js';
import { REPO_LEGACY, FILE_NOTES, SCRIPTS, fullNamesOf, firstNamesOf, isCouple, longDate } from './paths.js';

/**
 * Claude writes the data files; the existing builders turn them into the
 * firm's Word documents. The rules here are the same ones the /meeting-notes
 * skill follows (.claude/skills/meeting-notes/SKILL.md), so a case built in the
 * app reads like one Claude built in chat.
 */

const README = path.join(REPO_LEGACY, 'drop', 'initial-meeting-build', 'README.md');
// House-style exemplars: the SEP14 couple file is the current standard;
// the OCT09 file is the single-client shape.
const EXAMPLE_COUPLE = path.join(FILE_NOTES, 'brett-montgomery-sep14-cds.json');
const EXAMPLE_SINGLE = path.join(FILE_NOTES, 'sup-lwe-oct09-cds.json');

const LABELS_SINGLE = ['Name', 'Mobile', 'Sex', 'Referred from', 'About the client', 'What is important to you',
  'Reasons for seeking advice', 'Current Insurance', 'Financial circumstances', 'Family', 'Super',
  'Estate Planning', 'Health', 'Height', 'Hobbies', 'UNDERWRITING', 'Insurance needs', 'Goals',
  'About the client', 'Reasons for seeking advice', 'Existing cover', 'Estate Planning', 'Super',
  'Outcome of meeting'];
const LABELS_COUPLE = ['Name', 'Mobile', 'Sex', 'Spouse Details', 'Name', 'Mobile', 'Sex', ...LABELS_SINGLE.slice(3)];

const readOr = async (p, fallback = '') => {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return fallback;
  }
};

/** The JSON schema a builder documents in its own docstring. */
async function docstringOf(script) {
  const src = await readOr(path.join(SCRIPTS, script));
  const m = src.match(/"""([\s\S]*?)"""/);
  return m ? m[1].trim() : '';
}

const parse = (text, what) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Claude's ${what} was not valid JSON. Try again.`);
  }
};

function requireAi() {
  if (!aiEnabled()) throw new Error('ANTHROPIC_API_KEY is not set, so the writers cannot run.');
}

const dob = (d) => {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(`${String(d).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(x.getTime())) return '';
  const now = new Date();
  const age = now.getFullYear() - x.getFullYear() - (now < new Date(now.getFullYear(), x.getMonth(), x.getDate()) ? 1 : 0);
  return `${longDate(x)} (${age})`;
};

/** What the adviser typed in about one person, for the writers to use instead of TBC. */
function detailsOf(c, prefix) {
  const g = (k) => c[`${prefix}${k}`];
  const smoker = g('smoker') === true ? 'Yes' : g('smoker') === false ? 'No' : '';
  return [
    g('preferred_name') && `preferred name ${g('preferred_name')}`,
    dob(g('date_of_birth')) && `DOB ${dob(g('date_of_birth'))}`,
    g('phone') && `mobile ${g('phone')}`,
    g('email') && `email ${g('email')}`,
    g('occupation') && `occupation ${g('occupation')}`,
    smoker && `smoker ${smoker}`,
  ].filter(Boolean).join('; ');
}

function who(client) {
  const names = fullNamesOf(client);
  const d1 = detailsOf(client, '');
  const d2 = detailsOf(client, 'partner_');
  const base = isCouple(client)
    ? `a couple: ${names[0]} (client 1${d1 ? `: ${d1}` : ''}) and ${names[1]} (client 2${d2 ? `: ${d2}` : ''})`
    : `a single client: ${names[0]}${d1 ? ` (${d1})` : ''}`;
  return base + (client.address ? `. Address on file: ${client.address}` : '')
    + '. Details given here were entered by the adviser and are correct; use them rather than TBC.';
}

const extras = (wb, known) =>
  (wb.statusLine ? `\n\n${wb.statusLine}` : '')
  + (wb.adviser_notes ? `\n\nADVISER NOTES (take precedence over the transcript):\n${wb.adviser_notes}` : '')
  + (wb.addedText ? `\n\nFILES THE ADVISER ADDED TO THIS CLIENT (statements, schedules, notes; use them for facts, but the meeting wins where they differ):${wb.addedText}` : '')
  + (known ? `\n\nKNOWN FACTS FROM THE CLIENT'S SHAREPOINT FOLDER (older documents; use to fill DOBs, addresses and existing cover, but the meeting wins where they differ):\n${known}` : '');

/**
 * A short read-out of an existing client's SharePoint file, on Tristan's
 * command: who they are, what they hold, the last advice and what is open.
 * Plain Markdown for the screen.
 */
export async function summariseClientFile(wb, extract) {
  requireAi();
  const system = `You work for ${env.firm.name}, an Australian risk insurance advice practice. `
    + `Summarise an existing client's file for the adviser (${env.adviser.name}) before a meeting. `
    + 'Markdown, under 350 words, these headings: **Who**, **Cover held** (insurer, cover type, sum insured, premium, owner/super, as a list), '
    + '**Last advice** (date and what was recommended), **Key facts** (DOBs, occupations, address, health disclosures), **Open items**. '
    + 'Only what the documents say. Say which document and date a figure comes from when documents disagree. No advice.';
  return complete({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: `Client: ${wb.case_name}.\n\nDOCUMENTS FROM THEIR SHAREPOINT FILE:${extract}` },
    ],
    maxTokens: 6000, effort: 'low',
  });
}

const GENERAL =
  `You work for ${env.firm.name}, an Australian risk insurance advice practice (life, TPD, trauma, income protection). `
  + `The adviser is ${env.adviser.name}. Australian spelling and AUD throughout. `
  + 'Never invent a fact: anything that should be known but was not said is TBC. '
  + 'Reply with the JSON document only: no prose, no code fence.';

/** Stage 1: Initial Meeting Notes (Client Details Summary) data. */
export async function writeMeetingNotes({ wb, client, notesName, known }) {
  requireAi();
  const couple = isCouple(client);
  const [rules, example] = await Promise.all([
    readOr(README),
    readOr(couple ? EXAMPLE_COUPLE : EXAMPLE_SINGLE),
  ]);
  const labels = couple ? LABELS_COUPLE : LABELS_SINGLE;
  const system = `${GENERAL}\n\nYou write the firm's Initial Meeting Notes (the Client Details Summary) from an initial meeting transcript. `
    + 'Follow every house rule below exactly; where rules disagree, the SEP14 rules win. '
    + 'Circumstances only: no strategy, sums insured or pricing.\n\n'
    + `===== HOUSE RULES =====\n${rules}\n\n`
    + 'OUTPUT SHAPE: {"clientName": string, "sections": [{"label": string, "value": string}, ...]}. '
    + 'The labels fill a Word template in document order, so use exactly these labels, in this order, each once '
    + `(a repeated label is the template's second occurrence):\n${JSON.stringify(labels)}\n`
    + 'Values: "\\n" splits paragraphs. A field with nothing known is "TBC". '
    + `Example of a finished file in the current house style (a different client; copy its form, never its facts):\n${example}`;
  const user = `Client: ${who(client)}. clientName must be "${notesName}". Meeting date: ${longDate(wb.meeting_date)}.`
    + `${extras(wb, known)}\n\nTRANSCRIPT:\n${wb.transcript}`;
  const text = await complete({
    messages: [{ role: 'system', content: system, cache: true }, { role: 'user', content: user }],
    json: true, maxTokens: 24000, effort: 'medium',
  });
  const data = parse(text, 'meeting notes');
  data.clientName = notesName;
  if (!Array.isArray(data.sections)) throw new Error('Meeting notes came back without sections');
  return data;
}

const FACT_FIND_RULES = `Rules for the Personal Insurance Fact Find:
- Only facts said in the meeting (or in the notes given). Never invent. A fact that should be known but wasn't said is "TBC" (highlighted yellow). Leave a field out entirely when it simply doesn't apply.
- "reason" (What brings you here?) is the client's motivation only, in the SECOND PERSON ("Jane and John, you would like to review..."). No product, insurer, sum insured or action: no "top up", "replace", "switch", "cancel" or "implement new [insurer] cover".
- "family" boxes and "keep_or_change" are short plain sentences in the second person. "insurance_purpose" is what the client wants the cover to do, in everyday words, never a product or amount the adviser recommends.
- "seeking": "Yes" for each cover the client asked to be reviewed, "NotYet" for one they ruled out; omit covers not discussed.
- "needs": only amounts the client or adviser actually stated in the meeting. Do not build a needs analysis yourself. Totals are added for you; never give a total.
- Dates of birth "5 June 1982 (44)", age as at the meeting date. Home address "STREET\\nSUBURB STATE POSTCODE", uppercase.
- Money "$270,000", whole dollars. Income is annual gross per client. Expenses are monthly (the form asks monthly). Debt repayments are per month. Premiums are per year. If only another frequency was given and plain arithmetic converts it, convert; otherwise "TBC" and say so in general_notes.
- Health: "conditions" says "No conditions disclosed" when health was discussed and nothing came up; "TBC" when it was not discussed. Smoker is "Yes" or "No".
- Estate planning, super balances and goals have no box on this form: put what was said (e.g. "Will in place: Yes") in general_notes as short lines.
- More than 5 dependants/debts/assets/policies or 3 super funds: put the extras in general_notes.
- Never anything about a Tax File Number, and no bank, card, Medicare or licence numbers.
- For a single client give one name in "clients" and only one value in each per-client list.`;

/** Stage 2: Fact Find data. */
export async function writeFactFind({ wb, client, known }) {
  requireAi();
  const schema = await docstringOf('fill_fact_find_pdf.py');
  const system = `${GENERAL}\n\nYou fill the firm's Personal Insurance Fact Find (a fillable PDF) from an initial meeting. `
    + `The document builder reads this JSON:\n${schema}\n\n${FACT_FIND_RULES}`;
  const user = `Client: ${who(client)}. clients (preferred names): ${JSON.stringify(firstNamesOf(client))}. `
    + `full_names: ${JSON.stringify(fullNamesOf(client))}. date: "${longDate(wb.meeting_date)}". `
    + `adviser: ${JSON.stringify(env.adviser.name)}.`
    + (wb.cds_json ? `\n\nINITIAL MEETING NOTES ALREADY WRITTEN:\n${JSON.stringify(wb.cds_json)}` : '')
    + `${extras(wb, known)}\n\nTRANSCRIPT:\n${wb.transcript}`;
  const text = await complete({
    messages: [{ role: 'system', content: system, cache: true }, { role: 'user', content: user }],
    json: true, maxTokens: 32000, effort: 'medium',
  });
  return parse(text, 'fact find');
}

const SOA_NOTES_RULES = `The shape is the firm's own SOA Notes:
- brief: "Hey Howard," then what to quote (each cover, sum insured options, waiting and benefit periods, inside/outside super), as the adviser discussed in the meeting.
- to_obtain: existing policy schedules, super statements, quotes, Risk Researcher run, pre-assessments for any disclosed condition.
- outstanding: every TBC in the fact find, in plain words.
- circumstances: short shorthand list (incomes, property and debt, savings, super, estate).
- sections, in this order: Goals; Reasons for Seeking Advice; Insurance Review and Cover Discussion; Cover Funding; Health Disclosure; Advice and Recommendations. Write what the meeting actually established. Anything not yet decided is [ADVISER TO CONFIRM].
- Advice and Recommendations must start with one line on the needs analysis: "Insurance Needs Analysis: not done (client-directed amounts)", "Insurance Needs Analysis: done", or "Insurance Needs Analysis: [ADVISER TO CONFIRM]" when the meeting did not settle it. The SOA uses this line to choose its needs-analysis wording.`;

/** Stage 3: SOA Notes, the paraplanner brief. */
export async function writeSoaNotes({ wb, client }) {
  requireAi();
  const schema = await docstringOf('build_soa_notes.py');
  const system = `${GENERAL}\n\nYou write the draft SOA Notes: the adviser's brief to the paraplanner (Howard) and the notes the Statement of Advice is written from. `
    + `The document builder reads this JSON:\n${schema}\n\n${SOA_NOTES_RULES}`;
  const names = firstNamesOf(client).join(' and ');
  const user = `Client: ${who(client)}. title: "Statement of Advice Notes - ${names}".`
    + (wb.ff_json ? `\n\nFACT FIND:\n${JSON.stringify(wb.ff_json)}` : '')
    + (wb.cds_json ? `\n\nINITIAL MEETING NOTES:\n${JSON.stringify(wb.cds_json)}` : '')
    + `${extras(wb, '')}\n\nTRANSCRIPT:\n${wb.transcript || '(none)'}`;
  const text = await complete({
    messages: [{ role: 'system', content: system, cache: true }, { role: 'user', content: user }],
    json: true, maxTokens: 24000, effort: 'medium',
  });
  return parse(text, 'SOA Notes');
}

/** The adviser notes the risk SOA generator works from, built from the case. */
export function soaInstructions(wb, filed) {
  const parts = [];
  if (wb.soa_notes_json) parts.push(`SOA NOTES (the adviser's strategy and reasons):\n${JSON.stringify(wb.soa_notes_json)}`);
  if (wb.ff_json) parts.push(`FACT FIND:\n${JSON.stringify(wb.ff_json)}`);
  if (wb.adviser_notes) parts.push(`ADVISER NOTES:\n${wb.adviser_notes}`);
  if (filed) parts.push(`DOCUMENTS THE PARAPLANNER FILED (quotes, Risk Checklist, cover summary, research). Reconcile every premium against the quote; commission is disclosed per policy:\n${filed}`);
  return parts.join('\n\n');
}

const APP_SKILL = path.resolve(REPO_LEGACY, '..', '.claude', 'skills', 'application-details');

/**
 * The application details sheet data, from the SOA, quotes, fact find and file
 * notes. The skill's own rules and layout are the spec. Claude runs the
 * occupation, SOA-vs-quote and replaced-cover checks; the server adds the
 * birthday, quote-age and NOT FOUND checks itself, by date arithmetic.
 */
export async function writeApplicationDetails({ wb, client, sources, lodging }) {
  requireAi();
  const [skill, layout] = await Promise.all([
    readOr(path.join(APP_SKILL, 'SKILL.md')),
    readOr(path.join(APP_SKILL, 'references', 'sheet-layout.md')),
  ]);
  const people = fullNamesOf(client);
  const system = `${GENERAL}\n\nYou prepare the application details sheet. Follow this skill and layout exactly.\n\n`
    + `===== SKILL =====\n${skill}\n\n===== LAYOUT =====\n${layout}\n\n`
    + 'OUTPUT JSON:\n'
    + '{"stop": null or "why the sheet cannot be finished (e.g. SOA and quote differ: give the cover, both figures)",\n'
    + ' "insurer": "insurer and product",\n'
    + ` "people": ${JSON.stringify(people)},\n`
    + ' "dobs": {"<full name>": "YYYY-MM-DD"},\n'
    + ' "quotes": [{"number": "...", "date": "YYYY-MM-DD", "insurer": "...", "person": "<full name>", "occupation": "occupation on the quote"}],\n'
    + ' "checks": ["only the Occupation, SOA vs quote and Existing cover hit lines, in the skill\'s fixed wording"],\n'
    + ' "sections": [{"title": "Personal", "rows": [["Full name", "<value for person 1>", "<value for person 2>"], ...]}, ...]}\n'
    + 'Sections in the layout order, every row the layout lists, one value per person in the order of "people". '
    + 'A fact no document gives is exactly "NOT FOUND - ask client". Bank or card numbers: "see Fact Find / client to provide". '
    + 'Health rows quote file-note wording word for word with the note\'s date. Do not compute ages or quote ages; the server does.';
  const user = `Client: ${who(client)}. Expected lodging date: ${lodging}.`
    + (wb.ff_json ? `\n\nFACT FIND (program):\n${JSON.stringify(wb.ff_json)}` : '')
    + (wb.soa_notes_json ? `\n\nSOA NOTES:\n${JSON.stringify(wb.soa_notes_json)}` : '')
    + (wb.soa_markdown ? `\n\nDRAFT SOA (program; the SOA in the client folder wins if both exist):\n${wb.soa_markdown}` : '')
    + (sources ? `\n\nCLIENT FOLDER DOCUMENTS (SOA, quotes, applications, schedules, file notes):${sources}` : '')
    + extras(wb, '');
  const text = await complete({
    messages: [{ role: 'system', content: system, cache: true }, { role: 'user', content: user }],
    json: true, maxTokens: 32000, effort: 'medium',
  });
  return parse(text, 'application details');
}
