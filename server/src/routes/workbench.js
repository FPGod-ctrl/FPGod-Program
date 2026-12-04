import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import HTMLtoDOCX from 'html-to-docx';
import { query, withTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { absolutePathOf, readFileBuffer } from '../services/library/fsGuard.js';
import { displayName, folderMatches } from '../services/crm/names.js';
import { peopleOf } from '../services/library/match.js';
import { gatherClientContext } from '../services/planGenerator.js';
import { generateRiskSoa } from '../services/riskSoaGenerator.js';
import { renderPlanHtml } from '../services/planRender.js';
import {
  caseNameOf, shortNameOf, notesNameOf, slugOf, stampOf, ensureCaseDirs, assertWritable, DOWNLOADS, safeName,
  fullNamesOf, surnamesOf,
} from '../services/workbench/paths.js';
import {
  sharepointFiles, caseFiles, belongsToCase, sharepointText, addedFiles, addedText, addedDirOf,
} from '../services/workbench/sources.js';
import {
  writeMeetingNotes, writeFactFind, writeSoaNotes, soaInstructions, summariseClientFile, writeApplicationDetails,
} from '../services/workbench/writers.js';
import {
  writeDataFile, buildMeetingNotes, buildFactFind, buildSoaNotes, exportPdfs, reveal, fillCosr, buildApplicationDetails,
} from '../services/workbench/run.js';
import { packCandidates, buildPack, isAdviserFile, isDownloadsPdsName, SLOTS } from '../services/workbench/pack.js';
import { lookupClient, clientStatusLine, lookupFolders } from '../services/workbench/lookup.js';

// Reading client information out of SharePoint into the meeting notes and fact
// find. Off for now (Tristan, 26 Oct 2026): the program only checks whether a
// client file EXISTS. Set WORKBENCH_READ_SHAREPOINT=true to switch it on.
const READ_SHAREPOINT = process.env.WORKBENCH_READ_SHAREPOINT === 'true';

/**
 * Workbench: the client list and the SOA pipeline per client.
 *
 *   1. Initial Meeting Notes   transcript -> Claude -> generate-client-details-summary.mjs
 *   2. Fact Find               transcript -> Claude -> fill_fact_find_pdf.py (Personal Insurance Fact Find PDF)
 *   3. SOA Notes               the paraplanner brief -> build_soa_notes.py
 *   4. Draft SOA               SOA Notes + filed documents -> riskSoaGenerator
 *   5. SOA Pack                plain copies, hash-checked, into Downloads
 *
 * SharePoint is read only. Everything written goes to legacy/soa/<case>/ or
 * Downloads, and every write path passes assertWritable().
 */

const router = Router();

export const WB_STAGES = [
  { key: 'meeting', label: 'Initial meeting' },
  { key: 'fact_find', label: 'Fact find' },
  { key: 'soa_notes', label: 'SOA Notes' },
  { key: 'paraplanner', label: 'With paraplanner' },
  { key: 'soa', label: 'SOA drafting' },
  { key: 'pack', label: 'SOA pack' },
  { key: 'sent', label: 'Sent to client' },
  { key: 'done', label: 'Complete' },
];
const STAGE_KEYS = WB_STAGES.map((s) => s.key);
const stageIndex = (k) => STAGE_KEYS.indexOf(k);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);

const CASE_SQL = `
  SELECT w.*, c.first_name, c.last_name, c.partner_first_name, c.partner_last_name,
         c.email, c.phone, c.adviser, c.sharepoint_folder, c.referral_source, c.notes AS client_notes,
         c.preferred_name, c.occupation, c.smoker, c.address,
         c.partner_preferred_name, c.partner_email, c.partner_phone, c.partner_occupation, c.partner_smoker,
         -- Calendar days as text: a DATE through JSON would shift a day across timezones.
         to_char(c.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
         to_char(c.partner_date_of_birth, 'YYYY-MM-DD') AS partner_date_of_birth
    FROM workbench_cases w JOIN clients c ON c.id = w.client_id`;

async function loadCase(id) {
  if (!UUID_RE.test(String(id))) throw badRequest('Invalid case id');
  const { rows: [wb] } = await query(`${CASE_SQL} WHERE w.id = $1`, [id]);
  if (!wb) throw notFound('Case not found');
  return wb;
}

const ymd = (d) => (d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  : d || null);

const shape = (wb) => ({
  ...wb,
  meeting_date: ymd(wb.meeting_date),
  sharepoint_extract: undefined, // large; the summary is what the screens show
  display_name: displayName(wb),
  has: {
    transcript: Boolean(wb.transcript && wb.transcript.trim()),
    meeting_notes: Boolean(wb.cds_json),
    fact_find: Boolean(wb.ff_json),
    soa_notes: Boolean(wb.soa_notes_json),
    soa: Boolean(wb.soa_markdown),
    pack: Boolean(wb.pack_dir),
    sharepoint_read: Boolean(wb.sharepoint_read_at),
  },
});

/** Move a case forward to `stage`, never backwards. */
async function advance(wb, stage) {
  if (stageIndex(stage) > stageIndex(wb.stage)) {
    await query('UPDATE workbench_cases SET stage = $2 WHERE id = $1', [wb.id, stage]);
  }
}

