import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { App } from '../server/app.js';
import {
  chain,
  head,
  keyOf,
  place,
  promptOf,
  said,
  tail,
  turns,
  type Rec,
} from '../server/parts/cut-transcript.js';
import { cutAfter, found, nextPart } from '../server/parts/cut.js';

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
const ids = (recs: Rec[]) => recs.flatMap((r) => r.uuid ?? []);

test('turns start at what the person sent, and are read across a compaction', () => {
  assert.deepEqual(turns(PLAIN).map(keyOf), ['u1', 'u2', 'u3']);
  assert.deepEqual(turns(COMPACTED).map(promptOf), ['first', 'second', '/compact', 'third']);
});

test('A ends at the last record of the turn, with its name kept and nothing from below', () => {
  const a = head(PLAIN, 1);
  assert.deepEqual(ids(a), ['u1', 'a1', 's1']);
  assert.ok(a.some((r) => r.customTitle === 'Cats'));
  assert.equal(a.at(-1)?.leafUuid, 's1');
  assert.ok(!JSON.stringify(head(PLAIN, 2)).includes('OMEGA'));
  assert.throws(() => head(PLAIN, 3), /cut after turn/);
  // cut above a compaction, it is undone: the turns are there in full
  assert.deepEqual(ids(head(COMPACTED, 2)), ['u1', 'a1', 'u2', 'a2']);
});

test('part 2 is one thread onto the tiny copy, with both parallel calls and their results', () => {
  const t = tail(PLAIN, 1, 'B', 'JOIN');
  assert.deepEqual(ids(t).sort(), ['a2', 'a3', 'c1', 'c2', 'r1', 'r2', 'u2', 'u3']);
  assert.equal(t[0].parentUuid, 'JOIN');
  assert.ok(
    t.every((r) => r.sessionId === 'B' && (r.parentUuid === 'JOIN' || ids(t).includes(r.parentUuid!)))
  );
  // a compaction below the cut is left out, or cc would forget the background above it
  const later = tail(COMPACTED, 1, 'B', 'JOIN');
  assert.deepEqual(ids(later), ['u2', 'a2', 'u3', 'u4', 'a4']);
  assert.equal(chain(later).length, 5);
});

const all = (recs: Rec[]) => turns(recs).map((t) => ({ ...said(t), key: keyOf(t) }));
test('the turn is found from what the screen shows, and the rows that would leave', () => {
  const rows = [
    '❯ my cat is Biscuit',
    '',
    '⏺ Noted, Biscuit.',
    '',
    '❯ read both files',
    '',
    '⏺ Both read.',
    '❯ the codeword',
  ];
  assert.deepEqual(place(all(PLAIN), rows), [0, 0, 0, 0, 1, 1, 1, 2]);
  assert.deepEqual(found(all(PLAIN), rows, { row: 2 }), { turn: 'u1', from: 4 });
  assert.deepEqual(found(all(PLAIN), rows, { row: 6 }), { turn: 'u2', from: 7 });
  assert.equal(found(all(PLAIN), rows, { row: 7 }).turn, ''); // the last turn: nothing below it
  assert.equal(found(all(PLAIN), ['⏺ something else'], { row: 0 }).turn, '');
  // scrolled on since, with the turn known: everything on screen leaves
  assert.deepEqual(found(all(PLAIN), rows.slice(5), { turn: 'u1' }), { turn: 'u1', from: 0 });
});
test('the same words in several turns are told apart by what is around them', () => {
  const twice = file(
    you('u1', 'go on'),
    cc('a1', 'Step one is done.'),
    you('u2', 'go on'),
    cc('a2', 'Step two is done.'),
    you('u3', 'go on'),
    cc('a3', 'Step three is done.')
  );
  assert.equal(found(all(twice), ['❯ go on', '⏺ Step one is done.', '❯ go on'], { row: 0 }).turn, 'u1');
  assert.equal(found(all(twice), ['❯ go on', '⏺ Step two is done.', '❯ go on'], { row: 0 }).turn, 'u2');
});
test('a prompt sent while cc was at work starts no turn', () => {
  const rows = ['❯ my cat is Biscuit', '❯ and hurry', '⏺ Noted, Biscuit.', '❯ read both files'];
  assert.deepEqual(place(all(PLAIN), rows), [0, 0, 0, 1]);
});

test('each part gets a name of its own', () => {
  assert.equal(nextPart('Cats', []), 'Cats · part 2');
  assert.equal(nextPart('Cats · part 2', ['Cats', 'Cats · part 2']), 'Cats · part 3');
});

// the app as far as a cut needs it, with a stand-in for tinify-claude
function folder(tinify: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-cut-'));
  const TINIFY = path.join(dir, 'tinify');
  fs.writeFileSync(TINIFY, `#!/bin/sh\n${tinify}\n`, { mode: 0o755 });
  const fileOf = (id: string) => path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(fileOf('A'), PLAIN.map((r) => JSON.stringify(r) + '\n').join(''));
  const store = {
    parent: { A: 'P' } as Record<string, string>,
    continues: {} as Record<string, string>,
  };
  const app = {
    LEMUX_DIR: dir,
    BIN: dir,
    TINIFY,
    fileOf,
    titleOf: () => 'Cats',
    cwdFor: () => dir,
    list: () => [],
    save: (change: (s: typeof store) => void) => change(store),
  } as unknown as App;
  return { dir, app, fileOf, store };
}
test('a cut leaves A short, and part 2 beside it at the same level', async () => {
  const f = folder('cd "$CLAUDE_CONFIG_DIR/projects/p" && cp "$2.jsonl" copy-1.jsonl');
  assert.equal(await cutAfter('A', 'u2', f.app), 'copy-1');
  assert.ok(!fs.readFileSync(f.fileOf('A'), 'utf8').includes('OMEGA'));
  assert.ok(fs.readFileSync(f.fileOf('copy-1'), 'utf8').includes('Cats · part 2'));
  assert.deepEqual([f.store.continues, f.store.parent], [{ A: 'copy-1' }, { A: 'P', 'copy-1': 'P' }]);
});
test('a cut that fails leaves the session as it was', async () => {
  const f = folder('echo no room >&2; exit 1');
  const was = fs.readFileSync(f.fileOf('A'), 'utf8');
  await assert.rejects(cutAfter('A', 'u2', f.app), /no room/);
  assert.equal(fs.readFileSync(f.fileOf('A'), 'utf8'), was);
  assert.deepEqual(fs.readdirSync(f.dir).sort(), ['A.jsonl', 'cut-backups', 'tinify']);
});
