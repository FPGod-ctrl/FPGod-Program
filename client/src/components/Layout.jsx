import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { api } from '../api/client.js';
import { useCrmMeta } from '../lib/crm.js';

const NAV = [
  { section: 'Workbench' },
  { to: '/', label: 'Clients', icon: '👥', end: true },
  { to: '/?new=1', label: 'New client', icon: '＋', plain: true },
  { section: 'CRM' },
  { to: '/crm/summary', label: 'Summary', icon: '📊' },
  { to: '/crm?view=pipeline', label: 'Pipeline board', icon: '🤝' },
  { to: '/crm', label: 'All contacts', icon: '📇', end: true },
  { stages: true },
  { section: 'Claude' },
  { to: '/claude', label: 'Claude Live', icon: '✻' },
  { section: 'More' },
  { to: '/archive', label: 'Archive', icon: '🗄️' },
  { to: '/settings', label: 'Settings', icon: '⚙️' },
];

function Sidebar({ meta, theme, onToggleTheme }) {
  const crmMeta = useCrmMeta();
  // One page per pipeline stage, numbered as on the board.
  const stageLinks = (crmMeta?.stages || []).filter((s) => s.open).map((s, i) => ({
    to: `/crm/stage/${s.key}`, label: `${i + 1}. ${s.label}`, icon: '', sub: true,
  }));
  const items = NAV.flatMap((item) => (item.stages ? stageLinks : [item]));
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-logo">L</div>
        <div>
          <div className="brand-name">Legacy Risk Advice</div>
          <div className="brand-sub">SOA Workbench</div>
        </div>
      </div>
      <nav className="nav">
        {items.map((item, i) =>
          item.section ? (
            <div key={`s-${i}`} className="nav-section">{item.section}</div>
          ) : (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${item.sub ? 'nav-sub' : ''} ${isActive && !item.plain ? 'active' : ''}`}
            >
              <span className="nav-ico">{item.icon}</span>
              {item.label}
            </NavLink>
          )
        )}
      </nav>
      <div className="sidebar-foot">
        <button className="theme-toggle" onClick={onToggleTheme} title="Switch theme">
          <span className="tt-ico">{theme === 'linen' ? '🌙' : '☀️'}</span>
          {theme === 'linen' ? 'Dark mode' : 'Light mode'}
        </button>
        <div className="ai-pill">
          <span className={`ai-dot ${meta?.aiEnabled ? 'on' : 'off'}`} />
          {meta ? (meta.aiEnabled ? `AI: ${meta.model}` : 'AI: stub mode') : 'AI: …'}
        </div>
        <div style={{ marginTop: 10 }}>v{meta?.version || '1.0.0'}</div>
      </div>
    </aside>
  );
}

export default function Layout() {
  const [meta, setMeta] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark');
  useEffect(() => { api.get('/meta').then(setMeta).catch(() => {}); }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === 'linen' ? 'dark' : 'linen'));
  return (
    <div className="app-shell">
      <Sidebar meta={meta} theme={theme} onToggleTheme={toggleTheme} />
      <div className="main">
        <Outlet context={{ meta }} />
      </div>
    </div>
  );
}
