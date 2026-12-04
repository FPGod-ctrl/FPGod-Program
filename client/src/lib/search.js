/**
 * Shared search matching for every list in the app.
 *
 * Every word typed has to appear somewhere in the record's fields, in any
 * order, ignoring case: "smith tal" finds a Smith whose thread mentions TAL.
 * Phone numbers also match with the spaces taken out, so "0412345" finds
 * "0412 345 678".
 */
export const searchWords = (q) => String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);

export function matchesSearch(q, fields) {
  const words = searchWords(q);
  if (!words.length) return true;
  const hay = fields
    .flat()
    .filter((v) => v != null && v !== '')
    .map((v) => String(v).toLowerCase())
    .join(' ');
  return words.every((w) => hay.includes(w));
}

/** What a CRM contact can be found by, on every CRM tab. */
export const contactSearchFields = (c) => [
  c.display_name, c.first_name, c.last_name, c.email,
  c.phone, c.phone && String(c.phone).replace(/\s+/g, ''),
  c.adviser, c.referral_source, c.crm_thread, c.next_task?.task,
];
