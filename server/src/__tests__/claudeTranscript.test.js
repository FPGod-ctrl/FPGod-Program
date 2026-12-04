import { describe, it, expect } from 'vitest';
import { parseLine, parseLines } from '../services/claude/transcript.js';

const j = (o) => JSON.stringify(o);

describe('Claude transcript parser', () => {
  it('keeps what the user typed and drops harness reminders', () => {
    const ev = parseLine(j({
      type: 'user', uuid: 'u1', timestamp: 't',
      message: { role: 'user', content: [
        { type: 'text', text: '<system-reminder>\nmemory\n</system-reminder>' },
        { type: 'text', text: 'build the tab please' },
      ] },
    }));
    expect(ev).toEqual([{ ts: 't', sidechain: false, kind: 'user', id: 'u1', text: 'build the tab please' }]);
  });

  it('pairs tool calls with their results and clips long output', () => {
    const [call] = parseLine(j({
      type: 'assistant', uuid: 'a1',
      message: { model: 'm', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }], usage: { output_tokens: 12 } },
    }));
    expect(call).toMatchObject({ kind: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' }, usage: { out: 12 } });

    const [res] = parseLine(j({
      type: 'user', uuid: 'u2',
      message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'x'.repeat(25000), is_error: true }] },
    }));
    expect(res).toMatchObject({ kind: 'tool_result', toolId: 'toolu_1', isError: true });
    expect(res.text.length).toBeLessThan(20100);
  });

  it('shows messages typed mid-turn and the chat title', () => {
    const evs = parseLines([
      j({ type: 'attachment', uuid: 'q1', attachment: { type: 'queued_command', prompt: [{ type: 'text', text: 'make it cool' }] } }),
      j({ type: 'ai-title', aiTitle: 'Chat tab' }),
      j({ type: 'api-request-blob', message: { role: 'user', content: [{ type: 'text', text: 'noise' }] } }),
      '{"half a line',
    ].join('\n'));
    expect(evs.map((e) => e.kind)).toEqual(['queued', 'title']);
    expect(evs[0].text).toBe('make it cool');
  });
});

describe('Claude transcript parser: commands, interruptions, compaction', () => {
  it('shows slash commands, interruptions and compaction markers', () => {
    const evs = parseLines([
      j({ type: 'user', uuid: 'c1', message: { content: '<command-name>/compact</command-name>\n<command-args>keep SOA</command-args>' } }),
      j({ type: 'user', uuid: 'i1', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
      j({ type: 'system', subtype: 'compact_boundary', uuid: 'b1' }),
    ].join('\n'));
    expect(evs.map((e) => [e.kind, e.text])).toEqual([
      ['user', '/compact keep SOA'],
      ['note', 'Interrupted by you'],
      ['divider', 'Conversation compacted'],
    ]);
  });
});
