import { query } from '../../config/db.js';
import { sharepointFiles } from '../workbench/sources.js';
import { readFileBuffer } from '../library/fsGuard.js';
import { parseChecklistBuffer } from './riskChecklist.js';
import { folderMatches } from './names.js';

/**
 * Pull a client's premium figures and checklist details out of SharePoint.
 *
 * READ ONLY: files are listed and read through fsGuard, which has no write.
 * Results go into crm_checklists in the app's own database. Contact fields are
 * only filled where the CRM has nothing, never overwritten.
 */

/** The newest Risk Checklist in the folder, preferring the latest advice year. */
export function pickChecklist(files) {
  const lists = files.filter((f) => f.category === 'risk-checklist' && !f.name.startsWith('~$'));
  const rank = (a, b) => (b.year || 0) - (a.year || 0) || new Date(b.modified) - new Date(a.modified);
  const docx = lists.filter((f) => f.ext === '.docx').sort(rank);
  return { file: docx[0] || null, oldFormat: lists.filter((f) => f.ext === '.doc').sort(rank)[0] || null };
}

/** A unique SharePoint folder for this contact, or null if none or several match. */
export function guessFolder(client, folders) {
  if (!folders?.length || !client.last_name) return null;
  const hits = folders.filter((f) => folderMatches(`${client.last_name} ${client.first_name}`, f));
  return hits.length === 1 ? hits[0] : null;
}

const firstWord = (s) => String(s || '').trim().split(/\s+/)[0].toLowerCase();
// "Ben" on the checklist is "Benjamin" on the folder: a short form counts as a match.
const sameFirst = (a, b) => {
  const x = firstWord(a);
  const y = firstWord(b);
  return Boolean(x && y) && (x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x))));
};

/** Values from the checklist header for empty contact fields only. */
export function fillsFor(client, people) {
  const named = people.find((p) => sameFirst(p.name, client.first_name));
  // Only fall back to the first person when the checklist covers one life insured.
  const primary = named || (people.length === 1 ? people[0] : null);
  const partner = client.partner_first_name
    ? people.find((p) => p !== primary && sameFirst(p.name, client.partner_first_name))
    : null;
  const out = {};
  const put = (k, v) => { if (v && !client[k]) out[k] = String(v).trim(); };
  if (primary) {
    put('phone', primary.phone);
    put('email', primary.email);
    put('occupation', primary.occupation);
    put('address', primary.address?.replace(/ \/ /g, ', '));
    put('referral_source', primary.referredBy);
    put('adviser', primary.adviser);
    put('client_tier', primary.tier);
  }
  if (partner) {
    put('partner_phone', partner.phone);
    put('partner_email', partner.email);
  }
  // Household-wide, so take them from whoever has them.
  const any = (k) => people.map((p) => p[k]).find(Boolean);
  put('referral_source', any('referredBy'));
  put('adviser', any('adviser'));
  put('client_tier', any('tier'));
  return out;
}

async function save(clientId, row) {
  await query(
    `INSERT INTO crm_checklists (client_id, status, message, file_name, file_within, file_modified, synced_at,
        new_business_annual, transferred_annual, replaced_annual, upfront_commission, ongoing_commission, warnings, data)
     VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (client_id) DO UPDATE SET status = $2, message = $3, file_name = $4, file_within = $5,
        file_modified = $6, synced_at = now(), new_business_annual = $7, transferred_annual = $8,
        replaced_annual = $9, upfront_commission = $10, ongoing_commission = $11, warnings = $12, data = $13`,
    [clientId, row.status, row.message || null, row.file?.name || null, row.file?.within || null,
      row.file?.modified || null, row.totals?.newBusiness ?? null, row.totals?.transferred ?? null,
      row.totals?.replaced ?? null, row.totals?.upfrontCommission ?? null, row.totals?.ongoingCommission ?? null,
      JSON.stringify(row.warnings || []), row.data ? JSON.stringify(row.data) : null]
  );
}

/**
 * Sync one contact. `folders` (the SharePoint client folder names) lets an
 * unlinked contact be linked when exactly one folder matches their name.
 * `force` re-reads the checklist even if it has not changed since last time.
 * @returns {{status:string, linked?:string, filled?:string[]}}
 */
export async function syncContact(client, { folders = null, force = false } = {}) {
  let folder = client.sharepoint_folder;
  let linked = null;
  if (!folder) {
    folder = guessFolder(client, folders);
    if (!folder) {
      await save(client.id, { status: 'no_folder', message: 'No SharePoint folder linked' });
      return { status: 'no_folder' };
    }
    await query('UPDATE clients SET sharepoint_folder = $1 WHERE id = $2 AND sharepoint_folder IS NULL', [folder, client.id]);
    linked = folder;
  }

  const listing = await sharepointFiles(folder);
  if (!listing.available) return { status: 'offline', linked };
  if (listing.missing) {
    await save(client.id, { status: 'no_folder', message: `Folder "${folder}" not found in the synced library` });
    return { status: 'no_folder', linked };
  }

  const { file, oldFormat } = pickChecklist(listing.files);
  if (!file) {
    await save(client.id, {
      status: oldFormat ? 'unreadable' : 'none',
      message: oldFormat ? `Only an old Word .doc checklist (${oldFormat.name}); save it as .docx to read it` : 'No Risk Checklist in the folder yet',
      file: oldFormat,
    });
    return { status: oldFormat ? 'unreadable' : 'none', linked };
  }

  if (!force) {
    const { rows: [prev] } = await query('SELECT status, file_within, file_modified FROM crm_checklists WHERE client_id = $1', [client.id]);
    if (prev?.status === 'ok' && prev.file_within === file.within
      && new Date(prev.file_modified).getTime() === new Date(file.modified).getTime()) {
      return { status: 'unchanged', linked };
    }
  }

  let parsed;
  try {
    parsed = await parseChecklistBuffer(await readFileBuffer('sharepoint', file.relPath));
  } catch (err) {
    await save(client.id, { status: 'unreadable', message: `Could not read ${file.name}: ${err.message}`, file });
    return { status: 'unreadable', linked };
  }

  await save(client.id, { status: 'ok', file, totals: parsed.totals, warnings: parsed.warnings, data: { people: parsed.people } });

  const fills = fillsFor(client, parsed.people);
  const keys = Object.keys(fills);
  if (keys.length) {
    // Re-check emptiness in SQL so a value typed meanwhile is never overwritten.
    await query(
      `UPDATE clients SET ${keys.map((k, i) => `${k} = COALESCE(NULLIF(${k}, ''), $${i + 1})`).join(', ')} WHERE id = $${keys.length + 1}`,
      [...keys.map((k) => fills[k]), client.id]
    );
  }
  return { status: 'ok', linked, filled: keys };
}
