import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../api/client.js';
import '../styles/claude.css';

// Claude Live: a mirror of the VS Code Claude Code panel. Streams this
// project's chats live from the transcript files, with full history, and sends
// replies into the chat through the Claude Code CLI.

const LIVE_MS = 15000;
const WORKING_MS = 120000;
const DAY = 86400000;

// ---- helpers ---------------------------------------------------------------

const base = (p = '') => String(p).split(/[\\/]/).filter(Boolean).pop() || p;
const tail = (p = '', n = 2) => String(p).split(/[\\/]/).filter(Boolean).slice(-n).join('/');

function ago(ts, now) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
  if (s < 60) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '');
const dayStartOf = (t) => new Date(t).setHours(0, 0, 0, 0);
function dayLabel(ts, today) {
  const d = dayStartOf(ts);
  if (d === today) return 'Today';
  if (d === today - DAY) return 'Yesterday';
  return new Date(ts).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
}
const fmtNum = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

function historyGroup(ts, today) {
  const t = new Date(ts).getTime();
  if (t >= today) return 'Today';
  if (t >= today - DAY) return 'Yesterday';
  if (t >= today - 7 * DAY) return 'Previous 7 days';
  if (t >= today - 30 * DAY) return 'Previous 30 days';
  return new Date(ts).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
}

function toolLabel(name = '') {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (m) return `${m[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')} ${m[2].replace(/_/g, ' ')}`;
  return name;
}

function toolSummary(name, input = {}) {
  if (name === 'Bash' || name === 'PowerShell') return input.description || String(input.command || '').split('\n')[0];
  if (input.file_path) return tail(input.file_path, 3);
  if (name === 'Grep') return `"${input.pattern}"${input.path ? ` in ${tail(input.path)}` : ''}`;
  if (name === 'Glob') return input.pattern;
  if (name === 'Agent' || name === 'Task') return input.description || input.prompt?.slice(0, 80);
  if (name === 'Skill') return input.skill;
  if (name === 'WebSearch' || name === 'ToolSearch') return input.query;
  if (name === 'Artifact') return [input.action || 'publish', input.file_path && base(input.file_path)].filter(Boolean).join(' ');
  const first = Object.values(input).find((v) => typeof v === 'string');
  return first ? first.slice(0, 100) : '';
}