/** NDJSON streaming, as /plans/generate-risk-soa does: generators run for minutes. */
function streamer(res) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (evt) => res.write(`${JSON.stringify(evt)}\n`);
  return {
    step: (label, extra = {}) => send({ type: 'progress', label, ...extra }),
    done: (payload) => { send({ type: 'done', ...payload }); res.end(); },
    fail: (err) => { send({ type: 'error', message: err.message || String(err) }); res.end(); },
  };
}

const streamed = (fn) => async (req, res) => {
  const s = streamer(res);
  try {
    await fn(req, s);
  } catch (err) {
    console.error('[workbench]', err);
    s.fail(err);
  }
};

const relRepo = (abs) => path.relative(env.library.repoRoot, abs);

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

router.get('/meta', (req, res) => res.json({
  stages: WB_STAGES,
  defaultAdviser: env.adviser.name,
  downloads: DOWNLOADS,
  firm: env.firm.name,
  readSharePoint: READ_SHAREPOINT,
}));

/**
 * GET /api/workbench/lookup?first_name=&last_name=&partner_first_name=&partner_last_name=
 * Is this an existing client (in the program and/or with a SharePoint folder)?
 * Folder names only; nothing in SharePoint is opened.
 */
router.get(
  '/lookup',
  asyncHandler(async (req, res) => {
    const { first_name: f, last_name: l, partner_first_name: pf, partner_last_name: pl } = req.query;
    res.json(await lookupClient({ first_name: f, last_name: l, partner_first_name: pf, partner_last_name: pl }));
  })
);

router.get(
  '/cases',
  asyncHandler(async (req, res) => {
    const archived = req.query.archived === 'true';
    const { rows } = await query(`${CASE_SQL} WHERE w.archived = $1 ORDER BY w.updated_at DESC`, [archived]);
    res.json(rows.map((r) => {
      const s = shape(r);
      delete s.transcript; delete s.sharepoint_extract; delete s.cds_json; delete s.ff_json; delete s.soa_notes_json; delete s.soa_markdown;
      return s;
    }));
  })
);

// Both people's details. The partner's live in the partner_* columns of the
// same clients row, as everywhere else in the program.
const PERSON_FIELDS = [
  'first_name', 'last_name', 'preferred_name', 'email', 'phone', 'occupation',
  'partner_first_name', 'partner_last_name', 'partner_preferred_name', 'partner_email', 'partner_phone', 'partner_occupation',
  'address', 'adviser', 'referral_source', 'sharepoint_folder',
];
const DATE_FIELDS = ['date_of_birth', 'partner_date_of_birth'];
const BOOL_FIELDS = ['smoker', 'partner_smoker'];

function personFields(body) {
  const out = {};
  for (const k of PERSON_FIELDS) {
    if (body[k] !== undefined) out[k] = text(body[k], k === 'sharepoint_folder' || k === 'address' ? 300 : 200);
  }
  for (const k of DATE_FIELDS) {
    if (body[k] === undefined) continue;
    if (body[k] && !DATE_RE.test(String(body[k]))) throw badRequest(`${k} must be YYYY-MM-DD`);
    out[k] = body[k] || null;
  }
  // Smoker: true / false, or unknown (null).
  for (const k of BOOL_FIELDS) {
    if (body[k] === undefined) continue;
    out[k] = body[k] === true || body[k] === 'yes' ? true : body[k] === false || body[k] === 'no' ? false : null;
  }
  if (out.sharepoint_folder && /[\\/]|^\.\.?$/.test(out.sharepoint_folder)) {
    throw badRequest('sharepoint_folder must be a single folder name');
  }
  return out;
}

