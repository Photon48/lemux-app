import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as W from '../server/workshop.js';

const at = (key: W.Group['key'], name = 'altitude-hold.md'): W.Place => {
  const group = W.groupOf(key);
  assert.ok(group);
  return { group, name };
};
const title = (id: string) => `Session ${id}`;
// A holds the spec, R can read it
const held = () => {
  const w = W.empty();
  W.pass(w, 'altitude-hold.md', 'A');
  W.letRead(w, 'altitude-hold.md', 'R');
  return w;
};
const readersOf = (w: W.Workshop, name = 'altitude-hold.md') => w.specs[name]?.readers ?? [];

// ---------- where specs are ----------
test('a spec is placed by its status folder and named by its path inside it', () => {
  assert.equal(W.place('/p', '/p/WIP_specs/a.md')?.group.key, 'wip');
  assert.equal(W.place('/p', '/p/todo_specs/a.md')?.group.key, 'todo');
  assert.equal(W.place('/p', '/p/in_progress_specs/a.md')?.group.key, 'doing');
  assert.equal(W.place('/p', '/p/staging_specs/a.md')?.group.key, 'staging');
  assert.equal(W.place('/p', '/p/completed_specs/a.md')?.group.key, 'done');
  assert.equal(W.place('/p', '/p/WIP_specs/deep/er/a.md')?.name, 'deep/er/a.md');
});

test('a file that is not inside a status folder of the main checkout has no place', () => {
  for (const f of [
    '/p/README.md',
    '/p/WIP_specs',
    '/p/WIP_specs2/a.md',
    '/p/WIP_specs/../a.md',
    '/p/docs/WIP_specs/a.md',
    '/other/WIP_specs/a.md',
  ])
    assert.equal(W.place('/p', f), undefined, f);
});

test('a one-copy folder inside a branch folder is a stray copy', () => {
  const branches = ['/b/one', '/b/two'];
  assert.equal(W.strayCopy(branches, '/b/one/WIP_specs/a.md'), 'WIP_specs');
  assert.equal(W.strayCopy(branches, '/b/two/completed_specs'), 'completed_specs');
  assert.equal(W.strayCopy(branches, '/b/two/shared_files/x.pdf'), 'shared_files');
});

test('other files of a branch folder, and the main checkout, are not stray copies', () => {
  assert.equal(W.strayCopy(['/b/one'], '/b/one/src/a.ts'), '');
  assert.equal(W.strayCopy(['/b/one'], '/b/one/shared_files2/a'), '');
  assert.equal(W.strayCopy(['/b/one'], '/p/WIP_specs/a.md'), '');
  assert.equal(W.strayCopy([], '/p/WIP_specs/a.md'), '');
});

test('progress is read from a line near the top of the file', () => {
  assert.equal(W.progressOf('# Altitude hold\n\nprogress: 40\n'), 40);
  assert.equal(W.progressOf('Progress: 7%'), 7);
  assert.equal(W.progressOf('progress: 0'), 0);
  assert.equal(W.progressOf('progress: 250'), 100);
});

test('progress is not taken from prose, from a non-number or from far down the file', () => {
  assert.equal(W.progressOf('# Altitude hold'), undefined);
  assert.equal(W.progressOf('the progress: 40 of it'), undefined);
  assert.equal(W.progressOf('progress: most'), undefined);
  assert.equal(W.progressOf('\n'.repeat(30) + 'progress: 40'), undefined);
});

