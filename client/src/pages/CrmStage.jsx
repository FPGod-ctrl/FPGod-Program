import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import { Loading, Empty } from '../components/ui/Loading.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import { initials } from '../lib/format.js';
import { KIND_META, aud, dayShort, daysAgo, relative, tierOf, todayLocal, useCrmMeta } from '../lib/crm.js';
import TierBadge from '../components/crm/TierBadge.jsx';
import SearchBox from '../components/ui/SearchBox.jsx';
import { matchesSearch, contactSearchFields } from '../lib/search.js';

const SORTS = {
  waiting: { label: 'Longest in this stage', fn: (a, b) => new Date(a.crm_stage_changed_at || a.created_at) - new Date(b.crm_stage_changed_at || b.created_at) },
  premium: { label: 'Biggest new business', fn: (a, b) => (b.new_business_premium || 0) - (a.new_business_premium || 0) },
  quiet: { label: 'Longest without contact', fn: (a, b) => new Date(a.last_contact_at || 0) - new Date(b.last_contact_at || 0) },
  name: { label: 'Name', fn: (a, b) => a.display_name.localeCompare(b.display_name) },
};

/**
 * One pipeline stage as its own page: every client in it, what moves them on,
 * the premium sitting in the stage, and a one-click move to the next stage.
 */
