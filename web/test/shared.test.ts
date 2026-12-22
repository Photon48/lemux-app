import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { madeBy, noRoom, sharedIn } from '../server/parts/shared.js';

const dir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-shared-')));
const put = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
let clock = 1_700_000_000_000;
const call = (cwd: string, id: string, name: string, input: unknown) => ({
  type: 'assistant',
  cwd,
  timestamp: new Date((clock += 60_000)).toISOString(),
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const refused = (id: string) => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: 'Refused.', is_error: true }],
  },
});
const transcript = (file: string, recs: unknown[]) =>
  put(file, recs.map((r) => JSON.stringify(r)).join('\n') + '\n');

test('a session’s files: what it wrote or edited, newest first, once each', () => {
  const d = dir();
  for (const f of ['a.ts', 'b.ts', 'n.ipynb', 'read.ts', 'locked.ts']) put(path.join(d, f));
  const t = transcript(path.join(d, 't.jsonl'), [
    call(d, '1', 'Write', { file_path: path.join(d, 'a.ts') }),
    call(d, '2', 'Edit', { file_path: 'b.ts' }), // from the folder it works in
    call(d, '3', 'NotebookEdit', { notebook_path: path.join(d, 'n.ipynb') }),
    call(d, '4', 'Read', { file_path: path.join(d, 'read.ts') }),
    call(d, '5', 'Edit', { file_path: path.join(d, 'locked.ts') }),
    refused('5'),
    call(d, '6', 'Write', { file_path: path.join(d, 'gone.ts') }), // no longer there
    call(d, '7', 'Edit', { file_path: path.join(d, 'a.ts') }),
  ]);
  const names = madeBy([t], []).map((c) => path.basename(c.file));
  assert.deepEqual(names, ['a.ts', 'n.ipynb', 'b.ts']);
});

test('a side quest’s files are not its parent’s; what its helpers wrote is its own', () => {
  const d = dir();
  for (const f of ['parent.ts', 'both.ts', 'quest.ts', 'helper.ts']) put(path.join(d, f));
  const before = [
    call(d, 'p1', 'Write', { file_path: path.join(d, 'parent.ts') }),
    call(d, 'p2', 'Write', { file_path: path.join(d, 'both.ts') }),
  ];
  const parent = transcript(path.join(d, 'parent.jsonl'), before);
  const quest = transcript(path.join(d, 'quest.jsonl'), [
    ...before,
    call(d, 'q1', 'Edit', { file_path: path.join(d, 'both.ts') }),
    call(d, 'q2', 'Write', { file_path: path.join(d, 'quest.ts') }),
  ]);
  transcript(path.join(d, 'quest', 'subagents', 'agent-1.jsonl'), [
    call(d, 'h1', 'Write', { file_path: path.join(d, 'helper.ts') }),
  ]);
  const names = madeBy([quest], [parent]).map((c) => path.basename(c.file));
  assert.deepEqual(names.sort(), ['both.ts', 'helper.ts', 'quest.ts']);
});

test('Shared: what is in it, and a name that is taken', () => {
  const d = dir();
  assert.deepEqual(sharedIn(d), []);
  assert.equal(noRoom(d, 'Motor.pdf'), '');
  put(path.join(d, 'shared_files', 'Motor.pdf'));
  put(path.join(d, 'shared_files', 'logs', 'flight.csv'));
  put(path.join(d, 'shared_files', '.DS_Store'));
  assert.deepEqual(
    sharedIn(d).map((f) => f.name),
    ['logs/flight.csv', 'Motor.pdf']
  );
  assert.equal(noRoom(d, 'Motor.pdf'), 'Motor.pdf is already in Shared');
  assert.equal(noRoom(d, 'motor.PDF'), 'motor.PDF is already in Shared');
  assert.equal(noRoom(d, 'flight.csv'), 'flight.csv is already in Shared');
  assert.ok(noRoom(d, '../out.txt'));
  assert.ok(noRoom(d, '.hidden'));
});
