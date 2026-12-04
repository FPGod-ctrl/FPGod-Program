import fs from 'node:fs/promises';
import { createReadStream, constants as FS } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../../config/env.js';
import { absolutePathOf, walkFiles, listDir, rootAvailable } from '../library/fsGuard.js';
import { sharepointFiles, caseFiles } from './sources.js';
import { execFile } from 'node:child_process';
import {
  DOWNLOADS, REPO_LEGACY, assertWritable, packNameOf, surnamesOf, fullNamesOf, firstNamesOf, adviceYearOf,
} from './paths.js';
import { exportPdfs } from './run.js';

/**
 * SOA pack builder — the build-pack skill's rules, as a screen.
 *
 * CRITICAL: the SOA, Fact Find, application summaries and FSG are firm
 * documents. They are copied byte-for-byte and proven with a SHA-256 match
 * against the source. Nothing here opens, converts or edits them. The one
 * exception (Tristan, 22 Oct 2026): a firm document that exists only in Word
 * also gets a PDF exported next to the copy, opened read-only, and the .docx
 * hash is re-checked afterwards.
 *
 * Order: SOA, FSG, Fact Find, application summaries, cancellation letters /
 * change of servicing rights, PDS, FINAL Insurance Summaries, Risk Checklist.
 * No quotes. Numbered 01, 02 ... and re-stamped so Explorer's date sort matches.
 *
 * A rebuild replaces only the files an earlier build wrote (listed with their
 * full SHA-256 at the end of the READ ME) and only while they are unchanged.
 * Anything else in the folder (letters, a CvC, a file edited by hand) is left
 * alone and listed in the review list.
 */

export const SLOTS = [
  { key: 'soa', label: 'Statement of Advice', order: 1 },
  { key: 'fsg', label: 'FSG', order: 2 },
  { key: 'fact_find', label: 'Fact Find', order: 3 },
  { key: 'application', label: 'Application Summary', order: 4 },
  { key: 'letter', label: 'Cancellation letter (firm letter, dated + "cancel")', order: 5 },
  { key: 'alteration', label: 'Alteration letter (firm letter)', order: 5.1 },
  { key: 'quote_illustration', label: 'Signed quote illustration (after its alteration letter)', order: 5.2 },
  { key: 'cosr', label: 'Change of Servicing Rights', order: 5.3 },
  { key: 'form', label: 'Insurer form (only if required)', order: 6 },
  { key: 'pds', label: 'PDS', order: 7 },
  { key: 'final_summary', label: 'FINAL Insurance Summary', order: 8 },
  { key: 'risk_checklist', label: 'Risk Checklist', order: 9 },
];
const SLOT = Object.fromEntries(SLOTS.map((s) => [s.key, s]));

const INSURERS = ['TAL', 'MetLife', 'Zurich', 'AIA', 'NEOS', 'OnePath', 'MLC', 'ClearView', 'Encompass',
  'Resolution Life', 'BT', 'MLC Life', 'Integrity'];

const README = '0 - READ ME.md';
// Packs built before 27 Oct 2026 wrote a plain-text READ ME; its manifest still counts.
const OLD_README = '0 - READ ME.txt';
const MANIFEST_HEADER = 'WORKBENCH FILES';
const IGNORED = (n) => /^~\$/.test(n) || /^(desktop\.ini|thumbs\.db|\.ds_store)$/i.test(n);

function slotOf(name) {
  const s = name.toLowerCase();
  // A reduction needs the insurer's signed quote illustration. Other quotes never go in.
  if (/signed quote|quote illustration/.test(s)) return 'quote_illustration';
  if (/\bquote|quotation/.test(s)) return null;
  if (/soa notes|record of advice|\broa\b/.test(s)) return null;
  if (/risk checklist/.test(s)) return 'risk_checklist';
  if (/checklist/.test(s)) return null;
  if (/statement of advice|\bsoa\b/.test(s)) return 'soa';
  if (/\bfsg\b|financial services guide/.test(s)) return 'fsg';
  if (/fact ?find/.test(s)) return 'fact_find';
  if (/application ?summary|pre-?fill|applicationsummary/.test(s)) return 'application';
  if (/servicing rights/.test(s)) return 'cosr';
  if (/alteration/.test(s)) return 'alteration';
  if (/cancel/.test(s)) return 'letter';
  if (/\bpds\b|product disclosure/.test(s)) return 'pds';
  // Only the single-block FINAL summary is a pack item; the firm's multi-option
  // Insurance Cover Summary sheets are not.
  if (/\bfinal\b.*summary|\bcvc\b/.test(s)) return 'final_summary';
  return null;
}

