import { useState } from 'react';
import { RunLog, useRun } from './parts.jsx';
import { reveal } from './wb.js';
import { useToast } from '../../components/ui/Toast.jsx';

/**
 * SOA step, extra document: the application details sheet. Everything needed
 * to key the insurer application, with the red "check before lodging" list.
 */
export default function AppDetails({ wb, onChanged }) {
  const job = useRun();
  const toast = useToast();
  const [lodging, setLodging] = useState('');
  const [result, setResult] = useState(null);

  const generate = async () => {
    const r = await job.run(`/workbench/cases/${wb.id}/application-details`, lodging ? { lodging } : {});
    if (r) { setResult(r); toast('Application details sheet saved to Downloads', 'success'); onChanged?.(); }
  };

  return (
    <div className="extra-doc">
      <div className="extra-head">
        <span className="extra-ico">📋</span>
        <div>
          <div className="extra-title">Application details sheet {wb.app_details_path && <span className="badge green">Built</span>}</div>
          <div className="small muted">
            One sheet to key the insurer application from, client{wb.partner_first_name ? 's side by side' : ''}, with the red
            “Check before lodging” list (birthday, quote age, occupation, missing facts, SOA vs quote, replaced cover).
            Reads the SOA, quotes and file notes from their SharePoint folder when you click Generate. Saved to Downloads, Word only.
          </div>
        </div>
      </div>
      <div className="row wrap" style={{ marginTop: 10 }}>
        <label className="small muted">Lodging date</label>
        <input type="date" value={lodging} onChange={(e) => setLodging(e.target.value)} style={{ width: 170 }} />
        <span className="small faint">{lodging ? '' : 'Blank = today + 7 days'}</span>
        <div className="spacer" />
        {wb.app_details_path && (
          <button className="btn sm" onClick={() => reveal(wb.id, { target: 'app-details' }).catch((e) => toast(e.message, 'error'))}>📂 Show</button>
        )}
        <button className="btn primary sm" disabled={job.busy} onClick={generate}>
          {job.busy ? 'Working…' : wb.app_details_path ? '↻ Generate again' : '✨ Generate'}
        </button>
      </div>
      <RunLog job={job} />
      {result && (
        <div style={{ marginTop: 8 }}>
          <div className="small"><strong>Saved:</strong> {result.path}</div>
          <div className="small" style={{ color: '#c00000', fontWeight: 650, marginTop: 6 }}>Check before lodging ({result.lodging})</div>
          <ul className="small" style={{ margin: '4px 0', paddingLeft: 18, color: '#c00000' }}>
            {(result.checks.length ? result.checks : ['No issues found.']).map((c, i) => <li key={i}>{c}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
