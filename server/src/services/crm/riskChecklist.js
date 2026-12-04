import mammoth from 'mammoth';

/**
 * Read a Legacy Risk Checklist (.docx) into structured data.
 *
 * The checklist is a run of Word tables. Per life insured:
 *   RISK CHECKLIST         name, DOB, referrer, adviser, category (tier), contact…
 *   Recommended            a policy being written: NEW BUSINESS
 *   Transfer of Servicing  an existing policy coming across: TRANSFERRED
 *   New / Replacement …    old policies being replaced or reduced
 *   Compliance / Housekeeping / Notes
 *
 * Premiums are annualised from the policy's own Frequency. Nothing here writes
 * anywhere; the caller reads the file through fsGuard.
 */

// Checked in order, loosely, because the checklist is typed by hand ("Monthyl").
const FREQ = [
  [/half|six.?month|semi/, 2],
  [/quart/, 4],
  [/fort/, 26],
  [/week/, 52],
  [/mon|mth/, 12],
  [/year|yr|annu|p\.?a\b/, 1],
];

export function perYear(freqText) {
  const f = String(freqText || '').toLowerCase();
  for (const [re, n] of FREQ) if (re.test(f)) return n;
  return null;
}

export function money(s) {
  const m = String(s || '').replace(/,/g, '').match(/-?\$?\s*(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

const decode = (s) => s
  .replace(/<\/p>\s*<p>/g, ' / ')
  .replace(/<br\s*\/?>/g, ' / ')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/** mammoth HTML → [[row cells]] per table. Nested tables are not used in the checklist. */
export function tablesOf(html) {
  const tables = [];
  for (const t of html.match(/<table>[\s\S]*?<\/table>/g) || []) {
    const rows = [];
    for (const r of t.match(/<tr>[\s\S]*?<\/tr>/g) || []) {
      rows.push((r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) || []).map(decode));
    }
    tables.push(rows);
  }
  return tables;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[:*]/g, '').replace(/\s+/g, ' ').trim();

const PERSON_LABELS = {
  'name': 'name', 'd.o.b.': 'dob', 'dob': 'dob', 'age nb': 'age', 'referred by': 'referredBy',
  'advisor': 'adviser', 'adviser': 'adviser', 'category': 'category', 'paraplanner': 'paraplanner',
  'contact': 'phone', 'occupation': 'occupation', 'email': 'email', 'address': 'address',
  'proposal lodged': 'proposalLodged',
};
const POLICY_LABELS = {
  'insurer': 'insurer', 'product name': 'product', 'policy purpose': 'purpose', 'owner': 'owner',
  'policy number': 'policyNumber', 'start date': 'startDate', 'total premium': 'totalPremium',
  'policy fee': 'policyFee', 'frequency': 'frequency', 'paid by': 'paidBy',
  'commission rate (%)': 'commissionRate', 'commission ($)': 'commission', 'issue status': 'issueStatus',
  'policy options': 'policyOptions',
};

/** Label/value pairs: a cell that is a known label takes the next cell as its value. */
function pairs(rows, labels) {
  const out = {};
  for (const row of rows) {
    for (let i = 0; i < row.length - 1; i++) {
      const key = labels[norm(row[i])];
      if (key && out[key] === undefined) {
        out[key] = row[i + 1];
        i++;
      }
    }
  }
  return out;
}

export function kindOfBlock(title) {
  const t = norm(title);
  if (/transfer/.test(t)) return 'transfer';
  if (/recommend|new business|^new\b/.test(t)) return 'new';
  return 'other';
}

/** "$924 / $308" with "Hybrid 66% / 22%" → upfront 924, ongoing 308; "n/a / 22%" + "$1,348" → ongoing. */
export function splitCommission(rateText, amountText) {
  const amounts = String(amountText || '').split('/').map(money).filter((n) => n != null);
  if (amounts.length >= 2) return { upfront: amounts[0], ongoing: amounts[1] };
  if (amounts.length === 0) return { upfront: null, ongoing: null };
  const parts = String(rateText || '').split('/');
  const upfrontNil = parts.length >= 2 && !/\d/.test(parts[0]);
  return upfrontNil ? { upfront: 0, ongoing: amounts[0] } : { upfront: amounts[0], ongoing: null };
}

function policyFrom(title, rows) {
  const p = pairs(rows, POLICY_LABELS);
  const headIdx = rows.findIndex((r) => norm(r[0]) === 'type of cover');
  const cover = headIdx < 0 ? [] : rows.slice(headIdx + 1)
    .filter((r) => r[0])
    .map((r) => ({ type: r[0], amount: r[1] || '', premium: r[2] || '', structure: r[3] || '', details: r[4] || '' }));
  const premium = money(p.totalPremium);
  const n = perYear(p.frequency);
  return {
    kind: kindOfBlock(title),
    heading: title,
    ...p,
    premium,
    annualPremium: premium != null && n ? Math.round(premium * n * 100) / 100 : null,
    ...splitCommission(p.commissionRate, p.commission),
    cover,
  };
}

function replacementsFrom(rows) {
  const head = rows.findIndex((r) => /company/i.test(r[0] || ''));
  if (head < 0) return [];
  const cols = rows[head].map(norm);
  const at = (name) => cols.findIndex((c) => c.startsWith(name));
  const out = [];
  for (const r of rows.slice(head + 1)) {
    if (/required for underwriting/i.test(r[0] || '')) break;
    if (!r[at('company')] || r.length < 4) continue;
    const premiumText = r[at('premium')] || '';
    const premium = money(premiumText);
    const n = perYear(premiumText);
    out.push({
      insurer: r[at('company')],
      type: r[at('type')] || '',
      policyNumber: r[at('policy no')] || '',
      startDate: r[at('start date')] || '',
      premiumText,
      annualPremium: premium != null && n ? Math.round(premium * n * 100) / 100 : null,
      replacedBy: r[at('replaced by')] || '',
      underAdvice: r[at('under advice')] || '',
    });
  }
  return out;
}

/** Parse checklist HTML (from mammoth) into people, policies, replacements, compliance, notes. */
export function parseChecklistHtml(html) {
  const people = [];
  const warnings = [];
  let person = null;
  const newPerson = (rows) => {
    const p = pairs(rows, PERSON_LABELS);
    if (p.proposalLodged) p.proposalLodged = p.proposalLodged.replace(/^date:?\s*/i, '');
    const tier = (p.category || '').match(/platinum|gold|silver|bronze/i);
    person = { ...p, tier: tier ? tier[0].toLowerCase() : null, policies: [], replacements: [], compliance: {}, notes: '' };
    people.push(person);
  };

  for (const rows of tablesOf(html)) {
    const title = rows[0]?.[0] || '';
    const all = rows.flat().map(norm);
    // "RISK CHECKLIST", "CHECKLIST – Takeover of Servicing": any header with a Name and DOB.
    if (/checklist/i.test(title) && all.includes('name') && all.some((c) => c.startsWith('d.o.b') || c === 'dob')) {
      newPerson(rows);
      continue;
    }
    if (!person) newPerson([]);
    if (all.includes('total premium') && all.includes('insurer')) {
      const pol = policyFrom(title, rows);
      // Unfilled template blocks ("Policy Detail" with nothing in it) are not policies.
      if (pol.premium != null || pol.policyNumber) person.policies.push(pol);
    } else if (/replacement/i.test(title)) {
      person.replacements.push(...replacementsFrom(rows));
    } else if (/^compliance/i.test(title) && rows.length >= 3) {
      const heads = rows[1];
      const vals = rows[2] || [];
      heads.forEach((h, i) => {
        const v = (vals[i] || '').replace(/^[^\w$]+/u, '').trim(); // drop tick-box glyphs
        if (h && v) person.compliance[h.split(' / ')[0].trim()] = v;
      });
    } else if (/^notes/i.test(title)) {
      person.notes = rows.flat().join(' ').replace(/^notes:?\s*/i, '').trim();
    }
  }

  for (const p of people) {
    for (const pol of p.policies) {
      if (pol.premium != null && pol.annualPremium == null) {
        warnings.push(`${p.name || 'Policy'} ${pol.policyNumber || ''}: frequency "${pol.frequency || ''}" not recognised, premium not annualised`.trim());
      }
      // Upfront commission is at most ~66-130% of the first year's premium. Far
      // more than that usually means the Frequency box is wrong (monthly typed as yearly).
      if (pol.upfront && pol.annualPremium && pol.upfront > pol.annualPremium * 1.5) {
        warnings.push(`${p.name || 'Policy'} ${pol.policyNumber || ''}: upfront commission $${pol.upfront.toLocaleString('en-AU')} is more than the $${pol.annualPremium.toLocaleString('en-AU')} annual premium. Check the frequency (${pol.frequency || 'blank'}) on the checklist`.trim());
      }
      if (pol.kind === 'other') {
        warnings.push(`${p.name || 'Policy'} ${pol.policyNumber || ''}: heading "${pol.heading}" is neither Recommended nor Transfer of Servicing, so it is not counted`.trim());
      }
    }
  }

  return { people, totals: totalsOf(people), warnings };
}

/** Annual totals. A replaced policy listed under both lives insured is counted once. */
export function totalsOf(people) {
  const sum = (xs) => Math.round(xs.reduce((a, b) => a + (b || 0), 0) * 100) / 100;
  const policies = people.flatMap((p) => p.policies);
  const seen = new Set();
  const replaced = [];
  for (const r of people.flatMap((p) => p.replacements)) {
    const key = `${r.insurer}|${r.policyNumber}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    replaced.push(r);
  }
  const newPol = policies.filter((p) => p.kind === 'new');
  const trPol = policies.filter((p) => p.kind === 'transfer');
  return {
    newBusiness: sum(newPol.map((p) => p.annualPremium)),
    transferred: sum(trPol.map((p) => p.annualPremium)),
    replaced: sum(replaced.map((r) => r.annualPremium)),
    upfrontCommission: sum(policies.map((p) => p.upfront)),
    ongoingCommission: sum(policies.map((p) => p.ongoing)),
    newPolicies: newPol.length,
    transferredPolicies: trPol.length,
  };
}

export async function parseChecklistBuffer(buffer) {
  const { value } = await mammoth.convertToHtml({ buffer });
  return parseChecklistHtml(value);
}