/**
 * The FINAL Insurance Summary is the one-block CvC made for the cover being
 * proceeded with. The firm's own "Insurance Cover Summary" sheets usually hold
 * several options, so they are listed under the slot but never pre-ticked.
 */
const isFinalSummaryName = (name) => /\bfinal\b.*summary|\bcvc\b/i.test(name);

const insurerOf = (name) => INSURERS.find((i) => new RegExp(`\\b${i}\\b`, 'i').test(name)) || 'Insurer';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word, case-insensitive: "Jo" does not match "John". */
const hasWord = (hay, word) => Boolean(word)
  && new RegExp(`(^|[^\\p{L}])${escapeRe(word)}([^\\p{L}]|$)`, 'iu').test(hay);

/**
 * Whose document is this? A couple's documents are matched on first names, so
 * a same-surname partner is not named after the first person. Surnames decide
 * only when the couple's surnames differ and no first name settles it.
 * @returns {{who:string|null, sure:boolean}}
 */
export function personOf(name, client) {
  const fulls = fullNamesOf(client);
  if (fulls.length < 2) return { who: fulls[0], sure: true };
  const firsts = firstNamesOf(client);
  const lasts = fulls.map((f, i) => f.slice(firsts[i].length).trim());
  const n = name.replace(/\.[^.]+$/, '');
  const pick = (words) => words.map((w, i) => (hasWord(n, w) ? i : -1)).filter((i) => i >= 0);
  if (firsts[0].toLowerCase() !== firsts[1].toLowerCase()) {
    const byFirst = pick(firsts);
    if (byFirst.length === 1) return { who: fulls[byFirst[0]], sure: true };
    if (byFirst.length === 2) return { who: null, sure: false };
  }
  if (lasts[0].toLowerCase() !== lasts[1].toLowerCase()) {
    const byLast = pick(lasts);
    if (byLast.length === 1) return { who: fulls[byLast[0]], sure: true };
  }
  return { who: null, sure: false };
}

/** Strip `ext` from the end of `s` only if it is really there ("v9.1" is not an extension). */
const stripExt = (s, ext) => (ext && s.toLowerCase().endsWith(ext.toLowerCase()) ? s.slice(0, -ext.length) : s);
const base = (n) => n.replace(/\.[^.]+$/, '');
const cleanName = (s) => String(s).replace(/[<>:"/\\|?*]/g, '').trim();

const isCombinedFsg = (n) => /\bfsg combined\b|\bcombined fsg\b/i.test(n);
const isFsgPart1 = (n) => !isCombinedFsg(n) && /\bpart\s*(1|one)\b/i.test(n);
const isFsgPart2 = (n) => !isCombinedFsg(n) && /\bpart\s*(2|two)\b/i.test(n);

function fsgPackName(name) {
  if (isFsgPart1(name)) return 'FSG Part 1';
  if (isFsgPart2(name)) return 'FSG Part Two';
  return 'FSG';
}

/** The pack file name, without its number. */
function packName(slot, file, client) {
  const ext = path.extname(file.name).toLowerCase();
  const who = packNameOf(client);
  const person = () => personOf(file.name, client).who;
  switch (slot) {
    case 'soa': return `Statement of Advice - ${who}${ext}`;
    case 'fsg': return `${fsgPackName(file.name)}${ext}`;
    case 'fact_find': return `Fact Find - ${who}${ext}`;
    // Not sure whose it is: keep the firm's own name and let Tristan rename it.
    case 'application': return person() ? `${insurerOf(file.name)} Application Summary - Pre-Fill - ${person()}${ext}` : file.name;
    case 'final_summary': return person() ? `FINAL Insurance Summary - ${person()}${ext}` : file.name;
    case 'letter': return person() ? `${insurerOf(file.name)} Cancellation Letter - ${person()}${ext}` : file.name;
    case 'alteration': return person() ? `${insurerOf(file.name)} Alteration Letter - ${person()}${ext}` : file.name;
    case 'quote_illustration': return person() ? `${insurerOf(file.name)} Signed Quote Illustration - ${person()}${ext}` : file.name;
    case 'cosr': return file.name; // generated with its pack name already
    case 'risk_checklist': return `Risk Checklist - ${who}${ext}`;
    default: return file.name;
  }
}

const PACKABLE = new Set(['.pdf', '.docx', '.doc', '.xlsx']);

// ---------------------------------------------------------------------------
// FSG: the pack adviser's own, from legacy/advisers/<slug>/. Chosen by file
// name only; the PDFs are never opened here.
// ---------------------------------------------------------------------------

export const ADVISERS_DIR = 'advisers';
export const adviserSlugOf = (name) =>
  String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Every SOA from 23 Oct 2026 goes out under the configured adviser (Tristan). */
export const packAdviser = () => env.adviser.name;
const adviserRel = () => path.join(ADVISERS_DIR, adviserSlugOf(packAdviser()));

/** Is this repo path inside the pack adviser's own folder (and nobody else's)? */
export function isAdviserFile(relPath) {
  const slug = adviserSlugOf(packAdviser());
  if (!slug) return false;
  const norm = (s) => path.normalize(String(s || '')).toLowerCase();
  const p = norm(relPath);
  return !p.split(path.sep).includes('..') && p.startsWith(norm(adviserRel()) + path.sep);
}

/** Surnames of the other advisers with a folder in legacy/advisers/. */
async function otherAdviserSurnames() {
  const own = adviserSlugOf(packAdviser());
  const dirs = await listDir('repo', ADVISERS_DIR).catch(() => []);
  return dirs.filter((d) => d.isDir && d.name.toLowerCase() !== own)
    .map((d) => d.name.split('-').pop())
    .filter((s) => s && s.length > 2);
}

const yearIn = (n) => Math.max(0, ...[...String(n).matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1])));
const newestFirst = (a, b) => yearIn(b.name) - yearIn(a.name) || new Date(b.modified) - new Date(a.modified);

