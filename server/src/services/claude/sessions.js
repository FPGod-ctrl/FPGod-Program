// Finds this project's Claude Code sessions (the chats in the VS Code panel),
// reads them, and runs the Claude Code CLI to send a message into one.
//
// Sessions live in ~/.claude/projects/<slug>/<session-id>.jsonl, where the slug
// is the project folder with every non-alphanumeric character turned into "-"
// (c:\FPGod-Program -> c--FPGod-Program).

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = process.env.CLAUDE_PROJECT_ROOT || path.resolve(__dirname, '../../../..');

export function sessionsDir() {
  if (process.env.CLAUDE_SESSIONS_DIR) return process.env.CLAUDE_SESSIONS_DIR;
  const slug = PROJECT_ROOT.replace(/[^a-zA-Z0-9]/g, '-');
  const base = path.join(os.homedir(), '.claude', 'projects');
  // Drive letter case differs between tools (c: vs C:), so match case-insensitively.
  try {
    const hit = fs.readdirSync(base).find((d) => d.toLowerCase() === slug.toLowerCase());
    if (hit) return path.join(base, hit);
  } catch { /* no ~/.claude yet */ }
  return path.join(base, slug);
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSessionId = (id) => typeof id === 'string' && ID_RE.test(id);
export const sessionFile = (id) => path.join(sessionsDir(), `${id}.jsonl`);

// Title and first prompt per file, cached by size + mtime so the list stays fast.
const metaCache = new Map();

async function readSlice(file, start, length) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

const promptText = (p) => (typeof p === 'string' ? p : Array.isArray(p) ? p.map((c) => c?.text || '').join(' ') : '');

async function sessionMeta(file, stat) {
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = metaCache.get(file);
  if (cached?.key === key) return cached.meta;

  const HEAD = 256 * 1024;
  const TAIL = 512 * 1024;
  const head = await readSlice(file, 0, Math.min(HEAD, stat.size));
  const tail = stat.size > HEAD ? await readSlice(file, Math.max(0, stat.size - TAIL), Math.min(TAIL, stat.size)) : head;

  let title = null;
  let firstPrompt = null;
  let lastPrompt = null;
  let branch = null;
  const scan = (text, fromEnd) => {
    const lines = text.split('\n');
    if (fromEnd) lines.reverse();
    for (const line of lines) {
      if (!line.includes('"type":"')) continue;
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (!title && (d.type === 'custom-title' || d.type === 'ai-title')) title = d.customTitle || d.aiTitle;
      if (!lastPrompt && d.type === 'last-prompt') lastPrompt = d.lastPrompt;
      if (!branch && d.gitBranch) branch = d.gitBranch;
      if (!fromEnd && !firstPrompt && d.type === 'user' && !d.isMeta && d.message) {
        const t = promptText(d.message.content).replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').trim();
        if (t && !d.message.content?.[0]?.tool_use_id) firstPrompt = t;
      }
    }
  };
  scan(tail, true);
  scan(head, false);

  const meta = {
    title: title || (firstPrompt ? firstPrompt.slice(0, 80) : 'Untitled chat'),
    firstPrompt: firstPrompt?.slice(0, 200) || null,
    lastPrompt: lastPrompt?.slice(0, 200) || null,
    branch,
  };
  metaCache.set(file, { key, meta });
  return meta;
}

export async function listSessions({ limit = 2000 } = {}) {
  const dir = sessionsDir();
  let names;
  try { names = await fsp.readdir(dir); } catch { return { dir, sessions: [] }; }
  const files = [];
  for (const n of names) {
    const id = n.replace(/\.jsonl$/, '');
    if (!n.endsWith('.jsonl') || !isSessionId(id)) continue;
    const file = path.join(dir, n);
    try {
      const stat = await fsp.stat(file);
      if (stat.size > 0) files.push({ id, file, stat });
    } catch { /* vanished */ }
  }
  files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  const sessions = [];
  for (const f of files.slice(0, limit)) {
    const meta = await sessionMeta(f.file, f.stat);
    sessions.push({ id: f.id, updatedAt: f.stat.mtime.toISOString(), size: f.stat.size, ...meta });
  }
  return { dir, sessions };
}

// ---- Sending a message -----------------------------------------------------

/** The Claude Code binary: CLAUDE_BIN, else the one the VS Code extension ships, else PATH. */
export function claudeBin() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const extRoot = path.join(os.homedir(), '.vscode', 'extensions');
  try {
    const exts = fs.readdirSync(extRoot)
      .filter((d) => d.startsWith('anthropic.claude-code-'))
      .map((d) => path.join(extRoot, d, 'resources', 'native-binary', exe))
      .filter((p) => fs.existsSync(p))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (exts[0]) return exts[0];
  } catch { /* no VS Code extensions folder */ }
  return 'claude';
}

const ALLOWED_MODES = new Set(['default', 'acceptEdits', 'plan']);

// One run per session at a time: two writers on one transcript would interleave.
const running = new Map();
export const isRunning = (id) => running.has(id);

/**
 * Run `claude -p` with the message, resuming `sessionId` (or starting a new chat
 * when it is null). Calls onEvent with { type: 'init' | 'done' | 'error' | 'log' }.
 * Resolves when the CLI exits.
 */
export function sendMessage({ sessionId, message, mode = 'acceptEdits' }, onEvent) {
  if (sessionId && running.has(sessionId)) {
    return Promise.reject(Object.assign(new Error('A message is already running in this chat'), { status: 409 }));
  }
  const permissionMode = ALLOWED_MODES.has(mode) ? mode : 'acceptEdits';
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', permissionMode];
  if (sessionId) args.push('--resume', sessionId);

  return new Promise((resolve) => {
    const child = spawn(claudeBin(), args, { cwd: PROJECT_ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let key = sessionId;
    if (key) running.set(key, child);
    child.stdin.end(message);

    let buf = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'system' && ev.subtype === 'init') {
          if (!key && ev.session_id) { key = ev.session_id; running.set(key, child); }
          onEvent({ type: 'init', sessionId: ev.session_id, model: ev.model });
        } else if (ev.type === 'result') {
          onEvent({
            type: 'done',
            sessionId: ev.session_id,
            isError: !!ev.is_error,
            result: ev.result,
            costUsd: ev.total_cost_usd ?? null,
            durationMs: ev.duration_ms ?? null,
            turns: ev.num_turns ?? null,
          });
        }
      }
    });
    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    child.on('error', (err) => {
      onEvent({ type: 'error', message: `Could not start Claude Code (${err.message}). Set CLAUDE_BIN to the claude executable.` });
    });
    child.on('close', (code) => {
      if (key) running.delete(key);
      if (code !== 0 && code !== null) onEvent({ type: 'error', message: stderr.trim().slice(-1500) || `Claude Code exited with code ${code}` });
      resolve();
    });
  });
}