/** POST /api/workbench/cases — a new client and their case. */
router.post(
  '/cases',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const person = personFields(body);
    if (!person.first_name || !person.last_name) throw badRequest('First and last name are required');
    if (body.meeting_date && !DATE_RE.test(body.meeting_date)) throw badRequest('meeting_date must be YYYY-MM-DD');
    if (!person.adviser) person.adviser = env.adviser.name;

    const created = await withTransaction(async (db) => {
      const keys = Object.keys(person);
      const { rows: [client] } = await db.query(
        `INSERT INTO clients (${keys.join(', ')}, status, crm_stage, crm_stage_changed_at)
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, 'prospect', 'initial_meeting', now()) RETURNING *`,
        keys.map((k) => person[k])
      );
      const { rows: [wb] } = await db.query(
        `INSERT INTO workbench_cases (client_id, case_name, short_name, meeting_date, transcript, adviser_notes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [client.id, caseNameOf(client), shortNameOf(client), body.meeting_date || null,
          text(body.transcript, 400000), text(body.adviser_notes, 20000)]
      );
      return wb.id;
    });
    const wbNew = await loadCase(created);
    const look = await lookupClient(wbNew, { excludeClientId: wbNew.client_id }).catch(() => null);
    const kind = wbNew.sharepoint_folder || look?.existing ? 'existing' : 'new';
    await query('UPDATE workbench_cases SET client_kind = $2 WHERE id = $1', [created, kind]);
    res.status(201).json(shape(await loadCase(created)));
  })
);

router.get(
  '/cases/:id',
  asyncHandler(async (req, res) => res.json(shape(await loadCase(req.params.id))))
);

router.patch(
  '/cases/:id',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const body = req.body || {};
    const person = personFields(body);
    const sets = {};
    if (body.stage !== undefined) {
      if (!STAGE_KEYS.includes(body.stage)) throw badRequest(`stage must be one of ${STAGE_KEYS.join(', ')}`);
      sets.stage = body.stage;
    }
    if (body.meeting_date !== undefined) {
      if (body.meeting_date && !DATE_RE.test(body.meeting_date)) throw badRequest('meeting_date must be YYYY-MM-DD');
      sets.meeting_date = body.meeting_date || null;
    }
    if (body.transcript !== undefined) sets.transcript = text(body.transcript, 400000);
    if (body.adviser_notes !== undefined) sets.adviser_notes = text(body.adviser_notes, 20000);
    if (body.archived !== undefined) sets.archived = Boolean(body.archived);

    await withTransaction(async (db) => {
      if (Object.keys(person).length) {
        const keys = Object.keys(person);
        const { rows: [c] } = await db.query(
          `UPDATE clients SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
          [wb.client_id, ...keys.map((k) => person[k])]
        );
        // Names drive the folder and file names, so keep them in step, unless
        // documents already exist under the old name.
        if (!wb.cds_json && !wb.ff_json && !wb.soa_notes_json) {
          sets.case_name = caseNameOf(c);
          sets.short_name = shortNameOf(c);
        }
      }
      const keys = Object.keys(sets);
      if (keys.length) {
        await db.query(
          `UPDATE workbench_cases SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
          [wb.id, ...keys.map((k) => sets[k])]
        );
      } else {
        await db.query('UPDATE workbench_cases SET updated_at = now() WHERE id = $1', [wb.id]);
      }
    });
    res.json(shape(await loadCase(wb.id)));
  })
);

/** GET /cases/:id/lookup — existing-client check for this case, recorded on it. */
router.get(
  '/cases/:id/lookup',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const look = await lookupClient(wb, { excludeClientId: wb.client_id });
    const kind = wb.sharepoint_folder || look.existing ? 'existing' : 'new';
    if (kind !== wb.client_kind) await query('UPDATE workbench_cases SET client_kind = $2 WHERE id = $1', [wb.id, kind]);
    res.json({ ...look, linkedFolder: wb.sharepoint_folder || null, clientKind: kind });
  })
);

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

router.get(
  '/cases/:id/files',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const [sp, repo] = await Promise.all([sharepointFiles(wb.sharepoint_folder), caseFiles(wb)]);
    res.json({
      sharepoint: { ...sp, folder: wb.sharepoint_folder, path: wb.sharepoint_folder ? absolutePathOf('sharepoint', path.join(env.library.clientsDir, wb.sharepoint_folder)) : null },
      case: { path: path.join(env.library.repoRoot, 'soa', wb.case_name), files: repo },
    });
  })
);

function caseFileAbs(wb, source, relPath) {
  if (!['sharepoint', 'repo'].includes(source)) throw badRequest('source must be sharepoint or repo');
  if (!belongsToCase(wb, source, relPath)) throw badRequest("That file is not in this client's folders");
  return absolutePathOf(source, relPath);
}

/** GET /cases/:id/file?source=&path= — open a file in the browser (read only). */
router.get(
  '/cases/:id/file',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const abs = caseFileAbs(wb, req.query.source, req.query.path);
    const inline = /\.(pdf|txt|png|jpe?g)$/i.test(abs);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`);
    res.sendFile(abs);
  })
);

/** Show a file or folder in Explorer. */
router.post(
  '/cases/:id/reveal',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const { source, path: rel, target } = req.body || {};
    if (target === 'sharepoint-folder') {
      if (!wb.sharepoint_folder) throw badRequest('No SharePoint folder linked');
      reveal(absolutePathOf('sharepoint', path.join(env.library.clientsDir, wb.sharepoint_folder)), { isDir: true });
    } else if (target === 'case-folder') {
      const d = await ensureCaseDirs(wb);
      reveal(d.caseRoot, { isDir: true });
    } else if (target === 'app-details') {
      if (!wb.app_details_path) throw badRequest('No application details sheet yet');
      reveal(assertWritable(wb.app_details_path));
    } else if (target === 'pack-folder') {
      if (!wb.pack_dir) throw badRequest('No pack built yet');
      reveal(wb.pack_dir, { isDir: true });
    } else {
      reveal(caseFileAbs(wb, source, rel));
    }
    res.json({ ok: true });
  })
);

