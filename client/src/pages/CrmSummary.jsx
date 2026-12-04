import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import { Loading } from '../components/ui/Loading.jsx';
import { aud, daysAgo, stageTone, useCrmMeta } from '../lib/crm.js';
import ActivityFeed from '../components/crm/ActivityFeed.jsx';
import SearchBox from '../components/ui/SearchBox.jsx';
import { matchesSearch, contactSearchFields } from '../lib/search.js';

const sum = (xs, k) => xs.reduce((n, c) => n + (c[k] || 0), 0);

/**
 * The CRM at a glance: the five stages as a funnel with the premium in each,
 * what has been written, who needs attention, who has waited longest, and
 * checklists that need a second look.
 */
export default function CrmSummary() {
  const meta = useCrmMeta();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    api.get('/crm/contacts').then(setData).catch((err) => setError(err.message));
  }, []);

  const stages = useMemo(() => meta?.stages || [], [meta]);
  const live = useMemo(() => (data?.contacts || []).filter((c) => c.status !== 'archived'), [data]);
  const found = useMemo(
    () => (q.trim() ? live.filter((c) => matchesSearch(q, contactSearchFields(c))).sort((a, b) => a.display_name.localeCompare(b.display_name)) : []),
    [live, q]
  );
  const openKeys = new Set(stages.filter((s) => s.open).map((s) => s.key));
  const pipeline = live.filter((c) => openKeys.has(c.crm_stage));
  const attention = live.filter((c) => c.attention.length).sort((a, b) => b.attention.length - a.attention.length);
  const flagged = live.filter((c) => c.checklist_warnings > 0);
  const noFigures = pipeline.filter((c) => c.new_business_premium == null && c.transferred_premium == null);
  const waiting = [...pipeline]
    .sort((a, b) => new Date(a.crm_stage_changed_at || a.created_at) - new Date(b.crm_stage_changed_at || b.created_at))
    .slice(0, 6);

  const rows = stages.map((s, i) => {
    const cs = live.filter((c) => c.crm_stage === s.key);
    const days = cs.map((c) => daysAgo(c.crm_stage_changed_at || c.created_at)).filter((d) => d != null);
    return {
      ...s, n: i + 1, count: cs.length,
      nb: sum(cs, 'new_business_premium'), tr: sum(cs, 'transferred_premium'),
      avgDays: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
    };
  });
  const maxCount = Math.max(1, ...rows.map((r) => r.count));

  // SOA + implementation only; "all stages" is everything except not proceeding.
  const committed = live.filter((c) => ['advice_docs', 'implementation'].includes(c.crm_stage));
  const allStages = live.filter((c) => c.crm_stage !== 'not_proceeding');
  const tiles = [
    { label: 'Clients in the tracker', value: live.length },
    { label: `New business p.a. (SOA + implementation, ${committed.length} clients)`, value: aud(sum(committed, 'new_business_premium')), tone: 'green' },
    { label: 'New business p.a. (all stages)', value: aud(sum(allStages, 'new_business_premium')) },
    { label: 'Transferred p.a. (SOA + implementation)', value: aud(sum(committed, 'transferred_premium')) },
    { label: 'Transferred p.a. (all stages)', value: aud(sum(allStages, 'transferred_premium')) },
    { label: 'Need attention', value: attention.length, tone: attention.length ? 'amber' : '' },
  ];

  return (
    <>
      <PageHeader
        title="CRM summary"
        sub="Where every client is up to, and the premium at each stage"
        actions={<>
          <Link className="btn" to="/crm?view=pipeline">Pipeline board</Link>
          <Link className="btn" to="/crm">All contacts</Link>
        </>}
      />
      <div className="content crm-page">
        {error && <div className="alert red">{error}</div>}
        {!data && !error && <Loading />}
        {data && (
          <>
            <div className="search-row">
              <SearchBox value={q} onChange={setQ} placeholder="Find a client: name, phone, email, referrer, task…"
                count={found.length} total={live.length} />
            </div>
            {q.trim() && (
              <div className="card card-pad sum-card">
                <h3>Search results <span className="chip-n">{found.length}</span></h3>
                {!found.length ? <p className="faint">No client matches “{q.trim()}”.</p> : (
                  <ul className="sum-list">
                    {found.slice(0, 50).map((c) => {
                      const s = stages.find((x) => x.key === c.crm_stage);
                      return (
                        <li key={c.id}>
                          <Link to={`/crm/${c.id}`} className="t-strong">{c.display_name}</Link>
                          <span className="faint small">
                            {' · '}{s ? <Link to={`/crm/stage/${s.key}`}>{s.label}</Link> : 'Not in the pipeline'}
                            {c.new_business_premium != null && ` · New ${aud(c.new_business_premium)}`}
                            {c.transferred_premium != null && ` · Transfer ${aud(c.transferred_premium)}`}
                          </span>
                          {c.next_task && <div className="faint small">Next: {c.next_task.task}</div>}
                          {c.attention.length > 0 && <div className="crm-warn">{c.attention.join(' · ')}</div>}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {found.length > 50 && <p className="faint small">Showing the first 50. Keep typing to narrow it down.</p>}
              </div>
            )}

            <div className="tasks-banner">
              <div className="tb-stats">
                {tiles.map((t) => (
                  <div key={t.label} className={`tb-stat ${t.tone || ''}`}>
                    <span className="tb-val">{t.value}</span>
                    <span className="tb-label">{t.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card card-pad sum-card">
              <h3>By stage</h3>
              <table className="tbl sum-funnel">
                <thead>
                  <tr>
                    <th>Stage</th><th>Moves on when</th><th style={{ width: '28%' }}>Clients</th>
                    <th className="num">New business p.a.</th><th className="num">Transferred p.a.</th><th className="num">Avg days in stage</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={r.open ? '' : 'sum-closed'}>
                      <td><Link to={`/crm/stage/${r.key}`} className="t-strong">{r.open ? `${r.n}. ` : ''}{r.label}</Link></td>
                      <td className="faint small">{r.exit || ''}</td>
                      <td>
                        <div className="sum-bar-wrap">
                          <div className={`sum-bar tone-${stageTone(r.key) || 'none'}`} style={{ width: `${(r.count / maxCount) * 100}%` }} />
                          <span className="sum-bar-n">{r.count}</span>
                        </div>
                      </td>
                      <td className="num">{r.nb ? aud(r.nb) : <span className="faint">—</span>}</td>
                      <td className="num">{r.tr ? aud(r.tr) : <span className="faint">—</span>}</td>
                      <td className={`num ${r.open && r.avgDays >= (meta?.staleDays ?? 7) ? 'crm-overdue' : ''}`}>{r.avgDays ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="sum-grid">
              <div className="card card-pad sum-card">
                <h3>Needs attention <span className="chip-n">{attention.length}</span></h3>
                {!attention.length ? <p className="faint">Nothing overdue.</p> : (
                  <ul className="sum-list">
                    {attention.map((c) => (
                      <li key={c.id}>
                        <Link to={`/crm/${c.id}`} className="t-strong">{c.display_name}</Link>
                        <span className="faint small"> · {stages.find((s) => s.key === c.crm_stage)?.label}</span>
                        <div className="crm-warn">{c.attention.join(' · ')}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card card-pad sum-card">
                <h3>Waiting longest</h3>
                <ul className="sum-list">
                  {waiting.map((c) => {
                    const s = stages.find((x) => x.key === c.crm_stage);
                    return (
                      <li key={c.id}>
                        <Link to={`/crm/${c.id}`} className="t-strong">{c.display_name}</Link>
                        <span className="faint small"> · {daysAgo(c.crm_stage_changed_at || c.created_at)} days in {s?.label}</span>
                        {s?.exit && <div className="faint small">Waiting on: {s.exit.toLowerCase()}</div>}
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="card card-pad sum-card">
                <h3>Checklists to check <span className="chip-n">{flagged.length + noFigures.length}</span></h3>
                {!flagged.length && !noFigures.length ? <p className="faint">Every checklist read cleanly.</p> : (
                  <ul className="sum-list">
                    {flagged.map((c) => (
                      <li key={c.id}>
                        <Link to={`/crm/${c.id}`} className="t-strong">{c.display_name}</Link>
                        <div className="crm-warn">{c.checklist_warnings} {c.checklist_warnings === 1 ? 'item' : 'items'} on the Risk Checklist to confirm</div>
                      </li>
                    ))}
                    {noFigures.map((c) => (
                      <li key={c.id}>
                        <Link to={`/crm/${c.id}`} className="t-strong">{c.display_name}</Link>
                        <div className="faint small">No premium figures yet: no Risk Checklist, or none entered by hand</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="card card-pad sum-card">
              <h3>Recent activity</h3>
              <ActivityFeed />
            </div>
          </>
        )}
      </div>
    </>
  );
}
