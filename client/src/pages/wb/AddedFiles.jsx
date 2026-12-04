import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../components/ui/Toast.jsx';
import { FileRow } from './parts.jsx';

/**
 * Drag files into a client. They are saved to the case folder (never
 * SharePoint) and read by the notes, fact find, SOA Notes and SOA draft.
 */
export default function AddedFiles({ wb, onChanged }) {
  const [files, setFiles] = useState(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const toast = useToast();

  const load = () => api.get(`/workbench/cases/${wb.id}/added`).then(setFiles).catch(() => setFiles([]));
  useEffect(() => { load(); }, [wb.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (list) => {
    const picked = [...(list || [])];
    if (!picked.length) return;
    const form = new FormData();
    picked.forEach((f) => form.append('files', f));
    setBusy(true);
    try {
      const r = await api.upload(`/workbench/cases/${wb.id}/added`, form);
      setFiles(r.files);
      toast(`Added ${r.saved.length} file${r.saved.length > 1 ? 's' : ''}`, 'success');
      onChanged?.();
    } catch (err) {
      toast(err.message, 'error');
    }
    setBusy(false);
  };

  const remove = async (f) => {
    if (!window.confirm(`Remove ${f.name} from this client?`)) return;
    try { setFiles(await api.del(`/workbench/cases/${wb.id}/added/${encodeURIComponent(f.name)}`)); onChanged?.(); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="card card-pad">
      <div className="row between" style={{ marginBottom: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>Added files</h3>
          <div className="small faint">Read with the transcript for every document. Saved in the case folder, not SharePoint.</div>
        </div>
      </div>
      <div
        className={`dropzone wb-drop ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
      >
        <input ref={input} type="file" multiple hidden onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
        <div style={{ fontSize: 26 }}>📥</div>
        <div><strong>{busy ? 'Uploading…' : 'Drop files here'}</strong> or click to choose</div>
        <div className="small faint">Statements, policy schedules, medical letters, notes: PDF, Word, Excel, CSV, text, email, images</div>
      </div>
      {files?.length > 0 && (
        <div className="file-list" style={{ marginTop: 10 }}>
          {files.map((f) => (
            <FileRow
              key={f.name}
              caseId={wb.id}
              file={{ ...f, within: f.readable ? '' : 'Kept, but not read (images and emails are not read yet)' }}
              extra={<button className="btn sm ghost" title="Remove" onClick={() => remove(f)}>✕</button>}
            />
          ))}
        </div>
      )}
    </div>
  );
}