test('the specs of a folder are its .md files, by status, and are found by what a session types', (t) => {
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-workshop-'));
  t.after(() => fs.rmSync(main, { recursive: true, force: true }));
  assert.deepEqual(W.specsIn(main), []);
  const write = (file: string, text = '') => {
    fs.mkdirSync(path.dirname(path.join(main, file)), { recursive: true });
    fs.writeFileSync(path.join(main, file), text);
  };
  write('completed_specs/frame.md');
  write('WIP_specs/altitude-hold.md', '# Altitude hold\nprogress: 40\n');
  write('WIP_specs/radio/link.md');
  write('WIP_specs/notes.txt');
  write('todo_specs/link.md');
  write('docs/other.md');

  const all = W.specsIn(main);
  assert.deepEqual(
    all.map((s) => [s.group.key, s.name, s.progress]),
    [
      ['wip', 'altitude-hold.md', 40],
      ['wip', 'radio/link.md', undefined],
      ['todo', 'link.md', undefined],
      ['done', 'frame.md', undefined],
    ]
  );

  const called = (said: string) => W.specsCalled(all, said).map((s) => `${s.group.folder}/${s.name}`);
  const hold = ['WIP_specs/altitude-hold.md'];
  assert.deepEqual(called('altitude-hold.md'), hold);
  assert.deepEqual(called(' altitude-hold '), hold);
  assert.deepEqual(called('WIP_specs/altitude-hold.md'), hold);
  assert.deepEqual(called('./WIP_specs/altitude-hold'), hold);
  assert.deepEqual(called('radio/link'), ['WIP_specs/radio/link.md']);
  assert.deepEqual(called('link.md'), ['WIP_specs/radio/link.md', 'todo_specs/link.md']);
  assert.deepEqual(called('altitude'), []);
  assert.deepEqual(called(''), []);
});

test('a spec is found by its full path', (t) => {
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-workshop-'));
  t.after(() => fs.rmSync(main, { recursive: true, force: true }));
  fs.mkdirSync(path.join(main, 'WIP_specs'));
  const file = path.join(main, 'WIP_specs', 'altitude-hold.md');
  fs.writeFileSync(file, '');
  assert.deepEqual(
    W.specsCalled(W.specsIn(main), file).map((s) => s.name),
    ['altitude-hold.md']
  );
});

// ---------- what is remembered ----------
test('missing saved state reads as an empty workshop', () => {
  for (const saved of [undefined, null, 'x', 3, {}]) assert.deepEqual(W.read(saved), W.empty());
});

test('partial saved state keeps what it has and gains what it lacks', () => {
  const w = W.read({ v: 0, specs: { 'a.md': { holder: 'A', readers: [] } } });
  assert.equal(W.holderOf(w, 'a.md'), 'A');
  assert.deepEqual(w.artifacts, {});
  assert.deepEqual(w.merged, {});
  assert.equal(w.v, W.VERSION);
});

// ---------- who may do what ----------
test('the holder writes, a reader reads, and a session with nothing gets nothing', () => {
  const w = held();
  assert.equal(W.access(w, 'A', at('wip')), 'write');
  assert.equal(W.access(w, 'R', at('wip')), 'read');
  assert.equal(W.access(w, 'N', at('wip')), 'none');
  assert.equal(W.access(w, 'A', at('doing')), 'write');
  assert.equal(W.access(w, 'A', at('staging')), 'write');
});

test('nobody has access to a spec that was never given to anyone', () => {
  assert.equal(W.access(W.empty(), 'A', at('wip')), 'none');
  assert.equal(W.holderOf(W.empty(), 'altitude-hold.md'), '');
});

test('every session reads To do and Completed specs and none writes them', () => {
  const w = held(); // even the one recorded as its holder
  for (const key of ['todo', 'done'] as const)
    for (const who of ['A', 'R', 'N']) assert.equal(W.access(w, who, at(key)), 'read');
});

test('what is allowed is not refused', () => {
  const w = held();
  assert.equal(W.refusal(w, 'A', at('wip'), 'write', title), '');
  assert.equal(W.refusal(w, 'A', at('wip'), 'read', title), '');
  assert.equal(W.refusal(w, 'R', at('wip'), 'read', title), '');
  assert.equal(W.refusal(w, 'N', at('todo'), 'read', title), '');
  assert.equal(W.refusal(w, 'N', at('done'), 'read', title), '');
});

test('a reader that writes is told it can only read, who holds the spec and how to ask', () => {
  const said = W.refusal(held(), 'R', at('wip'), 'write', title);
  assert.match(said, /^Refused\. You can read altitude-hold\.md but not write it\./);
  assert.match(said, /"Session A" holds it/);
  assert.match(said, /workshop take altitude-hold\.md/);
});

test('a session with nothing is refused reading and writing, and told who holds the spec', () => {
  for (const wants of ['read', 'write'] as const) {
    const said = W.refusal(held(), 'N', at('wip'), wants, title);
    assert.match(said, /^Refused\. The session "Session A" holds altitude-hold\.md\./);
    assert.match(said, /workshop take altitude-hold\.md/);
  }
});

