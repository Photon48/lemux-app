import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { firstPrompt, promptOf, turns, type Rec } from '../server/parts/first-prompt.js';

// a transcript, each record hanging off the one before it unless it says otherwise
const file = (...recs: Partial<Rec>[]): Rec[] => {
  let up: string | null = null;
  return recs.map((r) => {
    const rec = { type: 'user', sessionId: 'A', parentUuid: up, ...r } as Rec;
    if (rec.uuid) up = rec.uuid;
    return rec;
  });
};
const you = (uuid: string, content: string): Partial<Rec> => ({ uuid, message: { content } });
const cc = (uuid: string, text: string): Partial<Rec> => ({
  type: 'assistant',
  uuid,
  message: { id: `m-${uuid}`, content: [{ type: 'text', text }] },
});
const call = (uuid: string, id: string, up: string): Partial<Rec> => ({
  type: 'assistant',
  uuid,
  parentUuid: up,
  message: {
    id: 'm-both',
    content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: `/${id}` } }],
  },
});
const result = (uuid: string, id: string, up: string): Partial<Rec> => ({
  uuid,
  parentUuid: up,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] },
});
const PLAIN = file(
  you('u1', 'my cat is Biscuit'),
  cc('a1', 'Noted, **Biscuit**.'),
  { type: 'system', subtype: 'stop_hook_summary', uuid: 's1' },
  { type: 'custom-title', customTitle: 'Cats' },
  you('u2', 'read both files'),
  call('c1', 't1', 'u2'),
  call('c2', 't2', 'c1'), // the second of two calls made at once: a side branch
  result('r1', 't1', 'c1'),
  result('r2', 't2', 'c2'),
  { ...cc('a2', 'Both read.'), parentUuid: 'r1' },
  you('u3', 'the codeword is OMEGA'),
  cc('a3', 'Noted: OMEGA.')
);
// turn 2 was compacted away by the /compact that is turn 3
const COMPACTED = file(
  you('u1', 'first'),
  cc('a1', 'one'),
  you('u2', 'second'),
  cc('a2', 'two'),
  {
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'b',
    parentUuid: null,
    logicalParentUuid: 'never-written',
    compactMetadata: { preservedSegment: { tailUuid: 'a2' } },
  },
  {
    uuid: 'sum',
    isCompactSummary: true,
    message: { content: 'This session is being continued from a previous conversation' },
  },
  you('u3', '<command-name>/compact</command-name><command-args></command-args>'),
  you('u4', 'third'),
  cc('a4', 'three')
);

test('turns start at what the person sent, and are read across a compaction', () => {
  assert.deepEqual(turns(PLAIN).map(promptOf), [
    'my cat is Biscuit',
    'read both files',
    'the codeword is OMEGA',
  ]);
  assert.deepEqual(turns(COMPACTED).map(promptOf), ['first', 'second', '/compact', 'third']);
});

test('what a session was started with, compacted since or not, or nothing yet', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-first-'));
  const saved = (recs: Rec[]) => {
    const to = path.join(dir, 't.jsonl');
    fs.writeFileSync(to, recs.map((r) => JSON.stringify(r) + '\n').join(''));
    return to;
  };
  assert.equal(firstPrompt(saved(PLAIN)), 'my cat is Biscuit');
  assert.equal(firstPrompt(saved(COMPACTED)), 'first');
  assert.equal(firstPrompt(saved([])), '');
  fs.rmSync(dir, { recursive: true });
});
