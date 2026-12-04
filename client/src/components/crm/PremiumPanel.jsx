import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../ui/Toast.jsx';
import { aud, relative } from '../../lib/crm.js';

const KIND_LABEL = { new: 'New business', transfer: 'Transferred', other: 'Other' };
const STALE_MS = 10 * 60 * 1000;

/**
 * Premium values and everything else on the client's Risk Checklist, read from
 * SharePoint (read only). New business = "Recommended" policies; transferred =
 * "Transfer of Servicing" policies; replaced = the replacement table. Figures
 * typed by hand win over the checklist and fill in before there is one.
 */
export default function PremiumPanel({ contact: c, checklist: ck, transfers, linked, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ nb: '', tr: '', up: '' });
  const auto = useRef(false);

  const sync = async (quiet) => {
    setBusy(true);
    try {
      const r = await api.post(`/crm/contacts/${c.id}/sharepoint-sync`, { force: !quiet });
      if (!quiet) {
        const msg = {
          ok: 'Risk Checklist read from SharePoint', unchanged: 'Checklist unchanged',
          none: 'No Risk Checklist in the folder yet', no_folder: 'No SharePoint folder linked',
          unreadable: 'The checklist could not be read', offline: 'SharePoint library not available',
        }[r.status] || r.status;
        toast(r.linked ? `Linked to "${r.linked}". ${msg}` : msg, r.status === 'ok' || r.status === 'unchanged' ? 'success' : 'info');
      }
      await onChanged();
    } catch (err) {
      if (!quiet) toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  // Opening the record refreshes it quietly when the last read is old.
  useEffect(() => {
    if (auto.current || !linked) return;
    auto.current = true;
    if (!ck || Date.now() - new Date(ck.synced_at).getTime() > STALE_MS) sync(true);
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveManual = async () => {
    try {
      await api.patch(`/crm/contacts/${c.id}`, {
        new_business_premium_manual: f.nb === '' ? null : f.nb,
        transferred_premium_manual: f.tr === '' ? null : f.tr,
        upfront_commission_manual: f.up === '' ? null : f.up,
      });
      setEditing(false);
      await onChanged();
      toast('Premiums saved', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const nb = c.new_business_premium_manual ?? ck?.new_business_annual;
  // Hand figure, else the transferred policies register, else the checklist (as the server does).
  const register = transfers || [];
  const tr = c.transferred_premium_manual
    ?? (register.length ? register.reduce((n, t) => n + (t.annual_premium || 0), 0) : ck?.transferred_annual);
  const people = ck?.data?.people || [];

  const tiles = [
    { label: 'New business p.a.', value: nb, hand: c.new_business_premium_manual != null, tone: 'green' },
    { label: register.length && c.transferred_premium_manual == null ? 'Transferred p.a. (register)' : 'Transferred p.a.', value: tr, hand: c.transferred_premium_manual != null },
    { label: 'Being replaced p.a.', value: ck?.replaced_annual },
    { label: 'Upfront commission', value: c.upfront_commission_manual ?? ck?.upfront_commission, hand: c.upfront_commission_manual != null },
    { label: 'Ongoing commission p.a.', value: ck?.ongoing_commission },
  ];

  return (
    <div className="card premium-panel">
      <div className="card-head">
        <h3>Premiums &amp; Risk Checklist</h3>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn sm ghost" onClick={() => {
            setF({ nb: c.new_business_premium_manual ?? '', tr: c.transferred_premium_manual ?? '', up: c.upfront_commission_manual ?? '' });
            setEditing((v) => !v);
          }}>{editing ? 'Cancel' : 'Enter by hand'}</button>
          <button className="btn sm" disabled={busy} onClick={() => sync(false)}>
            {busy ? 'Reading…' : '⟳ Refresh from SharePoint'}
          </button>
        </div>
      </div>

      <div className="pp-tiles">
        {tiles.map((t) => (
          <div key={t.label} className={`tb-stat ${t.value != null ? t.tone || '' : ''}`}>
            <span className="tb-val">{t.value != null ? aud(t.value) : '—'}</span>
            <span className="tb-label">{t.label}{t.hand ? ' (by hand)' : ''}</span>
          </div>
        ))}
      </div>

      {editing && (
        <div className="pp-manual">
          <label><span>New business p.a. ($)</span>
            <input inputMode="decimal" value={f.nb} placeholder="from checklist" onChange={(e) => setF({ ...f, nb: e.target.value })} /></label>
          <label><span>Transferred p.a. ($)</span>
            <input inputMode="decimal" value={f.tr} placeholder="from checklist" onChange={(e) => setF({ ...f, tr: e.target.value })} /></label>
          <label><span>Upfront commission ($)</span>
            <input inputMode="decimal" value={f.up} placeholder="from checklist" onChange={(e) => setF({ ...f, up: e.target.value })} /></label>
          <button className="btn primary sm" onClick={saveManual}>Save</button>
          <span className="faint small">Leave blank to use the Risk Checklist figure.</span>
        </div>
      )}

      <div className="pp-source small faint">
        {!ck && (linked ? 'Not read yet.' : 'Link the SharePoint folder (Details) to read the Risk Checklist.')}
        {ck && ck.status === 'ok' && <>From <strong>{ck.file_name}</strong> · read {relative(ck.synced_at)}</>}
        {ck && ck.status !== 'ok' && <>{ck.message}{ck.synced_at ? ` · checked ${relative(ck.synced_at)}` : ''}</>}
      </div>

      {ck?.warnings?.length > 0 && (
        <div className="legacy-flag" style={{ margin: '8px 0' }}>
          <strong>Check the checklist:</strong>
          <ul className="pp-warn">{ck.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}

      <TransferRegister contactId={c.id} rows={register} onChanged={onChanged} />

      {people.map((p, i) => (
        <div key={i} className="pp-person">
          <div className="pp-person-head">
            <strong>{p.name || `Life insured ${i + 1}`}</strong>
            <span className="faint small">
              {[p.dob && `DOB ${p.dob}`, p.age && `Age NB ${p.age}`, p.occupation, p.category,
                p.paraplanner && `Paraplanner ${p.paraplanner}`, p.proposalLodged && `Lodged ${p.proposalLodged}`]
                .filter(Boolean).join(' · ')}
            </span>
          </div>

          {p.policies.map((pol, j) => (
            <div key={j} className={`pp-policy k-${pol.kind}`}>
              <div className="pp-policy-head">
                <span className={`badge ${pol.kind === 'new' ? 'green' : pol.kind === 'transfer' ? 'blue' : ''}`}>{KIND_LABEL[pol.kind]}</span>
                <strong>{pol.insurer}</strong> <span>{pol.product}</span>
                <span className="spacer" />
                <strong>{aud(pol.premium)} {pol.frequency}</strong>
                {pol.annualPremium != null && <span className="faint small"> = {aud(pol.annualPremium)} p.a.</span>}
              </div>
              <dl className="pp-grid">
                {[['Policy no.', pol.policyNumber], ['Owner', pol.owner], ['Start', pol.startDate], ['Paid by', pol.paidBy],
                  ['Policy fee', pol.policyFee], ['Commission', [pol.commissionRate, pol.commission].filter(Boolean).join(' · ')],
                  ['Issue status', pol.issueStatus], ['Options', pol.policyOptions]]
                  .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
              {pol.cover.length > 0 && (
                <table className="tbl pp-cover">
                  <thead><tr><th>Cover</th><th>Amount</th><th>Premium</th><th>Structure</th><th>Details</th></tr></thead>
                  <tbody>
                    {pol.cover.map((cv, k) => (
                      <tr key={k}><td>{cv.type}</td><td>{cv.amount}</td><td>{cv.premium}</td><td>{cv.structure}</td><td>{cv.details}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}

          {p.replacements.length > 0 && (
            <div className="pp-sub">
              <div className="pp-sub-head">Being replaced or reduced</div>
              <table className="tbl pp-cover">
                <thead><tr><th>Insurer</th><th>Type</th><th>Policy no.</th><th>Premium</th><th>Replaced by</th><th>Under advice</th></tr></thead>
                <tbody>
                  {p.replacements.map((r, k) => (
                    <tr key={k}><td>{r.insurer}</td><td>{r.type}</td><td>{r.policyNumber}</td>
                      <td>{r.premiumText}{r.annualPremium != null ? ` (${aud(r.annualPremium)} p.a.)` : ''}</td>
                      <td>{r.replacedBy}</td><td>{r.underAdvice}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {Object.keys(p.compliance || {}).length > 0 && (
            <div className="pp-sub">
              <div className="pp-sub-head">Compliance</div>
              <dl className="pp-grid">
                {Object.entries(p.compliance).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
            </div>
          )}
          {p.notes && <div className="pp-sub"><div className="pp-sub-head">Notes</div><div className="small">{p.notes}</div></div>}
        </div>
      ))}
    </div>
  );
}

const BLANK = {
  life_insured: '', insurer: '', cover_type: '', policy_number: '', premium: '', frequency: 'Yearly',
  commission_estimate: '', brokerage: '22%', referral: '', submitted: '', completed: '',
};

/**
 * Transferred policies: existing cover whose servicing moves to Legacy, as on
 * the firm's submission register. When there are rows here they set the
 * client's transferred premium.
 */
function TransferRegister({ contactId, rows, onChanged }) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState(BLANK);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    try {
      await api.post(`/crm/contacts/${contactId}/transfers`, f);
      setF(BLANK);
      setAdding(false);
      await onChanged();
      toast('Transferred policy saved', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const remove = async (t) => {
    if (!window.confirm(`Remove policy ${t.policy_number} from the transfer register?`)) return;
    try {
      await api.del(`/crm/transfers/${t.id}`);
      await onChanged();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return (
    <div className="pp-person">
      <div className="pp-person-head">
        <strong>Transferred policies</strong>
        <span className="faint small">servicing register</span>
        <span className="spacer" style={{ flex: 1 }} />
        <button className="btn sm ghost" onClick={() => setAdding((v) => !v)}>{adding ? 'Cancel' : '+ Add policy'}</button>
      </div>
      {!rows.length && !adding && <div className="faint small">None recorded. Add any policy whose servicing is moving to Legacy.</div>}
      {rows.length > 0 && (
        <table className="tbl pp-cover">
          <thead>
            <tr><th>Life insured</th><th>Insurer</th><th>Cover</th><th>Policy no.</th><th>Premium</th><th>p.a.</th>
              <th>Brokerage est.</th><th>Referral</th><th>Submitted</th><th>Completed</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} title={t.notes || ''}>
                <td>{t.life_insured}</td><td>{t.insurer}</td><td>{t.cover_type}</td><td>{t.policy_number}</td>
                <td>{aud(t.premium)} {t.frequency || ''}</td><td>{aud(t.annual_premium)}</td>
                <td>{t.commission_estimate != null ? `${aud(t.commission_estimate)}${t.brokerage ? ` (${t.brokerage})` : ''}` : ''}</td>
                <td>{t.referral}</td>
                <td>{t.submitted ? new Date(`${String(t.submitted).slice(0, 10)}T00:00:00`).toLocaleDateString('en-AU') : ''}</td>
                <td>{t.completed || <span className="crm-warn">Not yet</span>}</td>
                <td><button className="link-btn" onClick={() => remove(t)} title="Remove">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.some((t) => t.notes) && (
        <ul className="pp-warn small">{rows.filter((t) => t.notes).map((t) => <li key={t.id}>{t.policy_number}: {t.notes}</li>)}</ul>
      )}
      {adding && (
        <div className="pp-manual">
          {[['life_insured', 'Life insured'], ['insurer', 'Insurer'], ['cover_type', 'Cover'], ['policy_number', 'Policy no.'],
            ['premium', 'Premium ($)'], ['commission_estimate', 'Brokerage est. ($)'], ['brokerage', 'Brokerage %'],
            ['referral', 'Referral'], ['completed', 'Completed']].map(([k, l]) => (
            <label key={k}><span>{l}</span><input value={f[k]} onChange={set(k)} /></label>
          ))}
          <label><span>Frequency</span>
            <select value={f.frequency} onChange={set('frequency')}>
              {['Yearly', 'Monthly', 'Fortnightly', 'Quarterly', 'Half-yearly'].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label><span>Submitted</span><input type="date" value={f.submitted} onChange={set('submitted')} /></label>
          <button className="btn primary sm" disabled={!f.policy_number.trim()} onClick={save}>Save</button>
        </div>
      )}
    </div>
  );
}