export default function CrmStage() {
  const { stage: key } = useParams();
  const meta = useCrmMeta();
  const nav = useNavigate();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [sort, setSort] = useState('waiting');
  const [busy, setBusy] = useState('');
  // Kept while switching stage tabs, so the same name can be checked in each stage.
  const [q, setQ] = useState('');

  const load = useCallback(
    () => api.get('/crm/contacts').then((d) => { setData(d); setError(''); }).catch((err) => setError(err.message)),
    []
  );
  useEffect(() => { load(); }, [load]);

  const stages = useMemo(() => meta?.stages || [], [meta]);
  const open = stages.filter((s) => s.open);
  const stage = stages.find((s) => s.key === key);
  const idx = open.findIndex((s) => s.key === key);
  const next = idx >= 0 ? (open[idx + 1] || stages.find((s) => s.outcome === 'won')) : null;
  const prev = idx > 0 ? open[idx - 1] : null;

  const clients = useMemo(
    () => (data?.contacts || []).filter((c) => c.status !== 'archived' && c.crm_stage === key).sort(SORTS[sort].fn),
    [data, key, sort]
  );
  const shown = useMemo(() => clients.filter((c) => matchesSearch(q, contactSearchFields(c))), [clients, q]);
  // Where the searched-for clients sit in the other stages, so a miss here points somewhere.
  const elsewhere = useMemo(() => {
    if (!q.trim() || !data) return [];
    const n = {};
    data.contacts
      .filter((c) => c.status !== 'archived' && c.crm_stage && c.crm_stage !== key && matchesSearch(q, contactSearchFields(c)))
      .forEach((c) => { n[c.crm_stage] = (n[c.crm_stage] || 0) + 1; });
    return stages.filter((s) => n[s.key]).map((s) => ({ ...s, n: n[s.key] }));
  }, [data, q, key, stages]);
  const nb = clients.reduce((n, c) => n + (c.new_business_premium || 0), 0);
  const tr = clients.reduce((n, c) => n + (c.transferred_premium || 0), 0);
  const quiet = clients.filter((c) => c.attention.length).length;
  const today = todayLocal();

  const move = async (c, to) => {
    setBusy(c.id);
    try {
      await api.patch(`/crm/contacts/${c.id}`, { crm_stage: to });
      toast(`${c.display_name} → ${stages.find((s) => s.key === to)?.label}`, 'success');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  if (meta && !stage) {
    return (<><PageHeader title="CRM" /><div className="content"><Empty icon="🚫" title="No such stage">
      <Link to="/crm?view=pipeline">Back to the pipeline</Link></Empty></div></>);
  }

  return (
    <>
      <PageHeader
        title={stage ? `${idx >= 0 ? `${idx + 1}. ` : ''}${stage.label}` : 'CRM'}
        sub={stage?.exit ? `Moves on when: ${stage.exit}` : 'Off the board'}
        actions={<Link className="btn" to="/crm?view=pipeline">← Whole pipeline</Link>}
      />
      <div className="content crm-page">
        <nav className="stage-tabs" aria-label="Pipeline stages">
          {stages.map((s, i) => (
            <Link key={s.key} to={`/crm/stage/${s.key}`} className={`stage-tab ${s.key === key ? 'on' : ''} ${s.open ? '' : 'closed'}`}>
              {s.open ? `${i + 1}. ` : ''}{s.label}
              <span className="chip-n">{data?.summary?.byStage?.[s.key] ?? ''}</span>
            </Link>
          ))}
        </nav>

        {error && <div className="alert red">{error}</div>}
        {!data && !error && <Loading />}

        {data && (
          <>
            <div className="tasks-banner">
              <div className="tb-stats">
                <div className="tb-stat"><span className="tb-val">{clients.length}</span><span className="tb-label">Clients</span></div>
                <div className="tb-stat green"><span className="tb-val">{aud(nb)}</span><span className="tb-label">New business p.a.</span></div>
                <div className="tb-stat"><span className="tb-val">{aud(tr)}</span><span className="tb-label">Transferred p.a.</span></div>
                <div className={`tb-stat ${quiet ? 'amber' : ''}`}><span className="tb-val">{quiet}</span><span className="tb-label">Need attention</span></div>
              </div>
              <div className="tb-meta">
                <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
                  {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </div>
            </div>

            <div className="search-row">
              <SearchBox value={q} onChange={setQ} placeholder={`Search ${stage?.label || 'this stage'}: name, phone, email, task…`}
                count={shown.length} total={clients.length} />
              {elsewhere.length > 0 && (
                <span className="search-note">
                  Also in:{' '}
                  {elsewhere.map((s, i) => (
                    <span key={s.key}>{i > 0 && ', '}<Link to={`/crm/stage/${s.key}`}>{s.label} ({s.n})</Link></span>
                  ))}
                </span>
              )}
            </div>

            <div className="card">
              {!clients.length ? (
                <div className="empty"><p>No clients in {stage?.label || 'this stage'}.</p></div>
              ) : !shown.length ? (
                <div className="empty"><p>No one in {stage?.label || 'this stage'} matches “{q.trim()}”.</p></div>
              ) : (
                <div className="table-wrap">
                  <table className="tbl crm-table">
                    <thead>
                      <tr>
                        <th>Client</th>
                        <th>In stage</th>
                        <th className="num">New business p.a.</th>
                        <th className="num">Transferred p.a.</th>
                        <th>Last contact</th>
                        <th>Next task</th>
                        <th>Move</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((c) => {
                        const days = daysAgo(c.crm_stage_changed_at || c.created_at);
                        const overdue = c.next_task?.due && c.next_task.due < today;
                        return (
                          <tr key={c.id} className="clickable" onClick={() => nav(`/crm/${c.id}`)}>
                            <td>
                              <div className="row" style={{ gap: 12 }}>
                                <div className="avatar">{initials(c.first_name, c.last_name)}</div>
                                <div style={{ minWidth: 0 }}>
                                  <div className="t-strong">{c.display_name} <TierBadge tier={tierOf(meta, c.client_tier)} /></div>
                                  <div className="faint small">{[c.adviser, c.referral_source && `via ${c.referral_source}`].filter(Boolean).join(' · ')}</div>
                                  {c.attention.length > 0 && <div className="crm-warn">{c.attention.join(' · ')}</div>}
                                </div>
                              </div>
                            </td>
                            <td className={days >= (meta?.staleDays ?? 7) ? 'crm-overdue' : ''}>{days === 0 ? 'Today' : `${days}d`}</td>
                            <td className="num">{c.new_business_premium != null ? aud(c.new_business_premium) : <span className="faint">—</span>}</td>
                            <td className="num">{c.transferred_premium != null ? aud(c.transferred_premium) : <span className="faint">—</span>}</td>
                            <td>
                              {c.last_contact_at
                                ? <>{KIND_META[c.last_contact_kind]?.icon} {relative(c.last_contact_at)}</>
                                : <span className="faint">None logged</span>}
                            </td>
                            <td className="crm-next">
                              {c.next_task ? (
                                <>
                                  <div className="crm-next-task">{c.next_task.task}</div>
                                  {c.next_task.due && <div className={`small ${overdue ? 'crm-overdue' : 'faint'}`}>{overdue ? 'Overdue · ' : ''}{dayShort(c.next_task.due)}</div>}
                                </>
                              ) : <span className="faint">—</span>}
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                                {prev && (
                                  <button className="btn sm ghost" disabled={busy === c.id} title={`Back to ${prev.label}`} onClick={() => move(c, prev.key)}>←</button>
                                )}
                                {next && (
                                  <button className="btn sm primary" disabled={busy === c.id} title={`${stage.exit} → ${next.label}`} onClick={() => move(c, next.key)}>
                                    ✓ {stage.exit}
                                  </button>
                                )}
                                <select
                                  className="stage-select"
                                  value={c.crm_stage}
                                  disabled={busy === c.id}
                                  aria-label={`Stage for ${c.display_name}`}
                                  onChange={(e) => move(c, e.target.value)}
                                >
                                  {stages.map((s, i) => <option key={s.key} value={s.key}>{s.open ? `${i + 1}. ` : ''}{s.label}</option>)}
                                </select>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