/** Copy one of the case's own documents to Downloads. */
router.post(
  '/cases/:id/copy-to-downloads',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const src = caseFileAbs(wb, 'repo', req.body?.path);
    const dst = assertWritable(path.join(DOWNLOADS, path.basename(src)));
    await fs.copyFile(src, dst);
    res.json({ ok: true, path: dst });
  })
);

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** Build a .docx from saved JSON, export its PDF, and report both. */
async function buildDoc(kind, wb, client, data, s) {
  const d = await ensureCaseDirs(wb);
  const slug = slugOf(client, wb.meeting_date);
  const stamp = stampOf(wb.meeting_date);
  const json = await writeDataFile(slug, kind, data);
  let out;
  if (kind === 'ff') {
    // The Personal Insurance Fact Find is a fillable PDF: no Word export.
    s.step('Filling the fact find PDF');
    out = path.join(d.compliance, `${stamp} - ${wb.short_name} - Fact Find.pdf`);
    const report = await buildFactFind(json, out);
    return { files: [relRepo(out)], warnings: report.warnings || [], report, copiedToDownloads: false };
  }
  s.step('Building the Word document');
  if (kind === 'cds') {
    out = path.join(d.compliance, `${notesNameOf(client, wb.meeting_date)} - Initial Meeting Notes.docx`);
    await buildMeetingNotes(json, out);
  } else {
    out = path.join(d.compliance, `${stamp} - ${wb.short_name} - SOA Notes.docx`);
    await buildSoaNotes(json, out);
  }
  s.step('Exporting the PDF with Word');
  const { pdfs, warnings } = await exportPdfs([out]);
  const files = [out, ...pdfs];
  // Tristan wants the initial meeting notes in Downloads as well.
  if (kind === 'cds') {
    for (const f of files) await fs.copyFile(f, assertWritable(path.join(DOWNLOADS, path.basename(f))));
  }
  return { files: files.map(relRepo), warnings, copiedToDownloads: kind === 'cds' };
}

const COLUMN = { cds: 'cds_json', ff: 'ff_json', 'soa-notes': 'soa_notes_json' };
const NEXT_STAGE = { cds: 'fact_find', ff: 'soa_notes', 'soa-notes': 'paraplanner' };

async function clientOf(wb) {
  const { rows: [c] } = await query('SELECT * FROM clients WHERE id = $1', [wb.client_id]);
  return c;
}

async function knownFacts(wb, s) {
  // Read on Tristan's command ("read <name>"): use what was read then.
  if (wb.sharepoint_extract) {
    const when = wb.sharepoint_read_at ? ` on ${new Date(wb.sharepoint_read_at).toLocaleDateString('en-AU')}` : '';
    s.step(`Using the SharePoint file you read${when}`);
    return wb.sharepoint_extract;
  }
  if (!wb.sharepoint_folder) return '';
  if (!READ_SHAREPOINT) {
    s.step('Existing SharePoint file noted; not reading it (switched off for now)');
    return '';
  }
  s.step('Reading the SharePoint folder for known facts');
  const { text: t } = await sharepointText(wb.sharepoint_folder, {
    categories: ['fact-find', 'schedule', 'cover-summary', 'meeting-notes'],
    maxFiles: 5, maxChars: 60000,
    onFile: (f) => s.step(`Reading ${f.name}`),
  });
  return t;
}

/** POST /cases/:id/generate/:kind — kind = cds | ff | soa-notes. Streams NDJSON. */
router.post(
  '/cases/:id/generate/:kind',
  streamed(async (req, s) => {
    const kind = req.params.kind;
    if (!COLUMN[kind]) throw new Error('Unknown document');
    let wb = await loadCase(req.params.id);
    if (req.body?.transcript !== undefined || req.body?.meeting_date !== undefined) {
      await query(
        'UPDATE workbench_cases SET transcript = COALESCE($2, transcript), meeting_date = COALESCE($3, meeting_date) WHERE id = $1',
        [wb.id, text(req.body.transcript, 400000), req.body.meeting_date || null]
      );
      wb = await loadCase(wb.id);
    }
    if (kind !== 'soa-notes' && !wb.transcript) throw new Error('Paste the meeting transcript first');
    const client = await clientOf(wb);
    s.step('Checking whether this is an existing client');
    const look = await lookupClient(wb, { excludeClientId: wb.client_id }).catch(() => null);
    wb.statusLine = clientStatusLine(wb, look);
    const added = await addedText(wb);
    if (added.used.length) s.step(`Reading ${added.used.length} added file${added.used.length > 1 ? 's' : ''}`);
    wb.addedText = added.text;

    let data;
    if (kind === 'cds') {
      const known = await knownFacts(wb, s);
      s.step('Claude is writing the Initial Meeting Notes');
      data = await writeMeetingNotes({ wb, client, notesName: notesNameOf(client, wb.meeting_date), known });
    } else if (kind === 'ff') {
      const known = await knownFacts(wb, s);
      s.step('Claude is filling the Fact Find');
      data = await writeFactFind({ wb, client, known });
    } else {
      if (!wb.transcript && !wb.ff_json) throw new Error('Add the transcript or build the fact find first');
      s.step('Claude is writing the SOA Notes brief for Howard');
      data = await writeSoaNotes({ wb, client });
    }
    await query(`UPDATE workbench_cases SET ${COLUMN[kind]} = $2 WHERE id = $1`, [wb.id, JSON.stringify(data)]);
    const built = await buildDoc(kind, wb, client, data, s);
    await advance(wb, NEXT_STAGE[kind]);
    s.done({ data, ...built });
  })
);