async function adviserFsgs() {
  if (!adviserSlugOf(packAdviser())) return [];
  const rel = adviserRel();
  const files = await walkFiles('repo', rel, { maxDepth: 0, maxFiles: 200 }).catch(() => []);
  return files
    .filter((f) => /\bfsg\b|financial services guide/i.test(f.name) && /\.pdf$/i.test(f.name))
    .map((f) => ({
      source: 'repo', name: f.name, relPath: f.relPath, within: path.join('legacy', f.relPath),
      ext: '.pdf', size: f.size, modified: f.modified, adviserFile: true,
    }));
}

/** Default: the combined FSG; else Part 1 + Part Two; else the newest one. */
function chooseAdviserFsg(list) {
  const combined = list.filter((f) => isCombinedFsg(f.name)).sort(newestFirst);
  if (combined.length) return [combined[0]];
  const p1 = list.filter((f) => isFsgPart1(f.name)).sort(newestFirst)[0];
  const p2 = list.filter((f) => isFsgPart2(f.name)).sort(newestFirst)[0];
  if (p1 || p2) return [p1, p2].filter(Boolean);
  return list.length ? [[...list].sort(newestFirst)[0]] : [];
}

/** Newest FSGs in the firm's Compliance folder: a fallback only. */
async function fsgCandidates() {
  if (!(await rootAvailable('sharepoint'))) return [];
  const files = await walkFiles('sharepoint', 'Compliance', { maxDepth: 4, maxFiles: 800 }).catch(() => []);
  return files
    .filter((f) => /\bfsg\b|financial services guide/i.test(f.name) && /\.pdf$/i.test(f.name))
    .sort((a, b) => new Date(b.modified) - new Date(a.modified))
    .slice(0, 6)
    .map((f) => ({ source: 'sharepoint', name: f.name, relPath: f.relPath, within: f.relPath, ext: '.pdf', size: f.size, modified: f.modified }));
}

export const isDownloadsPdsName = (n) => /\bpds\b|product disclosure/i.test(n) && /\.pdf$/i.test(n);

/** PDS copies Tristan keeps in Downloads (the template library's are often superseded). */
async function downloadsPds() {
  try {
    const names = await fs.readdir(DOWNLOADS);
    const out = [];
    for (const n of names) {
      if (!isDownloadsPdsName(n)) continue;
      const st = await fs.stat(path.join(DOWNLOADS, n));
      if (st.isFile()) out.push({ source: 'downloads', name: n, relPath: n, within: `Downloads\\${n}`, ext: '.pdf', size: st.size, modified: st.mtime });
    }
    return out.sort((a, b) => new Date(b.modified) - new Date(a.modified));
  } catch {
    return [];
  }
}

