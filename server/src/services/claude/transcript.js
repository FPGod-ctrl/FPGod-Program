// Turns Claude Code session transcript lines (.jsonl) into a small, flat list of
// display events for the Claude Live tab: what was said, every tool call and its
// result, and messages typed while Claude was working.
//
// The transcript also holds a lot of plumbing (raw API request blobs, environment
// snapshots, tool listings). Everything not listed here is dropped.

const MAX_RESULT = 20000;
const MAX_INPUT_STR = 10000;

const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n)}\n… (${(s.length - n).toLocaleString()} more characters)` : s || '');

// Tool input can hold whole files (Write). Keep the shape, clip long strings.
function clipInput(v) {
  if (typeof v === 'string') return clip(v, MAX_INPUT_STR);
  if (Array.isArray(v)) return v.slice(0, 50).map(clipInput);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = clipInput(val);
    return out;
  }
  return v;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c?.type === 'text' ? c.text : c?.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n');
}

// Harness text that rides along in user messages, not something the user typed.
const isHarnessText = (t) => /^\s*<(system-reminder|command-|local-command|ide_|user-prompt-submit-hook)/.test(t);

const stripReminders = (t) => t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();

// A slash command the user ran, e.g. "/compact keep the SOA bits".
function commandText(t) {
  const name = t.match(/<command-name>([^<]*)<\/command-name>/)?.[1]?.trim();
  if (!name) return null;
  const args = t.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim();
  return `${name.startsWith('/') ? name : `/${name}`}${args ? ` ${args}` : ''}`;
}

function userTextEvent(base, id, raw) {
  const cmd = commandText(raw);
  if (cmd) return { ...base, kind: 'user', id, text: cmd, command: true };
  if (isHarnessText(raw)) return null;
  const t = stripReminders(raw);
  if (!t) return null;
  if (/^\[Request interrupted/.test(t)) return { ...base, kind: 'note', id, text: 'Interrupted by you' };
  return { ...base, kind: 'user', id, text: t };
}

/**
 * Parse one transcript line. Returns an array of display events (often empty).
 * Unparseable lines (a half-written last line, for example) return [].
 */
export function parseLine(line) {
  let d;
  try { d = JSON.parse(line); } catch { return []; }
  if (!d || typeof d !== 'object') return [];

  const base = { ts: d.timestamp || null, sidechain: !!d.isSidechain };

  if (d.type === 'ai-title' && d.aiTitle) return [{ kind: 'title', title: d.aiTitle }];
  if (d.type === 'custom-title' && d.customTitle) return [{ kind: 'title', title: d.customTitle, custom: true }];

  // Messages typed while a turn was running.
  if (d.type === 'attachment' && d.attachment?.type === 'queued_command') {
    const text = stripReminders(textOf(d.attachment.prompt));
    return text ? [{ ...base, kind: 'queued', id: d.uuid, text }] : [];
  }

  if (d.type === 'system' && d.subtype === 'compact_boundary') {
    return [{ ...base, kind: 'divider', id: d.uuid, text: 'Conversation compacted' }];
  }

  const msg = d.message;
  if (!msg || (d.type !== 'user' && d.type !== 'assistant')) return [];
  if (d.isCompactSummary) return [{ ...base, kind: 'divider', id: d.uuid, text: 'Conversation compacted' }];
  if (d.isMeta) return [];

  if (d.type === 'user') {
    const content = msg.content;
    if (typeof content === 'string') {
      const e = userTextEvent(base, d.uuid, content);
      return e ? [e] : [];
    }
    const out = [];
    const texts = [];
    const extras = [];
    (content || []).forEach((c, i) => {
      if (c?.type === 'text') {
        const e = userTextEvent(base, `${d.uuid}:${i}`, c.text);
        if (e?.kind === 'user' && !e.command) texts.push(e.text);
        else if (e) extras.push(e);
      }
    });
    for (const c of content || []) {
      if (c?.type === 'tool_result') {
        out.push({
          ...base,
          kind: 'tool_result',
          id: `${c.tool_use_id}:r`,
          toolId: c.tool_use_id,
          isError: !!c.is_error,
          text: clip(stripReminders(textOf(c.content)), MAX_RESULT),
        });
      } else if (c?.type === 'image') {
        texts.push('[image]');
      }
    }
    if (texts.length) out.unshift({ ...base, kind: 'user', id: d.uuid, text: texts.join('\n\n') });
    return [...extras, ...out];
  }

  // Assistant: one record per content block in current versions, but handle several.
  const out = [];
  const usage = msg.usage || {};
  (msg.content || []).forEach((c, i) => {
    const id = `${d.uuid}:${i}`;
    if (c.type === 'text' && c.text?.trim()) {
      out.push({ ...base, kind: 'assistant', id, text: c.text, model: msg.model });
    } else if (c.type === 'thinking' || c.type === 'redacted_thinking') {
      out.push({ ...base, kind: 'thinking', id, tokens: usage.output_tokens_details?.thinking_tokens || null });
    } else if (c.type === 'tool_use') {
      out.push({ ...base, kind: 'tool_use', id: c.id, name: c.name, input: clipInput(c.input || {}) });
    }
  });
  if (out.length && usage.output_tokens != null) {
    out[out.length - 1].usage = {
      out: usage.output_tokens || 0,
      in: (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0),
    };
  }
  return out;
}

/** Parse a chunk of complete lines. */
export function parseLines(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (line.trim()) events.push(...parseLine(line));
  }
  return events;
}