/** POST /cases/:id/data/:kind — save hand-edited JSON and rebuild the document. */
router.post(
  '/cases/:id/data/:kind',
  streamed(async (req, s) => {
    const kind = req.params.kind;
    if (!COLUMN[kind]) throw new Error('Unknown document');
    const wb = await loadCase(req.params.id);
    const data = req.body?.data;
    if (!data || typeof data !== 'object') throw new Error('data must be a JSON object');
    await query(`UPDATE workbench_cases SET ${COLUMN[kind]} = $2 WHERE id = $1`, [wb.id, JSON.stringify(data)]);
    const built = await buildDoc(kind, wb, await clientOf(wb), data, s);
    s.done({ data, ...built });
  })
);

/** POST /cases/:id/soa — draft the SOA from the SOA Notes and the filed documents. */
router.post(
  '/cases/:id/soa',
  streamed(async (req, s) => {
    const wb = await loadCase(req.params.id);
    if (!wb.soa_notes_json && !wb.ff_json) throw new Error('Build the fact find and SOA Notes first');
    let filed = '';
    let used = [];
    if (wb.sharepoint_folder) {
      s.step('Reading what the paraplanner filed in SharePoint');
      ({ text: filed, used } = await sharepointText(wb.sharepoint_folder, {
        categories: ['soa-notes', 'risk-checklist', 'research', 'premium', 'cover-summary', 'schedule', 'application'],
        maxFiles: 14, maxChars: 180000,
        onFile: (f) => s.step(`Reading ${f.name}`),
      }));
    }
    const added = await addedText(wb);
    if (added.text) filed += `\n\nFILES THE ADVISER ADDED:${added.text}`;
    const ctx = await gatherClientContext(wb.client_id);
    s.step('Claude is writing the SOA, section by section', { done: 0, total: 0 });
    const extra = text(req.body?.instructions, 20000);
    const gen = await generateRiskSoa(ctx, [soaInstructions(wb, filed), extra].filter(Boolean).join('\n\n'), {
      onProgress: (p) => s.step(`Written: ${p.title}`, { done: p.done, total: p.total }),
    });
    await query('UPDATE workbench_cases SET soa_markdown = $2 WHERE id = $1', [wb.id, gen.text]);

    s.step('Building the Word document');
    const client = await clientOf(wb);
    const d = await ensureCaseDirs(wb);
    const out = assertWritable(path.join(d.compliance, `${stampOf()} - ${wb.short_name} - Statement of Advice (DRAFT).docx`));
    // One title block: renderPlanHtml prints the title and the en-AU date, so it
    // gets the body without the generator's own "# Statement of Advice" header.
    const html = renderPlanHtml({
      plan: { title: `Statement of Advice — ${displayName(client)}`, content: gen.body ?? gen.text },
      client, accent: '#1f6f9f', firmName: env.firm.name, tagline: 'Insurance & Risk Advice', date: gen.date,
    });
    const docx = await HTMLtoDOCX(html, null, { orientation: 'portrait', margins: { top: 720, right: 720, bottom: 720, left: 720 } });
    await fs.writeFile(out, Buffer.isBuffer(docx) ? docx : Buffer.from(await docx.arrayBuffer()));
    s.step('Exporting the PDF with Word');
    const { pdfs, warnings: pdfWarnings } = await exportPdfs([out]);
    const failedSections = gen.failedSections || [];
    const warnings = [
      ...(failedSections.length
        ? [`${failedSections.length} SOA section(s) could not be generated and hold an [ADVISER TO CONFIRM] stub: ${failedSections.join(', ')}. Redraft or write them by hand.`]
        : []),
      ...(gen.ai ? [] : ['Offline stub mode: no Anthropic key is configured, so the SOA holds placeholders only.']),
      ...(pdfWarnings || []),
    ];
    await advance(wb, 'soa');
    s.done({
      markdown: gen.text, ai: gen.ai, failedSections, sourcesRead: used,
      files: [out, ...pdfs].map(relRepo), warnings,
    });
  })
);

router.get(
  '/cases/:id/pack',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    res.json(await packCandidates(wb, await clientOf(wb)));
  })
);

router.post(
  '/cases/:id/pack',
  streamed(async (req, s) => {
    const wb = await loadCase(req.params.id);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    // Re-check every source against the case: the list came over HTTP.
    for (const it of items) {
      if (it.source === 'sharepoint' && !belongsToCase(wb, 'sharepoint', it.relPath)
        // The firm's Compliance folder (fallback FSGs), normalised so "Compliance\..\" cannot reach another client.
        && !/^compliance[\\/]/i.test(path.normalize(String(it.relPath)))) {
        throw new Error(`${it.name} is not in this client's SharePoint folder`);
      }
      // Repo: this case's folder, or the pack adviser's own folder (their FSG). Never another adviser's.
      if (it.source === 'repo' && !belongsToCase(wb, 'repo', it.relPath) && !isAdviserFile(it.relPath)) {
        throw new Error(`${it.name} is not in this case or the adviser's folder`);
      }
      // Downloads: only the PDS PDFs the candidate list offers, straight in Downloads.
      if (it.source === 'downloads'
        && (path.basename(String(it.relPath)) !== String(it.relPath) || !isDownloadsPdsName(String(it.relPath)))) {
        throw new Error(`${it.name} is not a PDS in Downloads`);
      }
      if (!['sharepoint', 'repo', 'downloads'].includes(it.source)) throw new Error('Unknown source');
      if (it.slot != null && !SLOTS.some((x) => x.key === it.slot)) throw new Error(`Unknown slot for ${it.name}`);
    }
    const result = await buildPack(wb, await clientOf(wb), {
      items, makePdfs: req.body?.makePdfs !== false, onStep: (l) => s.step(l),
    });
    await query('UPDATE workbench_cases SET pack_dir = $2 WHERE id = $1', [wb.id, result.outDir]);
    await advance(wb, 'pack');
    s.done(result);
  })
);