/** FINAL Insurance Summaries the cvc-summary skill wrote to Downloads\<Surname(s)> - CvC\. */
async function downloadsCvc(client) {
  const dir = `${surnamesOf(client)} - CvC`;
  try {
    const names = await fs.readdir(path.join(DOWNLOADS, dir));
    const out = [];
    for (const n of names) {
      if (!/final insurance summary/i.test(n) || !/\.pdf$/i.test(n)) continue;
      const st = await fs.stat(path.join(DOWNLOADS, dir, n));
      out.push({ source: 'downloads', name: n, relPath: path.join(dir, n), within: `Downloads\\${dir}\\${n}`, ext: '.pdf', size: st.size, modified: st.mtime, cvc: true });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Suggest a pack from what is in the client's folder: the current year's
 * advice folder first, newest version of each single document, every
 * application summary and FINAL summary. Everything is editable on screen.
 */
export async function packCandidates(wb, client) {
  const year = adviceYearOf(wb);
  const sp = await sharepointFiles(wb.sharepoint_folder);
  const repo = await caseFiles(wb);
  const own = await adviserFsgs();
  const others = await otherAdviserSurnames();
  const inYear = (f) => !f.year || f.year >= year - 1;
  const pool = [...sp.files.filter(inYear), ...repo, ...own, ...(await fsgCandidates()), ...(await downloadsPds()), ...(await downloadsCvc(client))]
    .filter((f) => PACKABLE.has(f.ext));

  const items = pool.map((f) => {
    const slot = slotOf(f.name);
    const item = { ...f, slot, packName: slot ? packName(slot, f, client) : f.name, include: false, note: null };
    if (['application', 'final_summary'].includes(slot) && !personOf(f.name, client).sure) {
      item.note = `Could not tell whose this is (${fullNamesOf(client).join(' / ')}). Kept the original name; rename it.`;
    } else if (slot === 'final_summary' && !isFinalSummaryName(f.name)) {
      item.note = 'Firm summary sheet, which can hold several options. Not ticked: use it only if it is the FINAL one.';
    } else if (slot === 'fsg' && others.some((s) => hasWord(f.name, s))) {
      item.note = 'Names another adviser. It cannot go in this pack.';
    } else if (slot === 'fsg' && !f.adviserFile) {
      item.note = `Fallback: not from legacy\\${adviserRel()}.`;
    }
    return item;
  });

  // Pre-tick: one of each single document (newest .docx and/or .pdf of the
  // same base name) from the client's SharePoint folder.
  for (const slot of ['soa', 'fact_find', 'risk_checklist']) {
    const hits = items.filter((i) => i.slot === slot && i.source === 'sharepoint' && i.year >= year)
      .sort((a, b) => new Date(b.modified) - new Date(a.modified));
    if (!hits.length) continue;
    const pick = base(hits[0].name);
    hits.filter((h) => base(h.name) === pick).forEach((h) => { h.include = true; });
  }

  // FSG: the adviser's own, from legacy/advisers/<slug>/. Another adviser's FSG
  // must never go out. SharePoint FSGs are a fallback, ticked only when they
  // name this adviser and no other.
  const ownPicks = chooseAdviserFsg(items.filter((i) => i.slot === 'fsg' && i.adviserFile));
  if (ownPicks.length) {
    ownPicks.forEach((i) => { i.include = true; });
  } else {
    const surname = String(packAdviser() || '').split(/\s+/).pop();
    const fallback = items
      .filter((i) => i.slot === 'fsg' && !i.adviserFile && surname && hasWord(i.name, surname)
        && !others.some((s) => hasWord(i.name, s)))
      .sort((a, b) => (/v?9\.1/.test(b.name) ? 1 : 0) - (/v?9\.1/.test(a.name) ? 1 : 0)
        || new Date(b.modified) - new Date(a.modified));
    if (fallback[0]) fallback[0].include = true;
  }

  // Applications, letters and FINAL summaries: PDFs in this year's Compliance
  // docs folder, newest per pack name (older drafts sit in Research).
  const seen = new Set();
  items
    .filter((i) => ['application', 'letter', 'final_summary'].includes(i.slot) && i.source === 'sharepoint'
      && i.year >= year && i.ext === '.pdf' && /2\. compliance docs/i.test(i.relPath))
    .sort((a, b) => new Date(b.modified) - new Date(a.modified))
    .forEach((i) => {
      if (i.slot === 'application' && /^insurer /i.test(i.packName)) return; // unknown insurer: let Tristan decide
      if (['application', 'final_summary'].includes(i.slot) && !personOf(i.name, client).sure) return; // whose?
      if (i.slot === 'final_summary' && !isFinalSummaryName(i.name)) return; // multi-option sheet
      // Same document, re-dated: "2026.10.15 FINAL Insurance Summary - Citizen, Jane".
      const k = base(i.name).replace(/^[\d.\s-]+/, '').toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      i.include = true;
    });
  for (const i of items) {
    if (i.slot === 'final_summary' && i.cvc && personOf(i.name, client).sure) i.include = true;
    if (i.slot === 'cosr' && i.source === 'repo') i.include = true;
    if (i.slot === 'letter' && i.ext === '.docx') i.note = i.note || 'Firm letter: the pack copy is dated today and made to say "cancel".';
    if (i.slot === 'alteration') i.note = i.note || 'Firm alteration letter: copied as is. Put the signed quote illustration straight after it.';
  }
  items.sort((a, b) => (SLOT[a.slot]?.order ?? 99) - (SLOT[b.slot]?.order ?? 99) || new Date(b.modified) - new Date(a.modified));

  return {
    slots: SLOTS,
    packFolder: `${surnamesOf(client)} - SOA Pack`,
    downloads: DOWNLOADS,
    adviser: { name: packAdviser(), folder: path.join('legacy', adviserRel()), fsgs: own.length },
    sharepoint: { available: sp.available, linked: sp.linked, missing: sp.missing || false },
    items,
  };
}

function sourcePath(item) {
  if (item.source === 'sharepoint' || item.source === 'repo') return absolutePathOf(item.source, item.relPath);
  if (item.source === 'downloads') {
    const p = path.resolve(DOWNLOADS, item.relPath);
    const rel = path.relative(DOWNLOADS, p);
    const parts = rel.split(path.sep);
    // A file in Downloads, or in a "<Surname(s)> - CvC" folder directly under it.
    const ok = !rel.startsWith('..') && !path.isAbsolute(rel)
      && (parts.length === 1 || (parts.length === 2 && / - CvC$/i.test(parts[0])));
    if (!ok) throw new Error('Bad Downloads path');
    return p;
  }
  throw new Error(`Unknown source ${item.source}`);
}

const sha256 = (p) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex').toUpperCase())).on('error', reject);
  });

// Plain copies of the firm's own documents (FINAL summaries are generated, letters are edited).
const FIRM_DOCS = new Set(['soa', 'fsg', 'fact_find', 'application', 'risk_checklist', 'alteration', 'quote_illustration', 'form']);

/** dd/mm/yyyy, the date written on letters. */
const ddmmyyyy = (d = new Date()) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

function runPython(args) {
  return new Promise((resolve, reject) => {
    execFile('python', args, { windowsHide: true, timeout: 60000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => (err ? reject(new Error(String(stderr || stdout || err.message).trim())) : resolve(String(stdout))));
  });
}

const exists = (p) => fs.stat(p).then((s) => s.isFile(), () => false);

/** Files the last build wrote, from the manifest at the end of its READ ME. */
async function previousBuild(outDir) {
  let text;
  try {
    text = await fs.readFile(path.join(outDir, README), 'utf8');
  } catch {
    try {
      text = await fs.readFile(path.join(outDir, OLD_README), 'utf8');
    } catch {
      return [];
    }
  }
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.replace(/^#+\s*/, '').startsWith(MANIFEST_HEADER));
  if (at < 0) return [];
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (!/[0-9A-F]{64}/.test(l)) {
      if (out.length) break;
      continue;
    }
    const m = /^\s*-?\s*`?([0-9A-F]{64})`?\s{2}(.+?)\s*$/.exec(l);
    if (!m) break;
    // Plain names in this folder only.
    if (path.basename(m[2]) === m[2] && !/^0 - READ ME/i.test(m[2]) && !m[2].startsWith('.')) out.push({ sha256: m[1], name: m[2] });
  }
  return out;
}

/**
 * Build the pack into Downloads\<Name> - SOA Pack\.
 * @param {{items:{source,relPath,name,slot,packName}[], makePdfs:boolean}} opts
 */
export async function buildPack(wb, client, { items, makePdfs = true, onStep } = {}) {
  if (!Array.isArray(items) || !items.length) throw new Error('Pick at least one document for the pack');
  const others = await otherAdviserSurnames();
  for (const it of items) {
    if (it.slot === 'fsg') {
      const hit = others.find((s) => hasWord(it.name, s));
      if (hit) throw new Error(`${it.name} looks like another adviser's FSG (${hit}). It cannot go out in this pack.`);
    }
  }

  let folder = `${surnamesOf(client)} - SOA Pack`;
  let outDir = assertWritable(path.join(DOWNLOADS, folder));
  const review = [];
  try {
    await fs.mkdir(outDir, { recursive: true });
    // A locked folder (open in DocuSign, Explorer preview) fails here, not later.
    const probe = path.join(outDir, `.wb-${Date.now()}`);
    await fs.writeFile(probe, '');
    await fs.unlink(probe);
  } catch {
    const d = new Date();
    folder = `${folder} (rebuilt ${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()})`;
    outDir = assertWritable(path.join(DOWNLOADS, folder));
    await fs.mkdir(outDir, { recursive: true });
    review.push(`The pack folder was locked, so this build went to "${folder}".`);
  }

  // Clear out only what the last build wrote, and only while it is unchanged.
  // Letters, a CvC or anything else added or edited by hand stays put.
  for (const prev of await previousBuild(outDir)) {
    const p = path.join(outDir, prev.name);
    if (!(await exists(p))) continue;
    if ((await sha256(p)) === prev.sha256) await fs.unlink(assertWritable(p));
    else review.push(`${prev.name} was changed after the last build, so it was kept as it is.`);
  }

  // Number in pack order; the .docx and .pdf of one document share a number
  // wherever they sit in the list.
  const groupOf = (it) => `${it.slot}|${base(it.name).toLowerCase()}`;
  const indexed = items.map((it, idx) => ({ it, idx }))
    .sort((a, b) => (SLOT[a.it.slot]?.order ?? 50) - (SLOT[b.it.slot]?.order ?? 50) || a.idx - b.idx);
  const groupNum = new Map();
  for (const { it } of indexed) if (!groupNum.has(groupOf(it))) groupNum.set(groupOf(it), groupNum.size + 1);
  indexed.sort((a, b) => groupNum.get(groupOf(a.it)) - groupNum.get(groupOf(b.it)) || a.idx - b.idx);

  const copied = [];
  const groupBase = new Map();
  const usedBase = new Set();
  const usedFile = new Set();
  for (const { it } of indexed) {
    const g = groupOf(it);
    const ext = path.extname(it.name).toLowerCase();
    if (!groupBase.has(g)) {
      const want = cleanName(stripExt(it.packName || it.name, ext)) || cleanName(base(it.name));
      let b = want;
      // Two documents given the same pack name must not overwrite each other.
      for (let k = 2; usedBase.has(b.toLowerCase()); k++) b = `${want} (${k})`;
      usedBase.add(b.toLowerCase());
      groupBase.set(g, b);
    }
    let label = `${groupBase.get(g)}${ext}`;
    for (let k = 2; usedFile.has(label.toLowerCase()); k++) label = `${groupBase.get(g)} (${k})${ext}`;
    usedFile.add(label.toLowerCase());

    const num = String(groupNum.get(g)).padStart(2, '0');
    const name = `${num} - ${label}`;
    const src = sourcePath(it);
    const dst = assertWritable(path.join(outDir, name));
    const a = await sha256(src);
    if (await exists(dst)) {
      // Not ours (ours were cleared above). Same bytes: take it as the copy.
      // Different: someone put or edited it there. Leave it.
      if ((await sha256(dst)) !== a) {
        review.push(`Not written: ${name} is already in the pack folder and differs from ${it.within || it.relPath}. Your file was kept; delete it and rebuild for a fresh copy.`);
        continue;
      }
    } else {
      onStep?.(`Copying ${name}`);
      await fs.copyFile(src, dst, FS.COPYFILE_EXCL);
    }
    const b = await sha256(dst);
    if (a !== b) throw new Error(`Hash mismatch copying ${name}`);
    const st = await fs.stat(src);
    const entry = { name, group: g, slot: it.slot, source: it.within || it.relPath, sha256: b, srcModified: st.mtime };
    // Firm cancellation letter: date it and make it say "cancel", on the pack copy only.
    if (it.slot === 'letter' && ext === '.docx') {
      onStep?.(`Dating ${name} and making it say "cancel"`);
      try {
        await runPython([path.join(REPO_LEGACY, 'packs', 'fix_cancellation_letter.py'), dst, ddmmyyyy(), it.plural ? 'policies' : 'policy']);
        entry.edited = { original: a, change: `Dated ${ddmmyyyy()}; "amend your records" line replaced with "please cancel"` };
        entry.sha256 = await sha256(dst);
      } catch (err) {
        review.push(`${name}: the date and "cancel" fix did not apply (${err.message.split('\n').pop()}). Open the letter and check it; the SharePoint file was not touched.`);
      }
    } else if (it.slot === 'letter') {
      review.push(`${name} is not a Word file, so it could not be dated or made to say "cancel". Use the firm's .docx letter.`);
    }
    if (it.slot === 'cosr') entry.generated = 'Filled from the house Change of Servicing Rights template';
    copied.push(entry);

    // Review lines that hang off a single item.
    if (it.slot === 'fsg' && !(it.source === 'repo' && isAdviserFile(it.relPath))) {
      review.push(`${name} came from ${it.within || it.relPath}, not from legacy\\${adviserRel()} (fallback). Check it is ${packAdviser()}'s current FSG.`);
    }
    if (['application', 'final_summary'].includes(it.slot) && !personOf(it.name, client).sure
      && (it.packName || it.name) === it.name) {
      review.push(`${name}: could not tell whether it is for ${fullNamesOf(client).join(' or ')}, so it kept its original name. Rename it.`);
    }
    if (it.slot === 'final_summary' && !isFinalSummaryName(it.name)) {
      review.push(`${name} is the firm's Insurance Cover Summary, which can hold several options. Check it is the FINAL one.`);
    }
  }

  // Stale-PDF check: a PDF older than the .docx it was exported from.
  for (const c of copied.filter((x) => /\.pdf$/i.test(x.name))) {
    const docx = copied.find((x) => x.group === c.group && /\.docx$/i.test(x.name));
    if (docx && new Date(c.srcModified) < new Date(docx.srcModified)) {
      review.push(`${c.name} is older than its .docx in the client folder; it was copied as is. Check it matches.`);
    }
  }

  // PDF next to every Word-only firm document.
  const pdfs = [];
  if (makePdfs) {
    const wordOnly = [];
    for (const c of copied.filter((x) => /\.docx$/i.test(x.name) && !copied.some((y) => y.group === x.group && /\.pdf$/i.test(y.name)))) {
      const pdf = c.name.replace(/\.docx$/i, '.pdf');
      if (await exists(path.join(outDir, pdf))) {
        review.push(`No PDF exported for ${c.name}: ${pdf} is already in the pack folder and was kept.`);
      } else {
        wordOnly.push(c);
      }
    }
    if (wordOnly.length) {
      onStep?.('Exporting PDFs of Word-only documents');
      const { pdfs: made, warnings } = await exportPdfs(wordOnly.map((c) => path.join(outDir, c.name)));
      review.push(...warnings);
      for (const c of wordOnly) {
        if ((await sha256(path.join(outDir, c.name))) !== c.sha256) throw new Error(`${c.name} changed during PDF export`);
      }
      for (const p of made) {
        const n = path.basename(p);
        pdfs.push({ name: n, sha256: await sha256(path.join(outDir, n)) });
      }
    }
  }

  const slotsUsed = new Set(copied.map((c) => c.slot));
  if (!slotsUsed.has('soa')) review.push('No Statement of Advice in the pack.');
  if (!slotsUsed.has('fsg')) review.push(`No FSG in the pack. Use ${packAdviser()}'s from legacy\\${adviserRel()} (2026 FSG is v9.1).`);
  if (!slotsUsed.has('fact_find')) review.push('No Fact Find in the pack.');
  if (!slotsUsed.has('application')) review.push('No insurer application summaries in the pack.');

  // Everything else in the folder: kept, but Tristan should know it is there.
  const written = new Set([README, ...copied.map((c) => c.name), ...pdfs.map((p) => p.name)].map((n) => n.toLowerCase()));
  const extras = [];
  for (const e of await fs.readdir(outDir, { withFileTypes: true })) {
    if (e.isFile() && !IGNORED(e.name) && !/^0 - READ ME/i.test(e.name) && !written.has(e.name.toLowerCase())) extras.push(e.name);
  }
  extras.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  for (const x of extras) {
    review.push(`Extra file in the pack folder, not written by this build: ${x}. It was left as it is; check it belongs in the pack and that its number fits.`);
  }

  if (!slotsUsed.has('final_summary')) review.push('No FINAL Insurance Summary in the pack. Ask Claude to "do the CvC" for this client if it is needed.');
  if (slotsUsed.has('alteration') && !slotsUsed.has('quote_illustration')) review.push('An alteration letter is in the pack without the signed quote illustration that goes straight after it.');
  if (copied.some((c) => c.slot === 'cosr')) review.push('Change of Servicing Rights: the house template names Josh Davidson and an "xxxxxx" adviser code. Check both before sending.');
  if (slotsUsed.has('pds')) review.push("Check each PDS date against the insurer's website.");
  review.push(`${packAdviser()} countersigns. If the SOA, Fact Find or Risk Checklist still names Joshua Davidson, swap it on the pack copy with legacy/packs/swap_adviser.py (build-pack exception 3).`);
  review.push('FINAL Insurance Summaries and the Risk Checklist stay OUT of the DocuSign envelope; send the summaries to the clients directly.');

  const people = fullNamesOf(client);
  const numOf = (n) => n.slice(0, 2);
  const outside = new Set(['final_summary', 'risk_checklist']);
  const twin = (c) => /\.docx$/i.test(c.name) && [...copied, ...pdfs].some((x) => x.name === c.name.replace(/\.docx$/i, '.pdf'));
  const contents = [
    ...copied.map((c) => ({ n: numOf(c.name), name: c.name, env: outside.has(c.slot) ? '**No**' : twin(c) ? 'No (PDF goes in)' : 'Yes' })),
    ...pdfs.map((p) => ({ n: numOf(p.name), name: `${p.name} (PDF of the Word copy, exported read-only)`, env: /Risk Checklist/i.test(p.name) ? '**No**' : 'Yes' })),
    ...extras.map((x) => ({ n: numOf(x), name: `${x} (already in the folder; not written by this build)`, env: '?' })),
  ].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const firm = copied.filter((c) => FIRM_DOCS.has(c.slot));
  const edited = copied.filter((c) => c.edited);
  const generated = copied.filter((c) => c.generated || c.slot === 'final_summary');
  const readme = [
    `# ${folder.replace(/ - SOA Pack.*$/, '')} - SOA Pack`,
    '',
    `Built ${new Date().toLocaleString('en-AU')} for ${env.firm.name}. Adviser: ${packAdviser()}.`,
    '',
    '## Contents',
    '',
    '| # | File | In DocuSign envelope |',
    '|---|---|---|',
    ...contents.map((c) => `| ${c.n} | ${c.name.replace(/^\d+ - /, '')} | ${c.env} |`),
    '',
    '## DocuSign signing routing',
    '',
    `- **Order 1, in parallel:** ${people.join(', ')}.`,
    `- **Order 2:** ${packAdviser()} countersigns.`,
    '',
    'Envelope: every numbered document up to and including the PDS, PDF only where a .docx twin exists. '
      + 'FSG, Fact Find and PDS carry no fields. Clients sign the SOA Authority to Proceed, their own application(s) and their own letters. '
      + 'Leave out the FINAL Insurance Summaries and the Risk Checklist.',
    '',
    '## Firm documents: plain copies, SHA-256 matched to source',
    '',
    '| File | SHA-256 | Source |',
    '|---|---|---|',
    ...firm.map((c) => `| ${c.name} | ${c.sha256} | ${c.source} |`),
    '',
    ...(edited.length ? [
      '## Edited items (not byte-for-byte)',
      '',
      '| File | Change | Original hash | Pack copy hash |',
      '|---|---|---|---|',
      ...edited.map((c) => `| ${c.name} | ${c.edited.change} | ${c.edited.original} | ${c.sha256} |`),
      '',
    ] : []),
    ...(generated.length ? [
      '## Generated items',
      '',
      ...generated.map((c) => `- ${c.name}: ${c.generated || 'FINAL Insurance Summary from the cvc-summary step'}.`),
      '',
    ] : []),
    '## Review list',
    '',
    ...review.map((r) => `- ${r}`),
    '',
    `## ${MANIFEST_HEADER}`,
    '',
    'Full SHA-256 of what this build wrote. A rebuild replaces only these, and only while unchanged.',
    '',
    ...[...copied, ...pdfs].map((c) => `- ${c.sha256}  ${c.name}`),
    '',
  ].join('\r\n');
  await fs.writeFile(assertWritable(path.join(outDir, README)), readme, 'utf8');
  // The house READ ME also comes as .docx/.pdf (readme_to_docx.py makes both).
  onStep?.('Writing the READ ME');
  try {
    await runPython([path.join(REPO_LEGACY, 'packs', 'readme_to_docx.py'), path.join(outDir, README)]);
  } catch (err) {
    review.push(`READ ME .docx/.pdf not made (${err.message.split('\n').pop()}); the .md is there.`);
  }

  // Stamp modified times so Explorer's date sort (newest first) gives READ ME,
  // 01, 02 ... Kept files are re-dated too (contents untouched) so they sit in
  // their place by name.
  const all = (await fs.readdir(outDir, { withFileTypes: true }))
    .filter((e) => e.isFile() && !IGNORED(e.name)).map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const now = Date.now();
  for (const [i, f] of all.entries()) {
    const t = new Date(now - i * 10000);
    try {
      await fs.utimes(path.join(outDir, f), t, t);
    } catch {
      review.push(`Could not re-date ${f} (open in another program?).`);
    }
  }

  return { outDir, files: all, copied, pdfs: pdfs.map((p) => p.name), extras, review };
}
