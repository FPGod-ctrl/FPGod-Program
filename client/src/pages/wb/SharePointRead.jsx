import { useEffect, useRef } from 'react';
import { api } from '../../api/client.js';
import MarkdownView from '../../components/ui/MarkdownView.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { RunLog, useRun } from './parts.jsx';

/**
 * The client's SharePoint file, read only on Tristan's command ("read <name>"
 * or the button here). What was read is used by the notes and fact find until
 * he clears it.
 */
export default function SharePointRead({ wb, autoRun, onDone, onChanged }) {
  const job = useRun();
  const toast = useToast();
  const started = useRef(false);

  const read = async () => {
    const r = await job.run(`/workbench/cases/${wb.id}/read-sharepoint`, {});
    if (r) { toast('SharePoint file read', 'success'); onChanged(); }
  };

  useEffect(() => {
    if (autoRun && wb.sharepoint_folder && !started.current) {
      started.current = true;
      onDone?.();
      read();
    }
  }, [autoRun]); // eslint-disable-line react-hooks/exhaustive-deps

  const forget = async () => {
    if (!window.confirm('Forget what was read? The notes and fact find go back to the transcript only.')) return;
    await api.del(`/workbench/cases/${wb.id}/read-sharepoint`).catch((e) => toast(e.message, 'error'));
    onChanged();
  };

  if (!wb.sharepoint_folder) return null;
  return (
    <div className="card card-pad">
      <div className="row between" style={{ marginBottom: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>📖 SharePoint file</h3>
          <div className="small faint">
            {wb.sharepoint_read_at
              ? `Read ${new Date(wb.sharepoint_read_at).toLocaleString('en-AU')}. The notes and fact find use it.`
              : 'Not read. It is only read when you ask.'}
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {wb.sharepoint_read_at && <button className="btn sm ghost" onClick={forget}>Forget</button>}
          <button className="btn sm primary" disabled={job.busy} onClick={read}>
            {job.busy ? 'Reading…' : wb.sharepoint_read_at ? '↻ Read again' : '📖 Read their file'}
          </button>
        </div>
      </div>
      <RunLog job={job} />
      {wb.sharepoint_summary && <MarkdownView>{wb.sharepoint_summary}</MarkdownView>}
      {wb.sharepoint_files?.length > 0 && (
        <div className="small faint" style={{ marginTop: 8 }}>Read: {wb.sharepoint_files.join(' · ')}</div>
      )}
    </div>
  );
}
