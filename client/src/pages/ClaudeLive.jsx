import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Markdown from 'react-markdown';
import { api } from '../api/client.js';
import '../styles/claude.css';

// Claude Live: this project's Claude Code chats (the VS Code panel), with full
// history, streamed live from the transcript files, plus a composer that sends
// into the chat through the Claude Code CLI.

const LIVE_MS = 15000;
const WORKING_MS = 120000;
const DAY = 86400000;

// ---- helpers ---------------------------------------------------------------

const base = (p = '') => String(p).split(/[\\/]/).filter(Boolean).pop() || p;
const tail = (p = '', n = 2) => String(p).split(/[\\/]/).filter(Boolean).slice(-n).join('/');

function ago(ts, now) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d}d ago`;
}
const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '');
const dayKey = (ts) => new Date(ts).toDateString();
const dayLabel = (ts, now) => {
  const k = dayKey(ts);
  if (k === dayKey(now)) return 'Today';
  if (k === dayKey(now - DAY)) return 'Yesterday';
  return new Date(ts).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
};
const fmtNum = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

function historyGroup(ts, now) {
  const t = new Date(ts).getTime();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  if (t >= t0) return 'Today';
  if (t >= t0 - DAY) return 'Yesterday';
  if (t >= t0 - 7 * DAY) return 'Previous 7 days';
  if (t >= t0 - 30 * DAY) return 'Previous 30 days';
  return new Date(ts).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
}

function toolLabel(name = '') {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (m) return `${m[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')}: ${m[2].replace(/_/g, ' ')}`;
  return name;
}

function toolSummary(name, input = {}) {
  if (name === 'Bash' || name === 'PowerShell') return input.description || String(input.command || '').split('\n')[0];
  if (input.file_path) return tail(input.file_path, 3);
  if (name === 'Grep') return `${input.pattern}${input.path ? `  in ${tail(input.path)}` : ''}`;
  if (name === 'Glob') return input.pattern;
  if (name === 'Agent' || name === 'Task') return input.description || input.prompt?.slice(0, 80);
  if (name === 'Skill') return input.skill;
  if (name === 'WebSearch' || name === 'ToolSearch') return input.query;
  if (name === 'Artifact') return [input.action || 'publish', input.file_path && base(input.file_path)].filter(Boolean).join(' · ');
  const first = Object.values(input).find((v) => typeof v === 'string');
  return first ? first.slice(0, 100) : '';
}

const md = { a: ({ node, ...p }) => <a {...p} target="_blank" rel="noreferrer" /> }; // eslint-disable-line no-unused-vars

// ---- chat pieces -----------------------------------------------------------

function ToolInput({ name, input }) {
  if (name === 'Bash' || name === 'PowerShell') return <pre className="cl-pre">{input.command}</pre>;
  if (name === 'Edit') {
    return (
      <pre className="cl-pre cl-diff">
        {String(input.old_string || '').split('\n').map((l, i) => <div key={`o${i}`} className="del">- {l}</div>)}
        {String(input.new_string || '').split('\n').map((l, i) => <div key={`n${i}`} className="add">+ {l}</div>)}
      </pre>
    );
  }
  if (name === 'Write') return <pre className="cl-pre">{String(input.content || '')}</pre>;
  return <pre className="cl-pre">{JSON.stringify(input, null, 2)}</pre>;
}

function ToolRow({ ev, result, live }) {
  const [open, setOpen] = useState(false);
  const status = result ? (result.isError ? 'err' : 'ok') : live ? 'run' : 'idle';
  return (
    <div className={`cl-tool ${open ? 'open' : ''}`}>
      <button className="cl-tool-line" onClick={() => setOpen((o) => !o)}>
        <span className={`cl-sdot ${status}`} />
        <span className="cl-tool-name">{toolLabel(ev.name)}</span>
        <span className="cl-tool-sum">{toolSummary(ev.name, ev.input)}</span>
        {ev.sidechain && <span className="cl-tag">subagent</span>}
        <span className="cl-caret">›</span>
      </button>
      {open && (
        <div className="cl-tool-detail">
          <div className="cl-io"><span className="cl-io-k">IN</span><ToolInput name={ev.name} input={ev.input || {}} /></div>
          {result && (
            <div className="cl-io">
              <span className={`cl-io-k ${result.isError ? 'err' : ''}`}>OUT</span>
              <pre className={`cl-pre ${result.isError ? 'err' : ''}`}>{result.text || '(no output)'}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Feed({ events, results, working, now }) {
  const rows = [];
  let lastDay = null;
  for (const ev of events) {
    if (ev.kind === 'tool_result' || ev.kind === 'title') continue;
    if (ev.ts && dayKey(ev.ts) !== lastDay) {
      lastDay = dayKey(ev.ts);
      rows.push({ kind: 'day', id: `day-${lastDay}`, text: dayLabel(ev.ts, now) });
    }
    const prev = rows[rows.length - 1];
    if (ev.kind === 'thinking' && prev?.kind === 'thinking') continue;
    if (ev.kind === 'divider' && prev?.kind === 'divider') continue;
    rows.push(ev);
  }

  return (
    <div className="cl-thread">
      {rows.map((ev, i) => {
        const key = `${ev.id || ev.kind}-${i}`;
        switch (ev.kind) {
          case 'day':
            return <div key={key} className="cl-day"><span>{ev.text}</span></div>;
          case 'divider':
            return <div key={key} className="cl-day cl-compact"><span>{ev.text}</span></div>;
          case 'note':
            return <div key={key} className="cl-note">{ev.text}</div>;
          case 'user':
          case 'queued':
            return (
              <div key={key} className={`cl-user ${ev.kind === 'queued' ? 'queued' : ''} ${ev.command ? 'command' : ''}`}>
                {ev.command ? <code>{ev.text}</code> : <Markdown components={md}>{ev.text}</Markdown>}
                <div className="cl-stamp">{ev.kind === 'queued' ? 'Sent while Claude was working · ' : ''}{clock(ev.ts)}</div>
              </div>
            );
          case 'assistant':
            return (
              <div key={key} className={`cl-ai ${ev.sidechain ? 'side' : ''}`}>
                {ev.sidechain && <span className="cl-tag">subagent</span>}
                <Markdown components={md}>{ev.text}</Markdown>
              </div>
            );
          case 'thinking':
            return <div key={key} className="cl-thinking">Thinking</div>;
          case 'tool_use':
            return <ToolRow key={key} ev={ev} result={results.get(ev.id)} live={!!working} />;
          default:
            return null;
        }
      })}
      {working && (
        <div className="cl-working">
          <span className="cl-spark">✻</span>
          <span className="cl-shimmer">{working === true ? 'Working' : working}</span>
        </div>
      )}
      {!rows.length && !working && <div className="cl-empty">Nothing in this chat yet.</div>}
    </div>
  );
}

// ---- history ---------------------------------------------------------------

function History({ sessions, err, activeId, onSelect, onNew, now }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = (sessions || []).filter((s) =>
    !q || `${s.title} ${s.lastPrompt || ''} ${s.firstPrompt || ''}`.toLowerCase().includes(q));
  const groups = [];
  for (const s of list) {
    const g = historyGroup(s.updatedAt, now);
    if (groups[groups.length - 1]?.label !== g) groups.push({ label: g, items: [] });
    groups[groups.length - 1].items.push(s);
  }
  return (
    <aside className="cl-history">
      <div className="cl-history-top">
        <div className="cl-brand"><span className="cl-spark">✻</span> Claude</div>
        <button className="cl-newbtn" onClick={onNew} title="New chat">＋</button>
      </div>
      <input className="cl-search" placeholder="Search history" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="cl-history-list">
        {err && <div className="cl-err">{err}</div>}
        {!sessions && !err && <div className="cl-muted-sm">Loading history…</div>}
        {sessions && !list.length && <div className="cl-muted-sm">No chats match.</div>}
        {groups.map((g) => (
          <div key={g.label} className="cl-group">
            <div className="cl-group-label">{g.label}</div>
            {g.items.map((s) => {
              const isLive = s.running || now - new Date(s.updatedAt).getTime() < LIVE_MS;
              return (
                <button key={s.id} className={`cl-hist ${s.id === activeId ? 'active' : ''}`} onClick={() => onSelect(s.id)} title={s.lastPrompt || s.title}>
                  <span className="cl-hist-title">{s.title}</span>
                  {isLive ? <span className="cl-live-dot" /> : <span className="cl-hist-time">{ago(s.updatedAt, now)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {sessions && <div className="cl-history-foot">{sessions.length} chats</div>}
    </aside>
  );
}

// ---- details drawer --------------------------------------------------------

function Details({ open, onClose, session, stats, now }) {
  const [copied, setCopied] = useState(false);
  if (!open) return null;
  const tools = Object.entries(stats.byTool).sort((a, b) => b[1] - a[1]);
  const max = tools[0]?.[1] || 1;
  const copy = () => navigator.clipboard?.writeText(`claude --resume ${session.id}`).then(() => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  });
  return (
    <>
      <div className="cl-scrim" onClick={onClose} />
      <aside className="cl-drawer">
        <div className="cl-drawer-head">
          <span>Chat details</span>
          <button onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="cl-stats">
          <div><b>{stats.msgs}</b><span>messages</span></div>
          <div><b>{stats.tools}</b><span>tool calls</span></div>
          <div><b>{stats.files.length}</b><span>files edited</span></div>
          <div><b>{fmtNum(stats.tokens)}</b><span>tokens out</span></div>
        </div>
        <dl className="cl-kv">
          <dt>Started</dt><dd>{stats.first ? `${dayLabel(stats.first, now)}, ${clock(stats.first)}` : '-'}</dd>
          <dt>Last activity</dt><dd>{ago(stats.last, now) || '-'}</dd>
          <dt>Model</dt><dd>{stats.model || '-'}</dd>
          {session.branch && (<><dt>Branch</dt><dd className="mono">{session.branch}</dd></>)}
          <dt>ID</dt><dd className="mono">{session.id}</dd>
        </dl>
        <button className="cl-btn" onClick={copy}>{copied ? 'Copied' : 'Copy resume command'}</button>

        <div className="cl-section">Tools used</div>
        {!tools.length && <div className="cl-muted-sm">None yet</div>}
        {tools.map(([name, n]) => (
          <div key={name} className="cl-bar">
            <span className="cl-bar-name">{toolLabel(name)}</span>
            <span className="cl-bar-n">{n}</span>
            <div className="cl-bar-track"><div style={{ width: `${(n / max) * 100}%` }} /></div>
          </div>
        ))}

        <div className="cl-section">Files edited</div>
        {!stats.files.length && <div className="cl-muted-sm">No edits</div>}
        <ul className="cl-files">
          {stats.files.map((f) => (
            <li key={f.path} title={f.path}>
              <span className="name">{base(f.path)}</span>
              <span className="dir">{tail(f.path, 3).split('/').slice(0, -1).join('/')}</span>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}

// ---- page ------------------------------------------------------------------

const SUGGESTIONS = [
  'What did we change in the app today?',
  'Summarise the open items in my CRM',
  'Run the server tests and tell me what fails',
  'What skills do we have for the SOA pipeline?',
];

const readPref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writePref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export default function ClaudeLive() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('s');
  const [sessions, setSessions] = useState(null);
  const [listErr, setListErr] = useState(null);
  const [events, setEvents] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [pulse, setPulse] = useState({ mtime: 0, running: false });
  const [conn, setConn] = useState('idle');
  const [now, setNow] = useState(Date.now());
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState('acceptEdits');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null);
  const [stick, setStick] = useState(true);
  const [showHistory, setShowHistory] = useState(() => readPref('cl.history', '1') === '1');
  const [showDetails, setShowDetails] = useState(false);
  const feedRef = useRef(null);
  const inputRef = useRef(null);

  const select = useCallback((id) => setParams(id ? { s: id } : { s: 'new' }), [setParams]);
  const toggleHistory = () => setShowHistory((v) => { writePref('cl.history', v ? '0' : '1'); return !v; });

  useEffect(() => {
    let alive = true;
    const load = () => api.get('/claude/sessions')
      .then((r) => { if (alive) { setSessions(r.sessions); setListErr(null); } })
      .catch((e) => alive && setListErr(e.message));
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  useEffect(() => {
    if (!selected && sessions?.length) setParams({ s: sessions[0].id }, { replace: true });
  }, [selected, sessions, setParams]);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setShowDetails(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeId = selected && selected !== 'new' ? selected : null;
  useEffect(() => {
    setEvents([]);
    setLoaded(false);
    setPulse({ mtime: 0, running: false });
    if (!activeId) { setConn('idle'); return undefined; }
    setConn('connecting');
    const es = new EventSource(`/api/claude/sessions/${activeId}/stream`);
    es.addEventListener('snapshot', (e) => { setEvents(JSON.parse(e.data).events); setLoaded(true); setConn('live'); setStick(true); });
    es.addEventListener('append', (e) => setEvents((prev) => prev.concat(JSON.parse(e.data).events)));
    es.addEventListener('pulse', (e) => setPulse(JSON.parse(e.data)));
    es.onerror = () => setConn('reconnecting');
    es.onopen = () => setConn('live');
    return () => es.close();
  }, [activeId]);

  useEffect(() => {
    const el = feedRef.current;
    if (el && stick) el.scrollTop = el.scrollHeight;
  }, [events, stick, sending]);
  const onScroll = () => {
    const el = feedRef.current;
    if (el) setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const results = useMemo(() => {
    const m = new Map();
    for (const e of events) if (e.kind === 'tool_result') m.set(e.toolId, e);
    return m;
  }, [events]);

  const stats = useMemo(() => {
    const byTool = {};
    const files = new Map();
    let tokens = 0; let msgs = 0; let model = null; let first = null; let last = null; let title = null;
    for (const e of events) {
      if (e.ts) { first = first || e.ts; last = e.ts; }
      if (e.kind === 'title') title = e.title;
      if (e.kind === 'tool_use') {
        byTool[e.name] = (byTool[e.name] || 0) + 1;
        const fp = e.input?.file_path;
        if (fp && ['Edit', 'Write', 'NotebookEdit'].includes(e.name)) { files.delete(fp); files.set(fp, { path: fp }); }
      }
      if (e.kind === 'assistant' || e.kind === 'user' || e.kind === 'queued') msgs += 1;
      if (e.model) model = e.model;
      if (e.usage) tokens += e.usage.out;
    }
    return {
      byTool, tokens, msgs, model, first, last, title,
      tools: Object.values(byTool).reduce((a, b) => a + b, 0),
      files: [...files.values()].reverse(),
    };
  }, [events]);

  const session = sessions?.find((s) => s.id === activeId);
  const lastKind = [...events].reverse().find((e) => e.kind !== 'title')?.kind;
  const fresh = pulse.mtime && now - pulse.mtime < WORKING_MS;
  const live = pulse.mtime && now - pulse.mtime < LIVE_MS;
  const midTurn = lastKind && lastKind !== 'assistant' && lastKind !== 'note';
  const busyElsewhere = !sending && !pulse.running && fresh && midTurn;
  const lastTool = [...events].reverse().find((e) => e.kind === 'tool_use');
  const working = sending || pulse.running || (fresh && midTurn)
    ? (lastTool && !results.get(lastTool.id) ? `Running ${toolLabel(lastTool.name)}` : true)
    : false;

  async function send(text) {
    const message = (text ?? draft).trim();
    if (!message || sending) return;
    setSending(true);
    setNotice(null);
    setDraft('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    setStick(true);
    try {
      const res = await fetch('/api/claude/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeId, message, mode }),
      });
      if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        try { msg = (await res.json())?.error?.message || msg; } catch { /* not JSON */ }
        throw new Error(msg);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if ((ev.type === 'init' || ev.type === 'done') && ev.sessionId && ev.sessionId !== activeId) select(ev.sessionId);
          if (ev.type === 'done' && ev.isError) setNotice({ tone: 'err', text: ev.result || 'Claude stopped with an error' });
          if (ev.type === 'error') setNotice({ tone: 'err', text: ev.message });
        }
      }
    } catch (e) {
      setNotice({ tone: 'err', text: e.message });
      setDraft(message);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const title = stats.title || session?.title || (activeId ? '' : 'New chat');
  const status = !activeId ? null : working ? 'Working' : live ? 'Live' : conn === 'reconnecting' ? 'Reconnecting' : null;

  return (
    <div className={`cl-page ${showHistory ? '' : 'no-history'}`}>
      {showHistory && (
        <History sessions={sessions} err={listErr} activeId={activeId} onSelect={select} onNew={() => select(null)} now={now} />
      )}

      <section className="cl-main">
        <header className="cl-header">
          <button className="cl-iconbtn" onClick={toggleHistory} title={showHistory ? 'Hide history' : 'Show history'}>☰</button>
          <div className="cl-title">{title}</div>
          {status && <span className={`cl-status ${status.toLowerCase()}`}><span />{status}</span>}
          <div className="cl-header-right">
            {activeId && <span className="cl-muted-sm cl-hide-sm">{stats.msgs} messages · {stats.tools} tool calls</span>}
            {!showHistory && <button className="cl-iconbtn" onClick={() => select(null)} title="New chat">＋</button>}
            {activeId && <button className="cl-iconbtn" onClick={() => setShowDetails(true)} title="Chat details">ⓘ</button>}
          </div>
        </header>

        <div className="cl-scroll" ref={feedRef} onScroll={onScroll}>
          {activeId ? (
            loaded ? <Feed events={events} results={results} working={working} now={now} /> : <div className="cl-empty">Loading chat…</div>
          ) : (
            <div className="cl-welcome">
              <div className="cl-welcome-mark">✻</div>
              <h2>How can I help?</h2>
              <p>Starts a new Claude Code chat in this project. It also shows in VS Code under past conversations.</p>
              <div className="cl-chips">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)} disabled={sending}>{s}</button>)}
              </div>
            </div>
          )}
        </div>

        {!stick && activeId && <button className="cl-jump" onClick={() => setStick(true)}>↓</button>}

        <div className="cl-composer-wrap">
          {notice && <div className={`cl-notice ${notice.tone}`}>{notice.text}<button onClick={() => setNotice(null)}>×</button></div>}
          {busyElsewhere && <div className="cl-notice warn">Claude is mid-turn in VS Code. Wait for it to finish before sending here.</div>}
          <div className={`cl-composer ${sending ? 'sending' : ''}`}>
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              placeholder={activeId ? 'Reply to Claude…' : 'Ask Claude anything…'}
              onChange={(e) => {
                setDraft(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 240)}px`;
              }}
              onKeyDown={onKey}
              disabled={sending}
            />
            <div className="cl-composer-row">
              <select value={mode} onChange={(e) => setMode(e.target.value)} title="Permission mode for this message">
                <option value="acceptEdits">Accept edits</option>
                <option value="default">Ask before acting</option>
                <option value="plan">Plan mode</option>
              </select>
              <button className="cl-send" onClick={() => send()} disabled={sending || !draft.trim() || busyElsewhere} aria-label="Send">
                {sending ? <span className="cl-spin" /> : '↑'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {activeId && (
        <Details open={showDetails} onClose={() => setShowDetails(false)} session={session || { id: activeId }} stats={stats} now={now} />
      )}
    </div>
  );
}
