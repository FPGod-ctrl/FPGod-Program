// Claude Live: watch and talk to this project's Claude Code chats (the VS Code
// panel) from inside the app.
//
// GET  /api/claude/sessions             recent chats for this project
// GET  /api/claude/sessions/:id/stream  Server-Sent Events: the chat so far, then live additions
// POST /api/claude/send                 { sessionId?, message, mode? } -> NDJSON progress
//
// Local machine only. The API listens on every interface, and these routes read
// full chat transcripts (client details included) and can start Claude Code.

import { Router } from 'express';
import fsp from 'node:fs/promises';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parseLines } from '../services/claude/transcript.js';
import {
  listSessions, sessionFile, isSessionId, sendMessage, isRunning, claudeBin, sessionsDir,
} from '../services/claude/sessions.js';

const router = Router();

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
router.use((req, res, next) => {
  if (LOOPBACK.has(req.socket.remoteAddress)) return next();
  res.status(403).json({ error: { message: 'Claude Live is only available on this computer' } });
});

router.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    const { dir, sessions } = await listSessions();
    res.json({ dir, bin: claudeBin(), sessions: sessions.map((s) => ({ ...s, running: isRunning(s.id) })) });
  })
);

router.get('/sessions/:id/stream', async (req, res) => {
  const { id } = req.params;
  if (!isSessionId(id)) return res.status(400).json({ error: { message: 'Bad session id' } });
  const file = sessionFile(id);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  let offset = 0;
  let carry = '';
  let closed = false;
  let busy = false;

  // Read whatever was appended since `offset`. Only complete lines are parsed;
  // a half-written last line waits for the next read.
  const readMore = async (first) => {
    if (busy || closed) return;
    busy = true;
    try {
      const stat = await fsp.stat(file).catch(() => null);
      if (!stat) {
        if (first) send('snapshot', { events: [], missing: true });
        return;
      }
      if (stat.size < offset) { offset = 0; carry = ''; } // rewritten
      if (stat.size > offset) {
        const fh = await fsp.open(file, 'r');
        try {
          const len = stat.size - offset;
          const buf = Buffer.alloc(len);
          const { bytesRead } = await fh.read(buf, 0, len, offset);
          offset += bytesRead;
          const text = carry + buf.subarray(0, bytesRead).toString('utf8');
          const cut = text.lastIndexOf('\n');
          carry = cut === -1 ? text : text.slice(cut + 1);
          const events = cut === -1 ? [] : parseLines(text.slice(0, cut));
          if (first) send('snapshot', { events, mtime: stat.mtimeMs });
          else if (events.length) send('append', { events, mtime: stat.mtimeMs });
        } finally {
          await fh.close();
        }
      } else if (first) {
        send('snapshot', { events: [], mtime: stat.mtimeMs });
      }
      send('pulse', { mtime: stat.mtimeMs, now: Date.now(), running: isRunning(id) });
    } catch (err) {
      send('fail', { message: err.message });
    } finally {
      busy = false;
    }
  };

  await readMore(true);
  const timer = setInterval(() => readMore(false), 700);
  req.on('close', () => { closed = true; clearInterval(timer); });
});

router.post('/send', async (req, res) => {
  const { sessionId = null, message, mode } = req.body || {};
  if (sessionId && !isSessionId(sessionId)) return res.status(400).json({ error: { message: 'Bad session id' } });
  if (!message || !String(message).trim()) return res.status(400).json({ error: { message: 'message is required' } });
  if (sessionId) {
    const exists = await fsp.stat(sessionFile(sessionId)).catch(() => null);
    if (!exists) return res.status(404).json({ error: { message: 'Chat not found' } });
  }

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  const write = (ev) => { if (!res.writableEnded) res.write(`${JSON.stringify(ev)}\n`); };
  try {
    await sendMessage({ sessionId, message: String(message), mode }, write);
  } catch (err) {
    write({ type: 'error', message: err.message });
  }
  res.end();
});

router.get('/info', (req, res) => res.json({ dir: sessionsDir(), bin: claudeBin() }));

export default router;
