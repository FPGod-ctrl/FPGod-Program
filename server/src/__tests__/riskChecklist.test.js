import { describe, it, expect } from 'vitest';
import { parseChecklistHtml, perYear, splitCommission, kindOfBlock } from '../services/crm/riskChecklist.js';
import { pickChecklist, guessFolder, fillsFor } from '../services/crm/sharepointSync.js';
import { contactFromFolder } from '../services/crm/names.js';

describe('contactFromFolder', () => {
  it('reads household and two-surname folder names', () => {
    expect(contactFromFolder('Citizen, Alex & Jo')).toEqual({ first_name: 'Alex', last_name: 'Citizen', partner_first_name: 'Jo', partner_last_name: '' });
    expect(contactFromFolder('Citizen, Alex and Jo')).toMatchObject({ first_name: 'Alex', partner_first_name: 'Jo' });
    expect(contactFromFolder("O'Brien, Sam & Smith, Kim")).toEqual({ first_name: 'Sam', last_name: "O'Brien", partner_first_name: 'Kim', partner_last_name: 'Smith' });
    expect(contactFromFolder('Acme Pty Ltd')).toMatchObject({ first_name: 'Acme Pty Ltd', last_name: '' });
  });
});

// A cut-down checklist in the shape mammoth produces (made-up client).
const row = (...cells) => `<tr>${cells.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`;
const policy = (title, premium, freq, rate, comm, num) => `<table>${row(title)}
  ${row('Insurer', 'TAL', 'Product Name', 'Accelerated Protection')}
  ${row('Policy Number', num, 'Start Date', '01/01/2027')}
  ${row('Total Premium', premium, 'Policy Fee', '$0.00', 'Frequency:', freq)}
  ${row('Paid By', 'Super', 'Commission Rate (%)', rate)}
  ${row('Commission ($)', comm)}
  ${row('Type of cover', 'Level of Cover', 'Premium', 'Premium Structure', 'Cover Details')}
  ${row('Life', '$1,000,000', '$500.00', 'Variable age-stepped', '-')}</table>`;
const HTML = `
<table>${row('RISK CHECKLIST')}${row('Name:', 'Alex Citizen', 'D.O.B.:', '01/01/1980', 'Age NB', '47')}
${row('Referred By:', 'Test Referrer', 'Advisor:', 'Tristan Biro')}${row('Category:', 'Client (Silver)', 'Paraplanner', 'Andy Yang')}
${row('Contact:', '0400 000 000', 'Occupation:', 'Engineer')}${row('Proposal Lodged', 'Date: 1 January 2027')}</table>
${policy('Recommended', '$1,200.00', 'Yearly', 'Hybrid 66% / 22%', '$792 / $264', '111')}
${policy('Transfer of Servicing', '$100.00', 'Monthly', 'n/a / 22%', '$264', '222')}
${policy('Policy Detail', '', 'Monthly/ Annual', '', '', '')}
<table>${row('New / Replacement / Reduction (if replacement):-')}
${row('Company:', 'Type', 'Policy no(s):', 'Start Date:', 'In force to:', 'Premium', 'Replaced by', 'DD Cancelled?', 'Under Advice', 'Refund Req?')}
${row('OnePath', 'Life', '999', '01/01/2015', '', '$50.00 Monthly', 'TAL', '', 'No', '')}</table>`;

describe('Risk Checklist parser', () => {
  const r = parseChecklistHtml(HTML);

  it('reads the life insured header', () => {
    expect(r.people).toHaveLength(1);
    expect(r.people[0]).toMatchObject({ name: 'Alex Citizen', tier: 'silver', referredBy: 'Test Referrer', proposalLodged: '1 January 2027' });
  });

  it('splits new business from transferred premium and annualises', () => {
    expect(r.totals.newBusiness).toBe(1200);
    expect(r.totals.transferred).toBe(1200);
    expect(r.totals.replaced).toBe(600);
    expect(r.totals.upfrontCommission).toBe(792);
    expect(r.totals.ongoingCommission).toBe(528);
  });

  it('skips unfilled template blocks without warning', () => {
    expect(r.people[0].policies).toHaveLength(2);
    expect(r.warnings).toEqual([]);
  });

  it('warns when commission says the frequency is wrong', () => {
    const bad = parseChecklistHtml(policy('Recommended', '$74.91', 'Yearly', 'Hybrid 66% / 22%', '$593 / $198', '333'));
    expect(bad.warnings[0]).toMatch(/Check the frequency/);
  });

  it('helpers', () => {
    expect(perYear('Fortnightly')).toBe(26);
    expect(perYear('$9,223.20 Yearly')).toBe(1);
    expect(perYear('Monthyl')).toBe(12);
    expect(perYear('Half-yearly')).toBe(2);
    expect(perYear('Monthly/ Annual')).toBe(12);
    expect(splitCommission('n/a / 22%', '$1,348')).toEqual({ upfront: 0, ongoing: 1348 });
    expect(kindOfBlock('Transfer of Servicing Rights')).toBe('transfer');
  });
});

describe('SharePoint sync helpers', () => {
  it('picks the newest .docx Risk Checklist', () => {
    const files = [
      { name: 'Risk Checklist.doc', ext: '.doc', category: 'risk-checklist', year: 2027, modified: '2027-02-01' },
      { name: 'a.docx', ext: '.docx', category: 'risk-checklist', year: 2025, modified: '2025-01-01' },
      { name: 'b.docx', ext: '.docx', category: 'risk-checklist', year: 2026, modified: '2026-01-01' },
      { name: 'SOA checklist.docx', ext: '.docx', category: null, year: 2027, modified: '2027-01-01' },
    ];
    expect(pickChecklist(files).file.name).toBe('b.docx');
  });

  it('links a folder only when exactly one matches', () => {
    const folders = ['Citizen, Alex', 'Citizen, Sam and Jo', 'Other, Person'];
    expect(guessFolder({ first_name: 'Alex', last_name: 'Citizen' }, folders)).toBe('Citizen, Alex');
    expect(guessFolder({ first_name: '', last_name: 'Citizen' }, folders)).toBeNull();
  });

  it('fills only empty contact fields', () => {
    const fills = fillsFor({ first_name: 'Alex', phone: '0411', email: '' },
      [{ name: 'Alex Citizen', phone: '0400', email: 'a@example.com', tier: 'silver' }]);
    expect(fills).toEqual({ email: 'a@example.com', client_tier: 'silver' });
  });

  it('matches a short first name and never swaps partners', () => {
    const people = [{ name: 'Jo Citizen', phone: '0499' }, { name: 'Ben Citizen', phone: '0400' }];
    const fills = fillsFor({ first_name: 'Benjamin', partner_first_name: 'Jo' }, people);
    expect(fills).toMatchObject({ phone: '0400', partner_phone: '0499' });
  });
});
