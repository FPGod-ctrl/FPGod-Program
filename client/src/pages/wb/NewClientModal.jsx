import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import Modal from '../../components/ui/Modal.jsx';
import { TextInput, Field } from '../../components/ui/Field.jsx';
import SharePointPicker from '../../components/crm/SharePointPicker.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { today } from './wb.js';
import PeopleFields, { peopleFrom, withoutPartner, toApi } from './PeopleFields.jsx';
import ClientCheck from './ClientCheck.jsx';

export default function NewClientModal({ defaultAdviser = '', onClose, onCreated }) {
  const [f, setF] = useState({
    ...peopleFrom(),
    adviser: defaultAdviser || '', referral_source: '',
    meeting_date: today(), sharepoint_folder: '', transcript: '',
  });
  const [couple, setCouple] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Existing-client check, as the names are typed. Folder names only.
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const folderTouched = useRef(false);
  const pf = couple ? f.partner_first_name : '';
  const pl = couple ? f.partner_last_name : '';
  useEffect(() => {
    if (!f.first_name.trim() || f.last_name.trim().length < 2) { setCheck(null); return undefined; }
    let live = true;
    setChecking(true);
    const t = setTimeout(() => {
      const qs = new URLSearchParams({ first_name: f.first_name, last_name: f.last_name, partner_first_name: pf, partner_last_name: pl });
      api.get(`/workbench/lookup?${qs}`)
        .then((r) => {
          if (!live) return;
          setCheck(r);
          // One folder naming them in full: link it, unless Tristan has chosen already.
          // A folder linked automatically for an earlier spelling drops off again.
          if (!folderTouched.current) {
            setF((x) => ({ ...x, sharepoint_folder: r.sharepoint?.suggested || '' }));
          }
        })
        .catch(() => live && setCheck(null))
        .finally(() => live && setChecking(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [f.first_name, f.last_name, pf, pl]);
  const linkFolder = (folder) => { folderTouched.current = true; setF((x) => ({ ...x, sharepoint_folder: folder })); };

  const save = async () => {
    if (!f.first_name.trim() || !f.last_name.trim()) { toast('First and last name are required', 'error'); return; }
    setBusy(true);
    try {
      const body = toApi(couple ? f : withoutPartner(f));
      const c = await api.post('/workbench/cases', body);
      toast(`${c.display_name} added`, 'success');
      onCreated(c);
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New client"
      wide
      onClose={onClose}
      footer={(
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Adding…' : 'Add client'}</button>
        </>
      )}
    >
      <PeopleFields f={f} setF={setF} couple={couple} setCouple={setCouple} autoFocus />
      <ClientCheck result={check} busy={checking} linked={f.sharepoint_folder} onLink={linkFolder} />
      <div className="form-grid">
        <TextInput label="Adviser" value={f.adviser} onChange={set('adviser')} />
        <TextInput label="Referred by" value={f.referral_source} onChange={set('referral_source')} />
        <TextInput label="Initial meeting date" type="date" value={f.meeting_date} onChange={set('meeting_date')} />
      </div>
      <Field label="SharePoint client folder" hint="Found automatically when the name matches one folder. Read only.">
        <SharePointPicker
          suggest={f.last_name}
          value={f.sharepoint_folder}
          onPick={linkFolder}
        />
      </Field>
      <Field label="Meeting transcript" hint="Optional now; you can paste it on the client page.">
        <textarea className="transcript-box" style={{ minHeight: 140 }} value={f.transcript} onChange={set('transcript')} placeholder="Paste the initial meeting transcript…" />
      </Field>
    </Modal>
  );
}
