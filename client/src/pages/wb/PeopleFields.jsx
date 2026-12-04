import { Field } from '../../components/ui/Field.jsx';

/** The details kept for each person; the partner's use the partner_ prefix. */
export const PERSON_KEYS = ['first_name', 'last_name', 'preferred_name', 'date_of_birth', 'phone', 'email', 'occupation', 'smoker'];
export const PARTNER_KEYS = PERSON_KEYS.map((k) => `partner_${k}`);

const smokerValue = (v) => (v === true ? 'yes' : v === false ? 'no' : v || '');

/** Form state for both people (plus the shared address) from a case or client row. */
export function peopleFrom(row = {}) {
  const out = { address: row.address || '' };
  for (const k of [...PERSON_KEYS, ...PARTNER_KEYS]) {
    out[k] = k.endsWith('smoker') ? smokerValue(row[k]) : row[k] || '';
  }
  return out;
}

/** Blank every partner field, for a single client. */
export const withoutPartner = (f) => ({ ...f, ...Object.fromEntries(PARTNER_KEYS.map((k) => [k, k.endsWith('smoker') ? null : ''])) });

/** Smoker as the API takes it: true, false, or null for unknown. */
export const toApi = (f) => ({
  ...f,
  smoker: f.smoker === 'yes' ? true : f.smoker === 'no' ? false : null,
  partner_smoker: f.partner_smoker === 'yes' ? true : f.partner_smoker === 'no' ? false : null,
});

function Person({ title, prefix, f, set, surnameHint, autoFocus }) {
  const k = (name) => `${prefix}${name}`;
  const input = (name, props = {}) => <input value={f[k(name)] || ''} onChange={set(k(name))} {...props} />;
  return (
    <div className="person-col">
      <div className="person-title">{title}</div>
      <div className="form-grid">
        <Field label="First name">{input('first_name', { autoFocus })}</Field>
        <Field label="Surname" hint={surnameHint}>{input('last_name')}</Field>
        <Field label="Preferred name">{input('preferred_name', { placeholder: 'Optional' })}</Field>
        <Field label="Date of birth">{input('date_of_birth', { type: 'date' })}</Field>
        <Field label="Mobile">{input('phone')}</Field>
        <Field label="Email">{input('email', { type: 'email' })}</Field>
        <Field label="Occupation">{input('occupation')}</Field>
        <Field label="Smoker">
          <select value={f[k('smoker')] || ''} onChange={set(k('smoker'))}>
            <option value="">Not known</option>
            <option value="no">No</option>
            <option value="yes">Yes</option>
          </select>
        </Field>
      </div>
    </div>
  );
}

/**
 * Client and partner side by side, and the household address. `couple` turns
 * the partner column on; the toggle sits with the client column.
 */
export default function PeopleFields({ f, setF, couple, setCouple, autoFocus }) {
  const set = (key) => (e) => setF((x) => ({ ...x, [key]: e.target.value }));
  return (
    <>
      <div className={`people ${couple ? 'two' : ''}`}>
        <Person title={couple ? 'Client 1' : 'Client'} prefix="" f={f} set={set} autoFocus={autoFocus} />
        {couple && (
          <Person title="Partner" prefix="partner_" f={f} set={set} surnameHint="Leave blank if the same" />
        )}
      </div>
      <div className="row wrap" style={{ gap: 16, marginBottom: 6 }}>
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={couple} onChange={(e) => setCouple(e.target.checked)} style={{ width: 'auto' }} />
          Couple: add a partner
        </label>
      </div>
      <Field label="Address" hint="Household address, if known">
        <input value={f.address || ''} onChange={set('address')} placeholder="Street, suburb, state, postcode" />
      </Field>
    </>
  );
}
