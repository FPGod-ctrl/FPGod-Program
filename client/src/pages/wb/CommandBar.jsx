import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../components/ui/Toast.jsx';

/**
 * The command box. "add <name>" adds a client from their SharePoint folder;
 * "read <name>" reads their SharePoint client file. SharePoint is touched only
 * when a command here is run.
 */
export default function CommandBar() {
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  const run = async (e) => {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { setRes(await api.post('/workbench/command', { text })); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };

  /** Add (or reuse) the client for a folder, then go to them. */
  const openFolder = async (f, read) => {
    setBusy(true);
    try {
      const c = f.caseId ? { id: f.caseId, existed: true } : await api.post('/workbench/cases/from-sharepoint', { folder: f.folder });
      if (!c.existed) toast(`${f.people.join(' & ') || f.folder} added from SharePoint`, 'success');
      navigate(`/case/${c.id}${read ? '?tab=files&read=1' : ''}`);
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  const close = () => { setRes(null); setText(''); };

  return (
    <div className="cmd">
      <form className="cmd-bar" onSubmit={run}>
        <span className="cmd-prompt">›</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Command: add Oakey  ·  read Kirsty Oakey"
          spellCheck={false}
        />
        <button className="btn primary sm" disabled={busy || !text.trim()}>{busy ? '…' : 'Run'}</button>
      </form>

      {res && (
        <div className="cmd-result card">
          <div className="row between" style={{ marginBottom: 8 }}>
            <strong>
              {res.kind === 'help' ? 'Commands'
                : res.kind === 'add' ? `Add “${res.name}” from SharePoint` : `Read “${res.name}”’s SharePoint file`}
            </strong>
            <button className="x-btn" onClick={close} aria-label="Close">×</button>
          </div>

          {res.kind === 'help' && (
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{res.help.map((h) => <li key={h}><code>{h}</code></li>)}</ul>
          )}

          {res.kind !== 'help' && !res.sharepointAvailable && (
            <div className="alert amber small">The SharePoint library isn’t synced to this computer.</div>
          )}

          {res.kind !== 'help' && res.sharepointAvailable && !res.folders.length && (
            <div className="small muted">
              No SharePoint client folder matches “{res.name}”. Try just the surname
              {res.kind === 'add' && <>, or add them as a <button className="btn ghost sm" onClick={() => navigate('/?new=1')}>new client</button></>}.
            </div>
          )}

          {res.folders?.length > 0 && (
            <div className="cmd-list">
              {res.folders.map((f) => (
                <div className="cmd-item" key={f.folder}>
                  <span>📁 <strong>{f.folder}</strong>{f.caseId && <span className="badge teal" style={{ marginLeft: 8 }}>Already a client</span>}</span>
                  <span className="spacer" />
                  {res.kind === 'add' ? (
                    <button className="btn sm primary" disabled={busy} onClick={() => openFolder(f, false)}>
                      {f.caseId ? 'Open' : '＋ Add client'}
                    </button>
                  ) : (
                    <button className="btn sm primary" disabled={busy} onClick={() => openFolder(f, true)}>
                      📖 {f.caseId ? 'Read file' : 'Add & read file'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {res.cases?.filter((c) => !res.folders?.some((f) => f.caseId === c.id)).map((c) => (
            <div className="cmd-item" key={c.id}>
              <span>👤 {c.display_name} <span className="small faint">{c.sharepoint_folder ? '' : '(no SharePoint folder linked)'}</span></span>
              <span className="spacer" />
              <button className="btn sm" onClick={() => navigate(`/case/${c.id}${res.kind === 'read' && c.sharepoint_folder ? '?tab=files&read=1' : ''}`)}>Open</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
