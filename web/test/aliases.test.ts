import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  aliasFor,
  aliasesIn,
  explained,
  fileThing,
  sentBefore,
  short,
  type Alias,
  type Kind,
} from '../server/parts/aliases.js';

const bring = (all: Alias[], kind: Kind, what: string, name = what) => aliasFor(all, { kind, what, name });

test('each kind goes in under its own shape', () => {
  const all: Alias[] = [];
  assert.equal(bring(all, 'session', 'id-1', 'Battery pack'), '[session: Battery pack]');
  assert.equal(bring(all, 'spec', 'frame_layout_spec.md'), '[spec: frame layout]');
  assert.equal(bring(all, 'spec', 'round-1/simplify.md'), '[spec: simplify]');
  assert.equal(bring(all, 'image', '/p/Screenshot 1.png'), '[image 1]');
  assert.equal(bring(all, 'file', '/p/parts-list.csv'), '[file: parts-list.csv]');
  assert.equal(bring(all, 'folder', '/p/motors'), '[folder: motors]');
  assert.equal(bring(all, 'artifact', 'slug', 'Build log'), '[artifact: Build log]');
});
test('the same thing keeps its alias, and a different one gets a number', () => {
  const all: Alias[] = [];
  assert.equal(bring(all, 'file', '/a/notes.md'), '[file: notes.md]');
  assert.equal(bring(all, 'file', '/b/notes.md'), '[file: notes.md 2]');
  assert.equal(bring(all, 'file', '/c/notes.md'), '[file: notes.md 3]');
  assert.equal(bring(all, 'file', '/b/notes.md'), '[file: notes.md 2]');
  assert.equal(bring(all, 'image', '/a/x.png'), '[image 1]');
  assert.equal(bring(all, 'image', '/b/x.png'), '[image 2]');
  assert.equal(bring(all, 'image', '/a/x.png'), '[image 1]');
  assert.equal(all.length, 5);
  // a name that already ends in the number another would get
  const two: Alias[] = [];
  bring(two, 'session', '1', 'Motor 2');
  bring(two, 'session', '2', 'Motor');
  assert.equal(bring(two, 'session', '3', 'Motor'), '[session: Motor 3]');
});
test('a session that was compacted is still the same one, and is known by its new id', () => {
  const all: Alias[] = [];
  bring(all, 'session', 'old', 'Motor');
  const now = (id: string) => (id === 'old' ? 'copy' : id);
  const thing = { kind: 'session' as const, what: 'copy', name: 'Motor, renamed' };
  assert.equal(
    aliasFor(all, thing, (a, b) => now(a) === now(b)),
    '[session: Motor]'
  );
  assert.deepEqual(all, [{ alias: '[session: Motor]', kind: 'session', what: 'copy' }]);
});
test('a name is cut, and nothing in it can break the alias or the terminal', () => {
  assert.equal(short('a'.repeat(30)), 'a'.repeat(30));
  assert.equal(short('a'.repeat(31)), 'a'.repeat(29) + '…');
  assert.equal(short('fix [urgent]\n the\r\x1b motor '), 'fix urgent the motor');
  assert.equal(short('[]'), 'untitled');
  assert.equal(short('Cafe\u0301'), 'Caf\u00e9');
});
test('in a message: the ones it has, once each, and the ones that were broken', () => {
  const all: Alias[] = [];
  bring(all, 'image', '/a.png');
  bring(all, 'image', '/b.png');
  bring(all, 'spec', 'frame_layout_spec.md');
  const inMessage = (m: string) => {
    const { known, broken } = aliasesIn(m, all);
    return [known.map((a) => a.alias), broken];
  };
  assert.deepEqual(inMessage('see [image 2], [[image 2]] and [spec: frame layout]'), [
    ['[image 2]', '[spec: frame layout]'],
    [],
  ]);
  assert.deepEqual(inMessage('[image 3] [spec: frame lay] [image1] [image ]'), [
    [],
    ['[image 3]', '[spec: frame lay]', '[image1]', '[image ]'],
  ]);
  assert.deepEqual(inMessage('build [spec: frame layout\n[image 1]'), [
    ['[image 1]'],
    ['[spec: frame layout'],
  ]);
  const others = [
    '[Image #1]',
    '[image](x.png)',
    '[file](a.md)',
    '[ ] todo',
    '[session notes]',
    '[gadget: x]',
  ];
  for (const other of others) assert.deepEqual(inMessage(other), [[], []], other);
});
test('what cc is told', () => {
  const all: Alias[] = [];
  bring(all, 'image', '/a.png');
  bring(all, 'file', '/dir/gone.md');
  assert.equal(
    explained([], [], () => ''),
    ''
  );
  const says = explained(all, ['[spec: x]'], (a) => (a.kind === 'image' ? a.what : '')).split('\n');
  assert.equal(says[0], 'What the names in this message stand for:');
  assert.equal(says[1], '- [image 1] = /a.png');
  assert.match(says[2], /^- \[file: gone\.md\] stands for something that is gone/);
  assert.doesNotMatch(says[2], /\/dir/); // no dead path
  assert.match(says[3], /^- \[spec: x\] stands for nothing/);
});
test('files: an image, a file and a folder are told apart, and an upload loses its number', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-aliases-'));
  const put = (n: string) => {
    fs.writeFileSync(path.join(d, n), n);
    return path.join(d, n);
  };
  assert.equal(fileThing(put('Shot.PNG'), '/u')?.kind, 'image');
  assert.equal(fileThing(put('a.csv'), '/u')?.kind, 'file');
  assert.equal(fileThing(d, '/u')?.kind, 'folder');
  assert.equal(fileThing(path.join(d, 'none'), '/u'), undefined);
  const up = put('1798283550470-a.csv');
  assert.equal(fileThing(up, d)?.name, 'a.csv');
  assert.equal(sentBefore(d, 'a.csv', Buffer.from('1798283550470-a.csv')), up);
  assert.equal(sentBefore(d, 'a.csv', Buffer.from('something else')), undefined);
  assert.equal(sentBefore(path.join(d, 'none'), 'a.csv', Buffer.from('')), undefined);
});
