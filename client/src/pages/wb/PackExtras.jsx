import { useState } from 'react';
import { RunLog, useRun } from './parts.jsx';
import { useToast } from '../../components/ui/Toast.jsx';

const fullNames = (wb) => [
  `${wb.first_name || ''} ${wb.last_name || ''}`.trim(),
  ...(wb.partner_first_name ? [`${wb.partner_first_name} ${wb.partner_last_name || wb.last_name || ''}`.trim()] : []),
];
const longDob = (ymd) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** Change of Servicing Rights: one per person per kept policy whose servicing moves to Legacy. */
function Cosr({ wb, onBuilt }) {
  const people = fullNames(wb);
  const dobFor = (name) => longDob(name === people[1] ? wb.partner_date_of_birth : wb.date_of_birth);
  const [f, setF] = useState({ person: people[0], insurer: '', policies: '', dob: dobFor(people[0]), address: (wb.address || '').toUpperCase() });
  const job = useRun();
  const toast = useToast();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pick = (e) => { const person = e.target.value; setF((x) => ({ ...x, person, dob: dobFor(person) || x.dob })); };

  const build = async () => {
    const r = await job.run(`/workbench/cases/${wb.id}/cosr`, f);
    if (r) {
      toast(`Change of Servicing Rights built for ${f.person}`, 'success');
      setF((x) => ({ ...x, insurer: '', policies: '' }));
      onBuilt();
    }
  };

  return (
    <div className="extra-doc">
      <div className="extra-head">
        <span className="extra-ico">🔁</span>
        <div>
          <div className="extra-title">Change of Servicing Rights</div>
          <div className="small muted">
            For an existing policy that is kept but moves to Legacy for servicing: one per person per policy. Filled from the
            house template (copied out of SharePoint, never rebuilt), dated today, PDF made. It is ticked into the pack below.
          </div>
        </div>
      </div>
      <div className="extra-form">
        <select value={f.person} onChange={pick}>{people.map((p) => <option key={p}>{p}</option>)}</select>
        <input placeholder="Insurer (e.g. TAL)" value={f.insurer} onChange={set('insurer')} />
        <input placeholder="Policy number(s), comma separated" value={f.policies} onChange={set('policies')} />
        <input placeholder="Date of birth" value={f.dob} onChange={set('dob')} />
        <input placeholder="Address" value={f.address} onChange={set('address')} className="wide" />
        <button className="btn primary sm" disabled={job.busy || !f.insurer.trim() || !f.policies.trim()} onClick={build}>
          {job.busy ? 'Building…' : '✨ Generate'}
        </button>
      </div>
      <RunLog job={job} />
    </div>
  );
}

/**
 * Pack step, extra documents: the letters and summaries that belong in a pack
 * but are not plain copies of a firm document.
 */
export default function PackExtras({ wb, items, onBuilt }) {
  const toast = useToast();
  const letters = items.filter((i) => i.slot === 'letter');
  const cvcs = items.filter((i) => i.slot === 'final_summary' && i.cvc);
  const command = `do the CvC for ${wb.display_name}`;
  return (
    <div className="card card-pad">
      <h3 style={{ marginTop: 0 }}>Also for this step</h3>
      <div className="extra-grid">
        <div className="extra-doc">
          <div className="extra-head">
            <span className="extra-ico">✉️</span>
            <div>
              <div className="extra-title">Cancellation letters {letters.length > 0 && <span className="badge teal">{letters.length} found</span>}</div>
              <div className="small muted">
                The firm’s own letter, from the client folder. The pack copy is dated today and its “amend your records” line
                is changed to “please cancel”. Tick “several policies” in the list below when a letter covers more than one.
                {!letters.length && ' None found in the folder yet: file the firm letter, then Rescan. Letters are never written from scratch.'}
                {' '}A <strong>reduction</strong> takes the firm’s alteration letter instead, followed by the signed quote illustration.
              </div>
            </div>
          </div>
        </div>

        <div className="extra-doc">
          <div className="extra-head">
            <span className="extra-ico">📊</span>
            <div>
              <div className="extra-title">CvC / FINAL Insurance Summary {cvcs.length > 0 && <span className="badge green">{cvcs.length} found</span>}</div>
              <div className="small muted">
                Made with Claude from the client’s Insurance Cover Summary workbook. It maps each client’s sheet and checks the layout
                with you before export, so it isn’t a one-click button. Ask in Claude Code, then Rescan here; the finished
                summaries in Downloads are picked up and ticked.
              </div>
              <div className="row" style={{ marginTop: 8, gap: 8 }}>
                <code className="small">{command}</code>
                <button className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(command).then(() => toast('Copied', 'success'))}>Copy</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Cosr wb={wb} onBuilt={onBuilt} />
    </div>
  );
}
