import { useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../ui/Toast.jsx';
import SharePointPicker from './SharePointPicker.jsx';
import Modal from '../ui/Modal.jsx';

/**
 * Add a client from their SharePoint folder. The name comes from the folder;
 * premiums and details come from the Risk Checklist inside it. Read only.
 */
export default function FromSharePointModal({ meta, onClose, onCreated }) {
  const toast = useToast();
  const [folder, setFolder] = useState('');
  const [stage, setStage] = useState('initial_contact');
  const [busy, setBusy] = useState(false);
  const stages = meta?.stages || [];

  const add = async () => {
    setBusy(true);
    try {
      const c = await api.post('/crm/contacts/from-sharepoint', { folder, crm_stage: stage });
      const s = c.sync?.status;
      toast(s === 'ok' ? `${c.display_name} added, Risk Checklist read`
        : `${c.display_name} added${s === 'none' ? ' (no Risk Checklist yet)' : ''}`, 'success');
      onCreated(c);
    } catch (err) {
      const dupe = err.details?.existing?.[0];
      toast(dupe ? `Already in the CRM as ${dupe.display_name}` : err.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a client from SharePoint"
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!folder || busy} onClick={add}>
          {busy ? 'Reading SharePoint…' : 'Add client'}
        </button>
      </>}
    >
          <p className="small muted" style={{ marginTop: 0 }}>
            Pick their folder. The name is taken from the folder, and the latest Risk Checklist fills in
            new business and transferred premium, contact details, referrer, adviser and tier. SharePoint is only read.
          </p>
          <SharePointPicker value={folder} onPick={setFolder} />
          <label style={{ display: 'block', marginTop: 12 }}>
            <span className="small">Stage</span>
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              {stages.map((s, i) => <option key={s.key} value={s.key}>{s.open ? `${i + 1}. ` : ''}{s.label}</option>)}
            </select>
          </label>
    </Modal>
  );
}