const lineCount = (s) => (s ? String(s).replace(/\n$/, '').split('\n').length : 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cleanTitle = (t = '') => String(t).replace(/^#+\s*/, '');
const isLong = (s) => lineCount(s) > 6 || String(s || '').length > 600;

const SHELL = new Set(['Bash', 'PowerShell']);
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const GFM = [remarkGfm];
const md = { a: ({ node, ...p }) => <a {...p} target="_blank" rel="noreferrer" /> }; // eslint-disable-line no-unused-vars

const MODES = [
  { key: 'acceptEdits', label: 'Edit automatically', icon: '⏵⏵' },
  { key: 'default', label: 'Ask before edits', icon: '✋' },
  { key: 'plan', label: 'Plan mode', icon: '⏸' },
];

// ---- timeline steps --------------------------------------------------------

function EditView({ name, input }) {
  if (name === 'Write') {
    return <pre className="vs-diff">{String(input.content || '').split('\n').map((l, i) => <div key={i} className="add">{l || ' '}</div>)}</pre>;
  }
  const pairs = name === 'MultiEdit' ? input.edits || [] : [input];
  return (
    <pre className="vs-diff">
      {pairs.map((p, k) => (
        <div key={k}>
          {String(p.old_string ?? '').split('\n').map((l, i) => <div key={`o${i}`} className="del">{l || ' '}</div>)}
          {String(p.new_string ?? p.new_source ?? '').split('\n').map((l, i) => <div key={`n${i}`} className="add">{l || ' '}</div>)}
        </div>
      ))}
    </pre>
  );
}

function ToolStep({ ev, result, live }) {
  const [open, setOpen] = useState(false);
  const status = result ? (result.isError ? 'err' : 'ok') : live ? 'run' : 'idle';
  const input = ev.input || {};
  const shell = SHELL.has(ev.name);
  const edit = EDITS.has(ev.name);
  const inline = shell || edit; // shown like the extension, without a click
  const showBox = inline || open;
  const out = result?.text || '';
  const clip = !open && (shell ? isLong(input.command) || isLong(out) : edit ? isLong(input.old_string) || isLong(input.new_string) || isLong(input.content) : false);
  const meta = result && !result.isError && !shell && !edit && out
    ? (ev.name === 'Read' ? plural(lineCount(out), 'line') : ['Grep', 'Glob'].includes(ev.name) ? plural(lineCount(out), 'result') : null)
    : null;

  return (
    <div className={`vs-step tool ${status}`}>
      <span className="vs-dot" />
      <button className="vs-tool-head" onClick={() => setOpen((o) => !o)}>
        <span className="vs-tool-name">{toolLabel(ev.name)}</span>
        <span className={`vs-tool-sum ${shell ? '' : 'mono'}`}>{toolSummary(ev.name, input)}</span>
        {meta && <span className="vs-tool-meta">{meta}</span>}
        {ev.sidechain && <span className="vs-tag">subagent</span>}
      </button>
      {showBox && (
        <div className={`vs-box ${clip ? 'clip' : ''}`} onClick={() => clip && setOpen(true)}>
          {edit ? (
            <div className="vs-box-full"><EditView name={ev.name} input={input} /></div>
          ) : (
            <div className="vs-row">
              <span className="vs-k">IN</span>
              <pre className="vs-v">{shell ? input.command : JSON.stringify(input, null, 2)}</pre>
            </div>
          )}
          {result && (!edit || result.isError) && (
            <div className="vs-row">
              <span className={`vs-k ${result.isError ? 'err' : ''}`}>OUT</span>
              <pre className={`vs-v ${result.isError ? 'err' : ''}`}>{out || '(no output)'}</pre>
            </div>
          )}
          {clip && <div className="vs-more">Show more</div>}
        </div>
      )}
    </div>
  );
}

function buildBlocks(events, today) {
  const blocks = [];
  let steps = null;
  let lastDay = null;
  const step = (s) => {
    if (!steps) { steps = { type: 'steps', items: [] }; blocks.push(steps); }
    const prev = steps.items[steps.items.length - 1];
    if (s.kind === 'thinking' && prev?.kind === 'thinking') return;
    steps.items.push(s);
  };
  for (const ev of events) {
    if (ev.kind === 'tool_result' || ev.kind === 'title') continue;
    if (ev.ts) {
      const d = dayStartOf(ev.ts);
      if (d !== lastDay) { lastDay = d; steps = null; blocks.push({ type: 'day', text: dayLabel(ev.ts, today) }); }
    }
    if (ev.kind === 'user' || ev.kind === 'queued') { steps = null; blocks.push({ type: 'user', ev }); continue; }
    if (ev.kind === 'divider') {
      if (blocks[blocks.length - 1]?.type !== 'divider') blocks.push({ type: 'divider', text: ev.text });
      steps = null;
      continue;
    }
    if (ev.kind === 'note') { steps = null; blocks.push({ type: 'note', text: ev.text }); continue; }
    step(ev);
  }
  return blocks;
}

const Thread = memo(function Thread({ events, results, working, today }) {
  const blocks = useMemo(() => buildBlocks(events, today), [events, today]);
  const last = blocks[blocks.length - 1];
  const workingStep = working && (
    <div className="vs-step working" key="working">
      <span className="vs-dot" />
      <span className="vs-shimmer">{working === true ? 'Working' : working}</span>
    </div>
  );

  return (
    <div className="vs-thread">
      {blocks.map((b, i) => {
        if (b.type === 'day') return <div key={i} className="vs-sep">{b.text}</div>;
        if (b.type === 'divider') return <div key={i} className="vs-sep accent">{b.text}</div>;
        if (b.type === 'note') return <div key={i} className="vs-note">{b.text}</div>;
        if (b.type === 'user') {
          const { ev } = b;
          return (
            <div key={i} className={`vs-user ${ev.kind === 'queued' ? 'queued' : ''}`}>
              {ev.command ? <code className="vs-cmd">{ev.text}</code> : <Markdown components={md} remarkPlugins={GFM}>{ev.text}</Markdown>}
              <span className="vs-user-time">{ev.kind === 'queued' ? 'Queued · ' : ''}{clock(ev.ts)}</span>
            </div>
          );
        }
        return (
          <div key={i} className="vs-steps">
            {b.items.map((ev, j) => {
              const key = `${ev.id || ev.kind}-${j}`;
              if (ev.kind === 'tool_use') return <ToolStep key={key} ev={ev} result={results.get(ev.id)} live={!!working} />;
              if (ev.kind === 'thinking') return <div key={key} className="vs-step thinking"><span className="vs-dot" /><span>Thinking</span></div>;
              return (
                <div key={key} className={`vs-step text ${ev.sidechain ? 'side' : ''}`}>
                  <span className="vs-dot" />
                  <div className="vs-md">
                    {ev.sidechain && <span className="vs-tag">subagent</span>}
                    <Markdown components={md} remarkPlugins={GFM}>{ev.text}</Markdown>
                  </div>
                </div>
              );
            })}
            {i === blocks.length - 1 && workingStep}
          </div>
        );
      })}
      {working && last?.type !== 'steps' && <div className="vs-steps">{workingStep}</div>}
      {!blocks.length && !working && <div className="vs-empty">Nothing in this chat yet.</div>}
    </div>
  );
});

// ---- side bar: past conversations -----------------------------------------

function SideBar({ sessions, err, activeId, onSelect, onNew, now, searchRef }) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState({});
  const today = dayStartOf(now);
  const q = query.trim().toLowerCase();
  const list = (sessions || []).filter((s) =>
    !q || `${s.title} ${s.lastPrompt || ''} ${s.firstPrompt || ''}`.toLowerCase().includes(q));
  const groups = [];
  for (const s of list) {
    const g = historyGroup(s.updatedAt, today);
    if (groups[groups.length - 1]?.label !== g) groups.push({ label: g, items: [] });
    groups[groups.length - 1].items.push(s);
  }
  return (
    <aside className="vs-sidebar">
      <div className="vs-pane-title">
        <span>Past conversations</span>
        <button className="vs-icon" onClick={onNew} title="New chat">＋</button>
      </div>
      <div className="vs-search-wrap">
        <input ref={searchRef} className="vs-input" placeholder="Search conversations" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="vs-tree">
        {err && <div className="vs-err">{err}</div>}
        {!sessions && !err && <div className="vs-faint-row">Loading…</div>}
        {sessions && !list.length && <div className="vs-faint-row">No conversations match</div>}
        {groups.map((g) => (
          <div key={g.label}>
            <button className="vs-tree-head" onClick={() => setCollapsed((c) => ({ ...c, [g.label]: !c[g.label] }))}>
              <span className={`vs-twisty ${collapsed[g.label] ? '' : 'open'}`}>›</span>
              {g.label}
              <span className="vs-badge">{g.items.length}</span>
            </button>
            {!collapsed[g.label] && g.items.map((s) => {
              const isLive = s.running || now - new Date(s.updatedAt).getTime() < LIVE_MS;
              return (
                <button key={s.id} className={`vs-tree-row ${s.id === activeId ? 'active' : ''}`} onClick={() => onSelect(s.id)} title={s.lastPrompt || s.title}>
                  <span className="vs-row-ico">✻</span>
                  <span className="vs-row-title">{cleanTitle(s.title)}</span>
                  {isLive ? <span className="vs-live-dot" /> : <span className="vs-row-time">{ago(s.updatedAt, now)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </aside>
  );
}

// ---- details drawer --------------------------------------------------------

function Details({ onClose, session, stats, now }) {
  const [copied, setCopied] = useState(false);
  const tools = Object.entries(stats.byTool).sort((a, b) => b[1] - a[1]);
  const max = tools[0]?.[1] || 1;
  const copy = () => navigator.clipboard?.writeText(`claude --resume ${session.id}`).then(() => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  });
  return (
    <>
      <div className="vs-scrim" onClick={onClose} />
      <aside className="vs-drawer">
        <div className="vs-pane-title"><span>Chat details</span><button className="vs-icon" onClick={onClose}>×</button></div>
        <div className="vs-drawer-body">
          <div className="vs-stats">
            <div><b>{stats.msgs}</b><span>messages</span></div>
            <div><b>{stats.tools}</b><span>tool calls</span></div>
            <div><b>{stats.files.length}</b><span>files edited</span></div>
            <div><b>{fmtNum(stats.tokens)}</b><span>tokens out</span></div>
          </div>
          <dl className="vs-kv">
            <dt>Started</dt><dd>{stats.first ? `${dayLabel(stats.first, dayStartOf(now))}, ${clock(stats.first)}` : '-'}</dd>
            <dt>Model</dt><dd>{stats.model || '-'}</dd>
            {session.branch && (<><dt>Branch</dt><dd className="mono">{session.branch}</dd></>)}
            <dt>Session</dt><dd className="mono">{session.id}</dd>
          </dl>
          <button className="vs-button secondary" onClick={copy}>{copied ? 'Copied' : 'Copy resume command'}</button>
          <div className="vs-section">Tools used</div>
          {!tools.length && <div className="vs-faint-row">None yet</div>}
          {tools.map(([name, n]) => (
            <div key={name} className="vs-bar">
              <span>{toolLabel(name)}</span><span className="n">{n}</span>
              <div className="track"><div style={{ width: `${(n / max) * 100}%` }} /></div>
            </div>
          ))}
          <div className="vs-section">Files edited</div>
          {!stats.files.length && <div className="vs-faint-row">No edits</div>}
          {stats.files.map((f) => (
            <div key={f.path} className="vs-file" title={f.path}>
              <span className="name">{base(f.path)}</span>
              <span className="dir">{tail(f.path, 3).split('/').slice(0, -1).join('/')}</span>
            </div>
          ))}
        </div>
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
  const [mode, setMode] = useState(() => readPref('cl.mode', 'acceptEdits'));
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null);
  const [stick, setStick] = useState(true);
  const [showSide, setShowSide] = useState(() => readPref('cl.history', '1') === '1');
  const [showDetails, setShowDetails] = useState(false);
  const feedRef = useRef(null);
  const inputRef = useRef(null);
  const searchRef = useRef(null);

  const select = useCallback((id) => setParams(id ? { s: id } : { s: 'new' }), [setParams]);
  const setSide = (v) => { setShowSide(v); writePref('cl.history', v ? '1' : '0'); };
  const cycleMode = () => setMode((m) => {
    const next = MODES[(MODES.findIndex((x) => x.key === m) + 1) % MODES.length].key;
    writePref('cl.mode', next);
    return next;
  });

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
  }, [events, stick, sending, loaded]);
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
        if (fp && EDITS.has(e.name)) { files.delete(fp); files.set(fp, { path: fp }); }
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
  const fresh = !!pulse.mtime && now - pulse.mtime < WORKING_MS;
  const live = !!pulse.mtime && now - pulse.mtime < LIVE_MS;
  const midTurn = !!lastKind && lastKind !== 'assistant' && lastKind !== 'note';
  const busyElsewhere = !sending && !pulse.running && fresh && midTurn;
  const lastTool = [...events].reverse().find((e) => e.kind === 'tool_use');
  const working = sending || pulse.running || (fresh && midTurn)
    ? (lastTool && !results.get(lastTool.id) ? `Running ${toolLabel(lastTool.name)}` : true)
    : false;
  const today = dayStartOf(now);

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
    if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); cycleMode(); }
  };

  const title = cleanTitle(stats.title || session?.title) || (activeId ? 'Loading…' : 'New chat');
  const streamState = !activeId ? 'idle' : working ? 'working' : live ? 'live' : conn === 'reconnecting' ? 'reconnecting' : 'connected';
  const modeInfo = MODES.find((m) => m.key === mode) || MODES[0];

  return (
    <div className="vs-window">
      {/* title bar */}
      <div className="vs-titlebar">
        <div className="vs-title-left"><span className="vs-logo">✻</span></div>
        <div className="vs-title-center">FPGod-Program · Claude Code</div>
        <div className="vs-title-right">
          <span className={`vs-stream ${streamState}`}>
            <span className="d" />
            {streamState === 'working' ? 'LIVE · Claude is working' : streamState === 'live' ? 'LIVE' : streamState === 'reconnecting' ? 'Reconnecting' : streamState === 'connected' ? 'Connected' : 'Ready'}
          </span>
        </div>
      </div>

      <div className={`vs-body ${showSide ? '' : 'no-side'}`}>
        {/* activity bar */}
        <nav className="vs-activity">
          <button className={showSide ? 'active' : ''} onClick={() => setSide(!showSide)} title="Past conversations">✻</button>
          <button onClick={() => { setSide(true); setTimeout(() => searchRef.current?.focus(), 0); }} title="Search conversations">⌕</button>
          <button onClick={() => select(null)} title="New chat">＋</button>
          <div className="vs-activity-spacer" />
          {activeId && <button onClick={() => setShowDetails(true)} title="Chat details">ⓘ</button>}
        </nav>

        {showSide && (
          <SideBar sessions={sessions} err={listErr} activeId={activeId} onSelect={select} onNew={() => select(null)} now={now} searchRef={searchRef} />
        )}

        {/* editor area: the chat */}
        <section className="vs-editor">
          <div className="vs-tabs">
            <div className="vs-tab active">
              <span className="vs-tab-ico">✻</span>
              <span className="vs-tab-title">{title}</span>
            </div>
            <div className="vs-tabs-fill" />
            <button className="vs-icon" onClick={() => select(null)} title="New chat">＋</button>
            {activeId && <button className="vs-icon" onClick={() => setShowDetails(true)} title="Chat details">⋯</button>}
          </div>

          <div className="vs-scroll" ref={feedRef} onScroll={onScroll}>
            {activeId ? (
              loaded ? <Thread events={events} results={results} working={working} today={today} /> : <div className="vs-empty">Loading conversation…</div>
            ) : (
              <div className="vs-welcome">
                <div className="vs-welcome-mark">✻</div>
                <h2>What can I help with?</h2>
                <p>Starts a new Claude Code chat in this project. It also appears in VS Code under past conversations.</p>
                <div className="vs-suggest">
                  {SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)} disabled={sending}>{s}</button>)}
                </div>
              </div>
            )}
          </div>

          {!stick && activeId && <button className="vs-jump" onClick={() => setStick(true)} title="Scroll to latest">↓</button>}

          <div className="vs-composer-wrap">
            {notice && <div className={`vs-notice ${notice.tone}`}>{notice.text}<button onClick={() => setNotice(null)}>×</button></div>}
            {busyElsewhere && <div className="vs-notice warn">Claude is mid-turn in VS Code. Wait for it to finish before sending from here.</div>}
            <div className={`vs-composer ${sending ? 'sending' : ''}`}>
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                placeholder={activeId ? 'Reply to Claude' : 'Ask Claude to do anything in FPGod-Program'}
                onChange={(e) => {
                  setDraft(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 220)}px`;
                }}
                onKeyDown={onKey}
                disabled={sending}
              />
              <div className="vs-composer-bar">
                <button className={`vs-mode ${mode}`} onClick={cycleMode} title="Change mode (Shift+Tab)">
                  <span>{modeInfo.icon}</span>{modeInfo.label}
                </button>
                <span className="vs-composer-hint">Enter to send, Shift+Enter for a new line</span>
                <button className="vs-send" onClick={() => send()} disabled={sending || !draft.trim() || busyElsewhere} aria-label="Send">
                  {sending ? <span className="vs-spin" /> : '↑'}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* status bar */}
      <footer className="vs-statusbar">
        <span className={`vs-sb-remote ${streamState}`}>✻ {streamState === 'idle' ? 'Claude Live' : 'Streaming from VS Code'}</span>
        {session?.branch && <span className="vs-sb-item">⎇ {session.branch}</span>}
        {working && <span className="vs-sb-item">⟳ {working === true ? 'Working' : working}</span>}
        <span className="vs-sb-fill" />
        {activeId && (
          <button className="vs-sb-item btn" onClick={() => setShowDetails(true)}>
            {stats.msgs} messages · {stats.tools} tools · {fmtNum(stats.tokens)} tokens
          </button>
        )}
        {stats.model && <span className="vs-sb-item">{stats.model}</span>}
        <span className="vs-sb-item">{sessions ? `${sessions.length} chats` : ''}</span>
      </footer>

      {showDetails && activeId && (
        <Details onClose={() => setShowDetails(false)} session={session || { id: activeId }} stats={stats} now={now} />
      )}
    </div>
  );
}