test('an unheld spec is refused with the news that nobody holds it', () => {
  for (const wants of ['read', 'write'] as const) {
    const said = W.refusal(W.empty(), 'N', at('doing'), wants, title);
    assert.match(said, /^Refused\. Nobody holds altitude-hold\.md\./);
    assert.match(said, /workshop take altitude-hold\.md/);
  }
});

test('writing a To do or Completed spec is refused without offering a take-over', () => {
  const todo = W.refusal(held(), 'A', at('todo'), 'write', title);
  assert.match(todo, /^Refused\. .*To do/);
  const done = W.refusal(held(), 'A', at('done'), 'write', title);
  assert.match(done, /^Refused\. .*Completed/);
  for (const said of [todo, done]) assert.doesNotMatch(said, /workshop take/);
});

test('a new spec may be created in WIP_specs and nowhere else', () => {
  assert.equal(W.refusal(W.empty(), 'N', at('wip', 'new.md'), 'create', title), '');
  for (const key of ['todo', 'doing', 'staging', 'done'] as const)
    assert.match(W.refusal(W.empty(), 'N', at(key, 'new.md'), 'create', title), /^Refused\. .*WIP_specs\//);
});

// ---------- the person's gestures ----------
test('passing a spec makes the old holder a reader', () => {
  const w = held();
  W.pass(w, 'altitude-hold.md', 'B');
  assert.equal(W.access(w, 'B', at('wip')), 'write');
  assert.equal(W.access(w, 'A', at('wip')), 'read');
  assert.equal(W.access(w, 'R', at('wip')), 'read');
});

test('a reader that is passed the spec is no longer listed as a reader', () => {
  const w = held();
  W.pass(w, 'altitude-hold.md', 'R');
  assert.equal(W.holderOf(w, 'altitude-hold.md'), 'R');
  assert.deepEqual(readersOf(w), ['A']);
});

test('passing a spec to the session that holds it changes nothing', () => {
  const w = held();
  W.pass(w, 'altitude-hold.md', 'A');
  assert.deepEqual(w, held());
});

test('letting a session read is remembered once and never makes the holder a reader', () => {
  const w = held();
  W.letRead(w, 'altitude-hold.md', 'R');
  W.letRead(w, 'altitude-hold.md', 'A');
  assert.deepEqual(readersOf(w), ['R']);
  assert.equal(W.access(w, 'A', at('wip')), 'write');
});

test('a session stopped from reading has nothing, and the holder keeps the spec', () => {
  const w = held();
  W.stopReading(w, 'altitude-hold.md', 'R');
  W.stopReading(w, 'unknown.md', 'R');
  assert.equal(W.access(w, 'R', at('wip')), 'none');
  assert.equal(W.access(w, 'A', at('wip')), 'write');
});

test('the session that creates a spec holds it, unless someone already does', () => {
  const w = W.empty();
  W.created(w, 'new.md', 'A');
  assert.equal(W.holderOf(w, 'new.md'), 'A');
  W.created(w, 'new.md', 'B');
  assert.equal(W.holderOf(w, 'new.md'), 'A');
  assert.equal(W.access(w, 'B', at('wip', 'new.md')), 'none');
});

test('a spec moved between held statuses keeps who it had', () => {
  const w = held();
  W.moved(w, 'altitude-hold.md', at('doing').group);
  W.moved(w, 'altitude-hold.md', at('staging').group);
  assert.deepEqual(w, held());
});

test('a spec moved to To do or Completed has no holder and no readers left', () => {
  for (const key of ['todo', 'done'] as const) {
    const w = held();
    W.moved(w, 'altitude-hold.md', at(key).group);
    assert.equal(W.holderOf(w, 'altitude-hold.md'), '');
    assert.equal(W.access(w, 'R', at('doing')), 'none');
  }
});

test('a renamed spec keeps its holder and readers under the new name', () => {
  const w = held();
  W.renamed(w, 'altitude-hold.md', 'hover.md');
  assert.equal(W.holderOf(w, 'hover.md'), 'A');
  assert.deepEqual(readersOf(w, 'hover.md'), ['R']);
  assert.equal(W.holderOf(w, 'altitude-hold.md'), '');
});

// ---------- artifacts ----------
test('an artifact can have several owners', () => {
  const w = W.empty();
  assert.equal(W.owns(w, 'A', 'art'), false);
  W.give(w, 'art', 'A');
  W.give(w, 'art', 'B');
  W.give(w, 'art', 'B');
  assert.deepEqual(w.artifacts.art.owners, ['A', 'B']);
  assert.equal(W.owns(w, 'A', 'art'), true);
  assert.equal(W.owns(w, 'B', 'art'), true);
});

test('a shared artifact is owned by every session until it is shared no more', () => {
  const w = W.empty();
  W.give(w, 'art', 'A');
  W.share(w, 'art', true);
  assert.equal(W.owns(w, 'anyone', 'art'), true);
  W.share(w, 'art', false);
  assert.equal(W.owns(w, 'anyone', 'art'), false);
  assert.equal(W.owns(w, 'A', 'art'), true);
});

// ---------- sessions coming and going ----------
test('merging A into B gives B all that A had, and what was merged into A before', () => {
  const w = W.empty();
  W.pass(w, 'held.md', 'A');
  W.letRead(w, 'read.md', 'A');
  W.give(w, 'art', 'A');
  W.merge(w, 'Z', 'A');
  W.merge(w, 'Y', 'B');
  W.merge(w, 'A', 'B');
  assert.deepEqual(W.holdings(w, 'B'), {
    holds: ['held.md'],
    reads: ['read.md'],
    owns: ['art'],
    shared: [],
    merged: ['Y', 'Z', 'A'],
  });
  assert.deepEqual(W.holdings(w, 'A'), { holds: [], reads: [], owns: [], shared: [], merged: [] });
});

test('after a merge the holder is not also a reader, whichever of the two held the spec', () => {
  for (const [from, to] of [
    ['A', 'R'],
    ['R', 'A'],
  ]) {
    const w = held();
    W.merge(w, from, to);
    assert.equal(W.holderOf(w, 'altitude-hold.md'), to);
    assert.deepEqual(readersOf(w), []);
  }
});

test('merging a session into itself changes nothing', () => {
  const w = held();
  W.merge(w, 'A', 'A');
  assert.deepEqual(w, held());
});

test('a compacted copy has all that the session it replaced had', () => {
  const w = held();
  W.letRead(w, 'other.md', 'A');
  W.give(w, 'art', 'A');
  W.merge(w, 'Z', 'A');
  const had = W.holdings(w, 'A');
  W.replaced(w, 'A', 'A2');
  assert.deepEqual(W.holdings(w, 'A2'), had);
  assert.deepEqual(W.holdings(w, 'A'), { holds: [], reads: [], owns: [], shared: [], merged: [] });
  assert.deepEqual(readersOf(w), ['R']);
});

test('a deleted session leaves its specs unheld, and its reading and owning end', () => {
  const w = held();
  W.letRead(w, 'other.md', 'A');
  W.give(w, 'art', 'A');
  W.give(w, 'art', 'B');
  W.merge(w, 'A', 'A'); // nothing
  W.merge(w, 'Z', 'B');
  W.gone(w, 'A');
  W.gone(w, 'Z');
  assert.equal(W.holderOf(w, 'altitude-hold.md'), '');
  assert.deepEqual(readersOf(w), ['R']); // the readers stay
  assert.deepEqual(W.holdings(w, 'A'), { holds: [], reads: [], owns: [], shared: [], merged: [] });
  assert.equal(W.owns(w, 'B', 'art'), true);
  assert.deepEqual(W.holdings(w, 'B').merged, []);
});

test('holdings lists only what the session itself has, with the shared artifacts apart', () => {
  const w = held();
  W.pass(w, 'mine.md', 'R');
  W.give(w, 'art', 'R');
  W.give(w, 'theirs', 'A');
  W.share(w, 'all', true);
  assert.deepEqual(W.holdings(w, 'R'), {
    holds: ['mine.md'],
    reads: ['altitude-hold.md'],
    owns: ['art'],
    shared: ['all'],
    merged: [],
  });
});

test('the guide has the folder filled in wherever it is named', () => {
  assert.equal(W.guideFor('{{main}}/a {{main}}/b', '/p'), '/p/a /p/b');
});