// ---------------------------------------------------------------------------
// Files dragged into a client: saved to the case folder, read by the writers.
// ---------------------------------------------------------------------------

const ADDED_TYPES = /\.(pdf|docx?|xlsx|xlsm|xls|csv|txt|md|msg|eml|png|jpe?g|heic)$/i;
const dropUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.storage.maxUploadBytes, files: 20 },
  fileFilter: (req, file, cb) => (ADDED_TYPES.test(file.originalname)
    ? cb(null, true)
    : cb(badRequest(`${file.originalname}: use PDF, Word, Excel, CSV, text, email or image files`))),
});

/** A free name in `dir`: "x.pdf", then "x (2).pdf" ... never overwriting. */
async function freeName(dir, name) {
  const ext = path.extname(name);
  const stem = safeName(path.basename(name, ext)) || 'file';
  for (let i = 1; ; i++) {
    const candidate = `${stem}${i > 1 ? ` (${i})` : ''}${ext.toLowerCase()}`;
    try {
      await fs.access(path.join(dir, candidate));
    } catch {
      return candidate;
    }
  }
}

router.get(
  '/cases/:id/added',
  asyncHandler(async (req, res) => res.json(await addedFiles(await loadCase(req.params.id))))
);

router.post(
  '/cases/:id/added',
  dropUpload.array('files', 20),
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    if (!req.files?.length) throw badRequest('No files received');
    await ensureCaseDirs(wb);
    const dir = assertWritable(addedDirOf(wb));
    await fs.mkdir(dir, { recursive: true });
    const saved = [];
    for (const f of req.files) {
      // multer reads multipart names as latin1; browsers send UTF-8.
      const original = Buffer.from(f.originalname, 'latin1').toString('utf8');
      const name = await freeName(dir, original);
      await fs.writeFile(assertWritable(path.join(dir, name)), f.buffer);
      saved.push(name);
    }
    await query('UPDATE workbench_cases SET updated_at = now() WHERE id = $1', [wb.id]);
    res.status(201).json({ saved, files: await addedFiles(wb) });
  })
);

/** Remove a dropped file. Only the case's own Added folder, never SharePoint. */
router.delete(
  '/cases/:id/added/:name',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    const name = path.basename(String(req.params.name));
    const abs = assertWritable(path.join(addedDirOf(wb), name));
    try {
      await fs.unlink(abs);
    } catch {
      throw notFound('File not found');
    }
    res.json(await addedFiles(wb));
  })
);

// ---------------------------------------------------------------------------
// Commands: "add <name>", "read <name>". SharePoint client files are read only
// here, and only when Tristan types the command.
// ---------------------------------------------------------------------------

const titleCase = (s) => String(s || '').toLowerCase()
  .replace(/\b([a-z])/g, (m) => m.toUpperCase())
  .replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`)
  .replace(/\bO'([a-z])/g, (_, c) => `O'${c.toUpperCase()}`);

const COMMANDS = [
  { re: /^(?:add|new|create)\s+(?:client\s+)?(.+?)(?:\s+from\s+(?:sharepoint|sp))?$/i, kind: 'add' },
  { re: /^(?:read|pull|load|get|open)\s+(.+?)(?:'s)?(?:\s+(?:sharepoint|sp|client|file|files|folder|from|in|on))*$/i, kind: 'read' },
];

const HELP = [
  'add <name>: find their SharePoint folder and add them as a client (e.g. "add Oakey")',
  'read <name>: read their SharePoint client file and summarise it (e.g. "read Kirsty Oakey")',
];

async function findForCommand(name) {
  const folders = (await lookupFolders()) || [];
  const q = name.replace(/[&,]/g, ' ').replace(/\band\b/gi, ' ').trim();
  const hits = folders.filter((f) => folderMatches(q, f)).sort((a, b) => a.localeCompare(b)).slice(0, 12);
  const { rows } = await query(`${CASE_SQL} WHERE w.archived = false`);
  const cases = rows.filter((c) => folderMatches(q, `${c.case_name} ${displayName(c)} ${c.sharepoint_folder || ''}`));
  const caseByFolder = new Map(rows.filter((c) => c.sharepoint_folder).map((c) => [c.sharepoint_folder, c]));
  return {
    folders: hits.map((f) => ({
      folder: f,
      people: peopleOf(f).map((p) => titleCase(`${p.first} ${p.last}`.trim())),
      caseId: caseByFolder.get(f)?.id || null,
    })),
    cases: cases.map((c) => ({ id: c.id, display_name: displayName(c), sharepoint_folder: c.sharepoint_folder })),
    sharepointAvailable: Boolean(folders.length),
  };
}

/** POST /api/workbench/command { text } — parse a command and find who it means. Lists names only. */
router.post(
  '/command',
  asyncHandler(async (req, res) => {
    const textIn = String(req.body?.text || '').trim();
    const cmd = COMMANDS.map((c) => ({ ...c, m: textIn.match(c.re) })).find((c) => c.m);
    if (!cmd) return res.json({ kind: 'help', help: HELP });
    const name = cmd.m[1].trim();
    res.json({ kind: cmd.kind, name, ...(await findForCommand(name)) });
  })
);

/** POST /cases/from-sharepoint { folder } — a client, named and linked from their folder. */
router.post(
  '/cases/from-sharepoint',
  asyncHandler(async (req, res) => {
    const folder = String(req.body?.folder || '').trim();
    const folders = await lookupFolders();
    if (!folders || !folders.includes(folder)) throw badRequest(`No SharePoint client folder called "${folder}"`);
    const { rows: [already] } = await query(`${CASE_SQL} WHERE c.sharepoint_folder = $1 AND w.archived = false`, [folder]);
    if (already) return res.json({ ...shape(already), existed: true });

    const [a, b] = peopleOf(folder);
    if (!a?.last) throw badRequest(`Can't read a name from "${folder}"`);
    const person = {
      first_name: titleCase(a.first) || '(first name)',
      last_name: titleCase(a.last),
      partner_first_name: b ? titleCase(b.first) : null,
      partner_last_name: b && b.last.toLowerCase() !== a.last.toLowerCase() ? titleCase(b.last) : null,
      sharepoint_folder: folder,
      adviser: env.adviser.name,
    };
    const id = await withTransaction(async (db) => {
      const keys = Object.keys(person);
      const { rows: [client] } = await db.query(
        `INSERT INTO clients (${keys.join(', ')}, status, crm_stage, crm_stage_changed_at)
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, 'active', 'initial_meeting', now()) RETURNING *`,
        keys.map((k) => person[k])
      );
      const { rows: [wb] } = await db.query(
        `INSERT INTO workbench_cases (client_id, case_name, short_name, client_kind)
         VALUES ($1,$2,$3,'existing') RETURNING id`,
        [client.id, caseNameOf(client), shortNameOf(client)]
      );
      return wb.id;
    });
    res.status(201).json(shape(await loadCase(id)));
  })
);

const READ_CATEGORIES = ['fact-find', 'cover-summary', 'schedule', 'meeting-notes', 'soa-notes', 'risk-checklist', 'soa', 'premium'];

/**
 * POST /cases/:id/read-sharepoint — on Tristan's command, read the client's
 * SharePoint file (text copied out, nothing written there) and summarise it.
 * The text is kept on the case for the meeting notes and fact find.
 */
router.post(
  '/cases/:id/read-sharepoint',
  streamed(async (req, s) => {
    const wb = await loadCase(req.params.id);
    if (!wb.sharepoint_folder) throw new Error('Link their SharePoint folder first');
    s.step(`Reading ${wb.sharepoint_folder} (read only)`);
    const { text: extract, used } = await sharepointText(wb.sharepoint_folder, {
      categories: READ_CATEGORIES, maxFiles: 10, maxChars: 150000,
      onFile: (f) => s.step(`Reading ${f.name}`),
    });
    if (!extract.trim()) throw new Error('Nothing readable found in their SharePoint folder');
    s.step('Claude is summarising the client file');
    const summary = await summariseClientFile(wb, extract);
    await query(
      `UPDATE workbench_cases SET sharepoint_extract = $2, sharepoint_summary = $3, sharepoint_files = $4,
              sharepoint_read_at = now() WHERE id = $1`,
      [wb.id, extract, summary, JSON.stringify(used)]
    );
    s.done({ summary, files: used });
  })
);

/** Forget a SharePoint read: the writers go back to the transcript only. */
router.delete(
  '/cases/:id/read-sharepoint',
  asyncHandler(async (req, res) => {
    const wb = await loadCase(req.params.id);
    await query(
      `UPDATE workbench_cases SET sharepoint_extract = NULL, sharepoint_summary = NULL, sharepoint_files = NULL,
              sharepoint_read_at = NULL WHERE id = $1`,
      [wb.id]
    );
    res.json(shape(await loadCase(wb.id)));
  })
);

// ---------------------------------------------------------------------------
// Pack step: Change of Servicing Rights, from the house template.
// ---------------------------------------------------------------------------

const COSR_TEMPLATE = path.join('Documents & Templates', 'Change of Servicing Rights.docx');
const ddmmyyyy = (d = new Date()) =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

/**
 * POST /cases/:id/cosr { person, insurer, policies[], dob, address }
 * Copies the template OUT of SharePoint into the case folder, fills the client
 * fields, exports the PDF. One per person per policy kept with a servicing move.
 */
router.post(
  '/cases/:id/cosr',
  streamed(async (req, s) => {
    const wb = await loadCase(req.params.id);
    const client = await clientOf(wb);
    const b = req.body || {};
    const person = text(b.person, 120);
    const insurer = text(b.insurer, 80);
    const policies = (Array.isArray(b.policies) ? b.policies : String(b.policies || '').split(/[,;\s]+/))
      .map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
    if (!person || !fullNamesOf(client).includes(person)) throw new Error('Pick which person this is for');
    if (!insurer) throw new Error('Type the insurer');
    if (!policies.length) throw new Error('Type the policy number(s)');

    s.step('Copying the house template out of SharePoint (read only)');
    const tpl = await readFileBuffer('sharepoint', COSR_TEMPLATE);
    const d = await ensureCaseDirs(wb);
    const out = assertWritable(path.join(d.compliance, `${safeName(insurer)} Change of Servicing Rights - ${safeName(person)}.docx`));
    await fs.writeFile(out, tpl);
    const json = await writeDataFile(slugOf(client, wb.meeting_date), `cosr-${safeName(insurer).toLowerCase()}-${safeName(person).toLowerCase().replace(/\s+/g, '-')}`, {
      docx: out, date: ddmmyyyy(), insurer, policies, name: person,
      dob: text(b.dob, 60) || '', address: text(b.address, 300) || '',
    });
    s.step('Filling the client fields');
    await fillCosr(json);
    s.step('Exporting the PDF with Word');
    const { pdfs, warnings } = await exportPdfs([out]);
    s.done({ files: [out, ...pdfs].map(relRepo), warnings });
  })
);

// ---------------------------------------------------------------------------
// SOA step: application details sheet.
// ---------------------------------------------------------------------------

const APP_SOURCES = ['soa', 'application', 'research', 'premium', 'schedule', 'meeting-notes', 'fact-find', 'cover-summary'];
const DAY = 86400000;
const isoDay = (x) => (x instanceof Date ? x : new Date(`${String(x).slice(0, 10)}T00:00:00`));

/** The birthday, quote-age and NOT FOUND checks, by arithmetic rather than by Claude. */
function dateChecks(data, people, lodging) {
  const out = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const name of people) {
    const dob = data.dobs?.[name];
    if (!dob) continue;
    const b = isoDay(dob);
    if (Number.isNaN(b.getTime())) continue;
    let next = new Date(today.getFullYear(), b.getMonth(), b.getDate());
    if (next < today) next = new Date(today.getFullYear() + 1, b.getMonth(), b.getDate());
    if (next <= lodging) {
      out.push(`${name} turns ${next.getFullYear() - b.getFullYear()} on ${ddmmyyyy(next)}. Lodge before then or requote.`);
    }
  }
  for (const q of data.quotes || []) {
    const qd = isoDay(q.date);
    if (!q.date || Number.isNaN(qd.getTime())) continue;
    const days = Math.round((lodging - qd) / DAY);
    if (days > 60) out.push(`Quote ${q.number || '(no number)'} is ${days} days old. Requote before lodging.`);
  }
  for (const sec of data.sections || []) {
    for (const row of sec.rows || []) {
      row.slice(1).forEach((v, i) => {
        if (String(v || '').startsWith('NOT FOUND')) out.push(`${row[0]} missing for ${people[i] || 'client'}.`);
      });
    }
  }
  return out;
}

/** POST /cases/:id/application-details { lodging?: YYYY-MM-DD } — reads the client folder (his command). */
router.post(
  '/cases/:id/application-details',
  streamed(async (req, s) => {
    const wb = await loadCase(req.params.id);
    const client = await clientOf(wb);
    const lodgingIn = req.body?.lodging;
    if (lodgingIn && !DATE_RE.test(lodgingIn)) throw new Error('Lodging date must be YYYY-MM-DD');
    const lodging = lodgingIn ? isoDay(lodgingIn) : new Date(Date.now() + 7 * DAY);
    lodging.setHours(0, 0, 0, 0);

    let sources = '';
    if (wb.sharepoint_folder) {
      s.step('Reading the SOA, quotes and file notes from SharePoint (read only)');
      ({ text: sources } = await sharepointText(wb.sharepoint_folder, {
        categories: APP_SOURCES, maxFiles: 14, maxChars: 200000,
        onFile: (f) => s.step(`Reading ${f.name}`),
      }));
    }
    const added = await addedText(wb);
    wb.addedText = added.text;
    s.step('Claude is filling the application details');
    const data = await writeApplicationDetails({ wb, client, sources, lodging: ddmmyyyy(lodging) });
    if (data.stop) throw new Error(`Stopped, as the skill says: ${data.stop}`);

    const people = fullNamesOf(client);
    const checks = [...dateChecks(data, people, lodging), ...(data.checks || [])];
    const doc = {
      title: `${surnamesOf(client)} - Application Details`,
      prepared: ddmmyyyy(),
      insurer: data.insurer,
      adviser: 'Josh Davidson', // applications and quotes stay under Josh (26 Oct 2026)
      lodging: ddmmyyyy(lodging),
      lodging_note: lodgingIn ? '' : '(today + 7 days)',
      people,
      checks,
      sections: data.sections || [],
    };
    s.step('Building the Word document');
    const json = await writeDataFile(slugOf(client, wb.meeting_date), 'app-details', doc);
    const out = assertWritable(path.join(DOWNLOADS, `${surnamesOf(client)} - Application Details.docx`));
    await buildApplicationDetails(json, out);
    await query('UPDATE workbench_cases SET app_details_path = $2 WHERE id = $1', [wb.id, out]);
    s.done({ path: out, checks, lodging: ddmmyyyy(lodging) });
  })
);

export default router;
