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
const NONE = { holds: [], reads: [], overrides: [], owns: [], shared: [], merged: [], code: undefined };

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

test('a status is found by what a session types for it', () => {
  const called = (said: string) => W.groupCalled(said)?.key;
  assert.equal(called('draft'), 'wip');
  assert.equal(called('todo'), 'todo');
  assert.equal(called('To do'), 'todo');
  assert.equal(called('to-do'), 'todo');
  assert.equal(called('in-progress'), 'doing');
  assert.equal(called('In progress'), 'doing');
  assert.equal(called('in_progress_specs'), 'doing');
  assert.equal(called('staging'), 'staging');
  assert.equal(called('completed'), 'done');
  assert.equal(called('complete'), 'done');
  assert.equal(called('done'), 'done');
  assert.equal(called('later'), undefined);
  assert.equal(called(''), undefined);
  for (const g of W.GROUPS) assert.equal(called(W.WORD[g.key]), g.key);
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

test('a status or a percent line near the top of a spec is found, and prose is not', () => {
  assert.equal(W.saysStatus('# A\n\nstatus: draft\n'), 'status');
  assert.equal(W.saysStatus('Status: In progress\nprogress: 40'), 'status');
  assert.equal(W.saysStatus('# A\nprogress: 40%\n'), 'progress');
  assert.equal(W.saysStatus('# A\n\nIts status: unknown. The progress: slow.'), '');
  assert.equal(W.saysStatus('\n'.repeat(30) + 'status: draft'), '');
  assert.equal(W.saysStatus('status:'), '');
});

test('the percent line is taken out of a spec and the rest is left as it was', () => {
  assert.equal(W.withoutProgress('# A\n\nprogress: 40\n\nText.\n'), '# A\n\nText.\n');
  assert.equal(W.withoutProgress('progress: 40\n# A\n'), '# A\n');
  assert.equal(W.withoutProgress('# A\nprogress: 40\nText.'), '# A\nText.');
  assert.equal(W.withoutProgress('# A\n\nText.\n'), '# A\n\nText.\n');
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
    all.map((s) => [s.group.key, s.name]),
    [
      ['wip', 'altitude-hold.md'],
      ['wip', 'radio/link.md'],
      ['todo', 'link.md'],
      ['done', 'frame.md'],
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
  assert.deepEqual(w.code, []);
  assert.deepEqual(w.notes, {});
  assert.equal(w.v, W.VERSION);
});

// ---------- who may do what ----------
test('the holder writes its Draft, a reader reads, and a session with nothing gets nothing', () => {
  const w = held();
  assert.equal(W.access(w, 'A', at('wip')), 'write');
  assert.equal(W.access(w, 'R', at('wip')), 'read');
  assert.equal(W.access(w, 'N', at('wip')), 'none');
});

test('from To do on a spec is agreed: its holder reads it and does not write it', () => {
  const w = held();
  for (const key of ['todo', 'doing', 'staging'] as const) {
    assert.equal(W.access(w, 'A', at(key)), 'read', key);
    const said = W.refusal(w, 'A', at(key), 'write', title);
    assert.match(said, /^Refused\. altitude-hold\.md is .*its text is agreed/, key);
    assert.match(said, /workshop override altitude-hold\.md "<why>"/, key);
  }
  assert.equal(W.access(w, 'R', at('doing')), 'read');
  assert.equal(W.access(w, 'N', at('doing')), 'none');
  assert.equal(W.access(w, 'N', at('staging')), 'none');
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

test('a reader that writes is told who holds the spec, and the two ways there are', () => {
  const said = W.refusal(held(), 'R', at('wip'), 'write', title);
  assert.match(said, /^Refused\. The session "Session A" holds altitude-hold\.md\./);
  assert.match(said, /workshop override altitude-hold\.md "<why>"/);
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

test('writing a Completed spec is refused with the override and what it is not for', () => {
  for (const who of ['A', 'N']) {
    const done = W.refusal(held(), who, at('done'), 'write', title);
    assert.match(done, /^Refused\. altitude-hold\.md is Completed\./);
    assert.match(done, /workshop override altitude-hold\.md "<why>"/);
    assert.match(done, /changes the text only/);
    assert.match(done, /new work is a new spec/);
    assert.doesNotMatch(done, /workshop take/);
  }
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

test('a spec keeps its session and its readers from Draft to Staging, through To do', () => {
  const w = held();
  const path = ['wip', 'todo', 'doing', 'staging', 'doing', 'todo', 'wip', 'todo'] as const;
  path.slice(1).forEach((to, i) => {
    W.move(w, 'altitude-hold.md', path[i], to, W.PERSON, { branch: 'hover' });
    if (to === 'doing') W.setProgress(w, 'altitude-hold.md', 100);
    assert.equal(W.holderOf(w, 'altitude-hold.md'), 'A', to);
    assert.deepEqual(readersOf(w), ['R'], to);
  });
});

test('a Completed spec has no holder and no readers left, and stays at 100', () => {
  const w = held();
  W.setProgress(w, 'altitude-hold.md', 100);
  W.move(w, 'altitude-hold.md', 'staging', 'done', W.PERSON);
  assert.equal(W.holderOf(w, 'altitude-hold.md'), '');
  assert.deepEqual(readersOf(w), []);
  assert.equal(W.progressIn(w, 'altitude-hold.md'), 100);
});

test('a renamed spec keeps its holder, readers, percent and history under the new name', () => {
  const w = held();
  W.move(w, 'altitude-hold.md', 'todo', 'doing', 'A', { branch: 'hover' });
  W.setProgress(w, 'altitude-hold.md', 40);
  W.renamed(w, 'altitude-hold.md', 'hover.md');
  assert.equal(W.holderOf(w, 'hover.md'), 'A');
  assert.deepEqual(readersOf(w, 'hover.md'), ['R']);
  assert.equal(W.progressIn(w, 'hover.md'), 40);
  assert.deepEqual(
    w.specs['hover.md'].history?.map((e) => e.what),
    ['move', 'rename']
  );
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
    overrides: [],
    owns: ['art'],
    shared: [],
    merged: ['Y', 'Z', 'A'],
    code: undefined,
  });
  assert.deepEqual(W.holdings(w, 'A'), NONE);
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
  assert.deepEqual(W.holdings(w, 'A'), NONE);
  assert.deepEqual(readersOf(w), ['R']);
});

test('a compacted copy holds the spec the session had, whatever its status', () => {
  const path = ['wip', 'todo', 'doing', 'staging'] as const;
  path.forEach((key, i) => {
    const w = held();
    for (let n = 0; n < i; n++) {
      W.move(w, 'altitude-hold.md', path[n], path[n + 1], 'A', { branch: 'hover' });
      W.setProgress(w, 'altitude-hold.md', 100);
    }
    W.replaced(w, 'A', 'A2');
    assert.equal(W.holderOf(w, 'altitude-hold.md'), 'A2', key);
    assert.equal(W.access(w, 'A2', at(key)), key === 'wip' ? 'write' : 'read', key);
    assert.equal(W.mayMoveBy(w, 'altitude-hold.md', 'A2', title), '', key);
    W.replaced(w, 'A2', 'A'); // the compact is taken back
    assert.equal(W.holderOf(w, 'altitude-hold.md'), 'A', key);
  });
});

test('a compacted copy keeps the override and what the session was to be told', () => {
  const w = held();
  W.override(w, 'other.md', 'A', 'a link is dead');
  W.note(w, 'A', 'You no longer hold x.md.');
  W.replaced(w, 'A', 'A2');
  assert.equal(W.overriding(w, 'A2', 'other.md'), true);
  assert.equal(W.overriding(w, 'A', 'other.md'), false);
  assert.deepEqual(W.notesFor(w, 'A2'), ['You no longer hold x.md.']);
  assert.deepEqual(W.notesFor(w, 'A2'), []); // told once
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
  assert.deepEqual(W.holdings(w, 'A'), NONE);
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
    overrides: [],
    owns: ['art'],
    shared: ['all'],
    merged: [],
    code: undefined,
  });
});

test('the guide has the folder filled in wherever it is named', () => {
  assert.equal(W.guideFor('{{main}}/a {{main}}/b', '/p'), '/p/a /p/b');
});

// ---------- the moves there are ----------
const SPEC = 'altitude-hold.md';
const KEYS = ['wip', 'todo', 'doing', 'staging', 'done'] as const;
// every fact in its favour: built, merged, with a session and a branch
const READY: W.Facts = { progress: 100, holder: 'A', branch: 'hover', pr: 'merged' };
const may = (from: W.Key, to: W.Key, facts: W.Facts = READY) =>
  W.mayMove(SPEC, at(from).group, at(to).group, facts);

test('the table: every move from every status, with every fact in its favour', () => {
  const OK = '';
  const table: Record<W.Key, Partial<Record<W.Key, RegExp | ''>>> = {
    wip: {
      todo: OK,
      doing: /agreed in To do first/,
      staging: /agreed in To do first/,
      done: /agreed in To do first/,
    },
    todo: { wip: OK, doing: OK, staging: /has not been built/, done: /has not been built/ },
    doing: { wip: OK, todo: OK, staging: OK, done: OK },
    staging: { wip: OK, todo: OK, doing: OK, done: OK },
    done: {
      wip: /Completed stays/,
      todo: /Completed stays/,
      doing: /Completed stays/,
      staging: /Completed stays/,
    },
  };
  for (const from of KEYS)
    for (const to of KEYS) {
      if (from === to) continue;
      const want = table[from][to];
      assert.notEqual(want, undefined, `${from} to ${to} is in the table`);
      if (want === '') assert.equal(may(from, to), '', `${from} to ${to}`);
      else {
        assert.match(may(from, to), want!, `${from} to ${to}`);
        assert.match(may(from, to), /^Refused\./, `${from} to ${to}`);
      }
    }
});

test('a move to where the spec is already is no move', () => {
  for (const key of KEYS) assert.match(may(key, key), /already/);
});

test('a spec is Completed only at 100, from In progress and from Staging', () => {
  for (const from of ['doing', 'staging'] as const) {
    assert.match(
      may(from, 'done', { ...READY, progress: 80 }),
      /^Refused\. altitude-hold\.md is at 80%\. A spec is Completed only at 100%/
    );
    assert.match(may(from, 'done', { ...READY, progress: undefined }), /has no percent yet/);
    assert.equal(may(from, 'done', { ...READY, progress: 100 }), '');
  }
});

test('a spec is moved to Staging only at 100', () => {
  const said = may('doing', 'staging', { ...READY, progress: 99 });
  assert.match(said, /is at 99%\. A spec is moved to Staging only at 100%/);
  assert.match(said, /workshop progress altitude-hold\.md 100/);
});

test('a spec whose pull request is open is not Completed; merged, or with none, it is', () => {
  assert.match(
    may('staging', 'done', { ...READY, pr: 'open' }),
    /pull request of altitude-hold\.md is not merged yet/
  );
  assert.equal(may('staging', 'done', { ...READY, pr: 'merged' }), '');
  assert.equal(may('staging', 'done', { ...READY, pr: 'none' }), '');
  assert.equal(may('doing', 'staging', { ...READY, pr: 'open' }), ''); // Staging is where it waits to be merged
});

test('a spec is started only with a session to build it, and a branch', () => {
  assert.match(
    may('todo', 'doing', { ...READY, holder: '' }),
    /needs a session to build it\. Run: workshop move/
  );
  // the person is told the reason, not a command
  const person = W.mayMove(SPEC, at('todo').group, at('doing').group, { ...READY, holder: '' }, false);
  assert.match(person, /needs a session to build it\. Drag it onto a session\.$/);
  assert.doesNotMatch(
    W.mayMove(SPEC, at('doing').group, at('done').group, { ...READY, progress: 5 }, false),
    /workshop/
  );
  assert.match(may('todo', 'doing', { ...READY, branch: undefined }), /No branch was found/);
  assert.equal(may('todo', 'doing', { holder: 'A', branch: '' }), ''); // the main checkout is a branch too
  assert.equal(may('staging', 'doing', {}), ''); // back from Staging needs nothing
});

test('the moves that need nothing are made whatever the percent', () => {
  for (const [from, to] of [
    ['wip', 'todo'],
    ['todo', 'wip'],
    ['doing', 'todo'],
    ['doing', 'wip'],
    ['staging', 'doing'],
    ['staging', 'todo'],
    ['staging', 'wip'],
  ] as const)
    assert.equal(may(from, to, {}), '', `${from} to ${to}`);
});

test('a session moves the spec it holds and one nobody holds, and not another session’s', () => {
  const w = held();
  assert.equal(W.mayMoveBy(w, SPEC, 'A', title), '');
  assert.equal(W.mayMoveBy(w, 'free.md', 'N', title), '');
  const said = W.mayMoveBy(w, SPEC, 'N', title);
  assert.match(
    said,
    /^Refused\. The session "Session A" holds altitude-hold\.md, so it is not yours to move/
  );
  assert.match(said, /workshop take altitude-hold\.md/);
});

test('a session that moves a spec nobody holds into Draft or In progress holds it', () => {
  for (const [from, to] of [
    ['todo', 'wip'],
    ['todo', 'doing'],
  ] as const) {
    const w = W.empty();
    W.move(w, SPEC, from, to, 'N', { branch: 'hover' });
    assert.equal(W.holderOf(w, SPEC), 'N', to);
  }
  const w = W.empty();
  W.move(w, SPEC, 'wip', 'todo', 'N');
  assert.equal(W.holderOf(w, SPEC), '');
  W.move(w, SPEC, 'todo', 'wip', W.PERSON);
  assert.equal(W.holderOf(w, SPEC), ''); // the person moving it gives it to nobody
});

test('the person starting a spec with another session passes it, and the one that had it reads it', () => {
  const w = held();
  W.move(w, SPEC, 'todo', 'doing', W.PERSON, { holder: 'B', branch: 'hover' });
  assert.equal(W.holderOf(w, SPEC), 'B');
  assert.deepEqual(readersOf(w), ['R', 'A']);
  assert.equal(w.specs[SPEC].branch, 'hover');
});

// ---------- the percent ----------
test('a spec gets its percent when it is started, and loses it when it goes back to Draft', () => {
  const w = held();
  assert.equal(W.progressIn(w, SPEC), undefined);
  W.move(w, SPEC, 'wip', 'todo', 'A');
  assert.equal(W.progressIn(w, SPEC), undefined);
  W.move(w, SPEC, 'todo', 'doing', 'A', { branch: 'hover' });
  assert.equal(W.progressIn(w, SPEC), 0);
  W.setProgress(w, SPEC, 40);
  W.move(w, SPEC, 'doing', 'todo', 'A');
  assert.equal(W.progressIn(w, SPEC), 40); // paused: kept
  W.move(w, SPEC, 'todo', 'doing', 'A', { branch: 'hover' });
  assert.equal(W.progressIn(w, SPEC), 40); // and not started again from nothing
  W.move(w, SPEC, 'doing', 'wip', 'A');
  assert.equal(W.progressIn(w, SPEC), undefined);
  assert.equal(w.specs[SPEC].history?.at(-1)?.progress, 40); // the history keeps what was removed
});

test('the percent is set by the holder, and only while the spec is In progress', () => {
  const w = held();
  assert.equal(W.mayProgress(w, 'A', at('doing'), 40, title), '');
  assert.equal(W.mayProgress(w, 'A', at('doing'), 0, title), '');
  assert.equal(W.mayProgress(w, 'A', at('doing'), 100, title), '');
  assert.match(W.mayProgress(w, 'A', at('wip'), 40, title), /^Refused\. .*a Draft has no percent/);
  assert.match(
    W.mayProgress(w, 'A', at('todo'), 40, title),
    /^Refused\. .*in To do, where its percent does not change/
  );
  const staging = W.mayProgress(w, 'A', at('staging'), 40, title);
  assert.match(staging, /^Refused\. .*in Staging, where its percent does not change/);
  assert.match(staging, /workshop move altitude-hold\.md in-progress/);
  assert.match(W.mayProgress(w, 'A', at('done'), 40, title), /^Refused\. .*Completed, at 100%/);
  assert.match(W.mayProgress(w, 'R', at('doing'), 40, title), /^Refused\. The session "Session A" holds/);
  assert.match(W.mayProgress(W.empty(), 'N', at('doing'), 40, title), /^Refused\. Nobody holds/);
  for (const n of [-1, 101, 4.5, NaN])
    assert.match(W.mayProgress(w, 'A', at('doing'), n, title), /whole number from 0 to 100/);
});

test('the percent of an older spec is read into the records once, and a Draft has none', () => {
  const w = W.empty();
  W.migrated(w, 'a.md', 'doing', 40);
  W.migrated(w, 'a.md', 'doing', 70); // not twice
  W.migrated(w, 'b.md', 'wip', 40);
  W.migrated(w, 'c.md', 'todo', 30);
  W.migrated(w, 'd.md', 'done', 80);
  assert.equal(W.progressIn(w, 'a.md'), 40);
  assert.equal(W.progressIn(w, 'b.md'), undefined);
  assert.equal(W.progressIn(w, 'c.md'), 30);
  assert.equal(W.progressIn(w, 'd.md'), 100);
});

// ---------- an override ----------
test('an override opens the text of an agreed spec to its holder, with a reason', () => {
  const w = held();
  assert.match(W.mayOverride(w, 'A', at('doing'), ''), /^Refused\. An override needs a reason/);
  assert.match(W.mayOverride(w, 'A', at('doing'), '   '), /^Refused\. An override needs a reason/);
  assert.equal(W.mayOverride(w, 'A', at('doing'), 'the port changed'), '');
  W.override(w, SPEC, 'A', 'the port changed', 5);
  for (const key of ['todo', 'doing', 'staging', 'done'] as const) {
    assert.equal(W.access(w, 'A', at(key)), 'write', key);
    assert.equal(W.refusal(w, 'A', at(key), 'write', title), '', key);
  }
  assert.deepEqual(w.specs[SPEC].history, [{ at: 5, by: 'A', what: 'override', why: 'the port changed' }]);
});

test('an override opens a spec that is not the session’s, a Completed one and a Draft included', () => {
  const w = held();
  for (const key of KEYS) assert.equal(W.mayOverride(w, 'N', at(key), 'bookkeeping'), '', key);
  W.override(w, SPEC, 'N', 'bookkeeping');
  assert.equal(W.access(w, 'N', at('wip')), 'write');
  assert.equal(W.access(w, 'N', at('done')), 'write');
  assert.equal(W.access(w, 'R', at('done')), 'read'); // one session's override is not another's
  assert.equal(W.holderOf(w, SPEC), 'A'); // and it stays its holder's
});

test('the holder of a Draft needs no override', () => {
  assert.match(W.mayOverride(held(), 'A', at('wip'), 'why'), /No override is needed/);
});

test('an override gives the text and nothing else: no move, no percent, no code', () => {
  const w = held();
  W.override(w, SPEC, 'N', 'bookkeeping');
  assert.match(W.mayMoveBy(w, SPEC, 'N', title), /^Refused\. .*not yours to move/);
  assert.match(W.mayProgress(w, 'N', at('doing'), 50, title), /^Refused\./);
  const specs = [{ ...at('doing'), file: '/p/in_progress_specs/altitude-hold.md' }];
  assert.match(W.mayBuild(w, 'N', 'hover', [], specs, title), /^Refused\./);
});

test('an override closes when the session says so, when its turn ends and when the spec moves', () => {
  let w = held();
  W.override(w, SPEC, 'N', 'one');
  assert.equal(W.overrideDone(w, SPEC, 'N'), true);
  assert.equal(W.overrideDone(w, SPEC, 'N'), false);
  assert.equal(W.overriding(w, 'N', SPEC), false);

  W.override(w, SPEC, 'N', 'two');
  W.override(w, 'other.md', 'N', 'three');
  W.override(w, SPEC, 'A', 'its own');
  assert.deepEqual(W.turnEnded(w, 'N').sort(), ['altitude-hold.md', 'other.md']);
  assert.equal(W.overriding(w, 'N', SPEC), false);
  assert.equal(W.overriding(w, 'A', SPEC), true); // another session's turn has not ended
  assert.deepEqual(W.turnEnded(w, 'N'), []);

  w = held();
  W.override(w, SPEC, 'N', 'four');
  W.move(w, SPEC, 'wip', 'todo', 'A');
  assert.equal(W.overriding(w, 'N', SPEC), false);
});

// ---------- history ----------
test('every move is a line of the spec’s history: when, who, from where to where, at what percent', () => {
  const w = held();
  W.move(w, SPEC, 'wip', 'todo', W.PERSON, { at: 1 });
  W.move(w, SPEC, 'todo', 'doing', 'A', { at: 2, branch: 'hover' });
  W.setProgress(w, SPEC, 100);
  W.move(w, SPEC, 'doing', 'staging', 'A', { at: 3 });
  assert.deepEqual(w.specs[SPEC].history, [
    { at: 1, by: 'person', what: 'move', from: 'wip', to: 'todo' },
    { at: 2, by: 'A', what: 'move', from: 'todo', to: 'doing' },
    { at: 3, by: 'A', what: 'move', from: 'doing', to: 'staging', progress: 100 },
  ]);
  assert.equal(W.isSession('A'), true);
  for (const by of [W.PERSON, W.OUTSIDE, 'app']) assert.equal(W.isSession(by), false);
});

// ---------- moves made outside the app ----------
const files = (...all: [W.Key, string][]): W.SpecFile[] =>
  all.map(([key, name]) => ({ ...at(key, name), file: `/p/${at(key).group.folder}/${name}` }));

test('a spec found where the table lets it go was moved outside the app, and is taken as moved', () => {
  const w = held();
  W.seen(w, files(['wip', SPEC]));
  W.seen(w, files(['todo', SPEC]), 9);
  assert.equal(w.specs[SPEC].seen, 'todo');
  assert.deepEqual(w.specs[SPEC].history, [{ at: 9, by: 'outside', what: 'move', from: 'wip', to: 'todo' }]);
  assert.equal(W.strayed(w, at('todo')), undefined);
  assert.equal(W.holderOf(w, SPEC), 'A');
});

test('a spec found where the table does not let it go is strayed until it is put back', () => {
  const w = held();
  W.seen(w, files(['wip', SPEC]));
  W.seen(w, files(['done', SPEC]));
  assert.equal(w.specs[SPEC].seen, 'wip'); // not taken as moved
  assert.deepEqual(W.strayed(w, at('done')), {
    from: 'wip',
    why: 'altitude-hold.md is a Draft. A Draft is agreed in To do first.',
  });
  assert.equal(W.holderOf(w, SPEC), 'A'); // and nothing of it is lost meanwhile
  W.putBack(w, SPEC, 4);
  W.seen(w, files(['wip', SPEC]));
  assert.equal(W.strayed(w, at('wip')), undefined);
  assert.deepEqual(w.specs[SPEC].history?.at(-1), { at: 4, by: 'person', what: 'put back', to: 'wip' });
});

test('a spec moved outside the app to Completed below 100 is strayed', () => {
  const w = held();
  W.seen(w, files(['doing', SPEC]));
  W.setProgress(w, SPEC, 80);
  W.seen(w, files(['done', SPEC]));
  assert.match(W.strayed(w, at('done'))?.why ?? '', /is at 80%\. A spec is Completed only at 100%/);
});

test('a spec the app sees for the first time is where it is, and one whose file is gone is forgotten', () => {
  const w = W.empty();
  W.seen(w, files(['staging', 'old.md'], ['wip', 'new.md']));
  assert.equal(w.specs['old.md'].seen, 'staging');
  assert.equal(W.strayed(w, at('staging', 'old.md')), undefined);
  W.seen(w, files(['wip', 'new.md']));
  assert.equal(w.specs['old.md'], undefined);
});

// ---------- code follows the spec ----------
const building = () => {
  const w = held();
  W.move(w, SPEC, 'todo', 'doing', 'A', { branch: 'hover' });
  return w;
};
const build = (w: W.Workshop, who: string, branch: string, key: W.Key = 'doing', above: string[] = []) =>
  W.mayBuild(w, who, branch, above, files([key, SPEC]), title);

test('a session changes code while it holds a spec that is In progress, on that spec’s branch', () => {
  const w = building();
  assert.equal(build(w, 'A', 'hover'), '');
  const other = build(w, 'A', 'main');
  assert.match(
    other,
    /^Refused\. altitude-hold\.md is built on the branch hover, and this is the branch main/
  );
  assert.match(other, /workshop branch altitude-hold\.md/);
  assert.match(build(w, 'A', ''), /this is the main checkout/);
});

test('a session whose spec is not In progress changes no code, and is told its next step', () => {
  const w = building();
  assert.match(
    build(w, 'A', 'hover', 'wip'),
    /^Refused\. altitude-hold\.md is a Draft, and a Draft is not built/
  );
  const todo = build(w, 'A', 'hover', 'todo');
  assert.match(todo, /^Refused\. altitude-hold\.md is in To do/);
  assert.match(todo, /workshop move altitude-hold\.md in-progress/);
  const staging = build(w, 'A', 'hover', 'staging');
  assert.match(staging, /^Refused\. altitude-hold\.md is in Staging, where the code is closed too/);
  assert.match(staging, /workshop move altitude-hold\.md in-progress/);
  assert.match(build(w, 'A', 'hover', 'done'), /^Refused\. You hold no spec that is In progress/);
});

test('a session with no spec changes no code, a reader of one included', () => {
  const w = building();
  for (const who of ['R', 'N']) {
    const said = build(w, who, 'hover');
    assert.match(
      said,
      /^Refused\. You hold no spec that is In progress, so you cannot change the project/,
      who
    );
  }
});

test('a side quest changes code under the spec of the session it came from', () => {
  const w = building();
  assert.equal(build(w, 'Q', 'hover', 'doing', ['A']), '');
  assert.equal(build(w, 'Q2', 'hover', 'doing', ['Q', 'A']), ''); // a side quest of a side quest
  assert.match(
    build(w, 'Q', 'main', 'doing', ['A']),
    /^Refused\. .*built on the branch hover.*held by "Session A"/
  );
  assert.match(build(w, 'Q', 'hover', 'staging', ['A']), /^Refused\./);
  assert.match(W.mayMoveBy(w, SPEC, 'Q', title), /^Refused\./); // and the spec is not its to move
});

// ---------- a change outside a spec ----------
const OFFER =
  'For a change that builds nothing and leaves the three reasons true, run: workshop override code "<why>"';
const mayCode = (w: W.Workshop, who: string, branch: string, key: W.Key = 'doing', above: string[] = []) =>
  W.mayOverrideCode(w, who, branch, 'bring it up to date', above, files([key, SPEC]), title);

test('a code override opens one branch to one session, until it says done', () => {
  const w = building();
  assert.equal(mayCode(w, 'N', 'main'), '');
  W.overrideCode(w, 'N', 'main', 'bring it up to date', 5);
  assert.equal(build(w, 'N', 'main'), '');
  assert.match(build(w, 'N', 'other'), /^Refused\./);
  assert.match(build(w, 'R', 'main'), /^Refused\./);
  assert.match(build(w, 'Q', 'main', 'doing', ['N']), /^Refused\./); // a side quest does not get its parent's
  assert.equal(W.codeDone(w, 'N'), true);
  assert.equal(W.codeDone(w, 'N'), false);
  assert.match(build(w, 'N', 'main'), /^Refused\./);
  assert.deepEqual(w.code, [{ by: 'N', branch: 'main', why: 'bring it up to date', at: 5 }]); // and it is kept
});

test('a code override opens no spec’s text, and a spec’s override no code', () => {
  const w = building();
  W.overrideCode(w, 'N', 'main', 'why');
  assert.equal(W.access(w, 'N', at('doing')), 'none');
  W.override(w, SPEC, 'R', 'why');
  assert.match(build(w, 'R', 'main'), /^Refused\./);
});

test('the end of a turn closes a code override, and the next write is told how to open one', () => {
  const w = building();
  W.overrideCode(w, 'N', 'main', 'one');
  W.overrideCode(w, 'R', 'main', 'two');
  W.turnEnded(w, 'N');
  assert.ok(build(w, 'N', 'main').endsWith(OFFER));
  assert.equal(build(w, 'R', 'main'), ''); // another session's turn has not ended
});

test('a code override is refused with no reason, on a branch being built, and in Staging', () => {
  const w = building();
  for (const why of ['', '  '])
    assert.equal(
      W.mayOverrideCode(w, 'N', 'main', why, [], [], title),
      'Refused. An override needs a reason. Run: workshop override code "<why>"'
    );
  assert.equal(
    mayCode(w, 'N', 'hover'),
    `Refused. ${SPEC} is being built on this branch by "Session A". Its code is that session's to change.`
  );
  for (const who of ['A', 'N'])
    assert.equal(
      mayCode(w, who, 'hover', 'staging'),
      `Refused. ${SPEC} is in Staging on this branch. To change it, move it back: workshop move ${SPEC} in-progress`
    );
  const own = `You are building ${SPEC} here. No override is needed.`;
  assert.equal(mayCode(w, 'A', 'hover'), own);
  assert.equal(mayCode(w, 'Q', 'hover', 'doing', ['A']), own);
  assert.equal(mayCode(w, 'N', 'hover', 'done'), ''); // Completed: the branch is nobody's
  assert.equal(mayCode(w, 'A', 'main'), ''); // its own spec is built elsewhere
});

test('a code override does not outlast a spec started on its branch, or put in Staging there', () => {
  const w = held();
  W.overrideCode(w, 'N', 'hover', 'why');
  assert.equal(build(w, 'N', 'hover', 'todo'), '');
  W.move(w, SPEC, 'todo', 'doing', 'A', { branch: 'hover' });
  assert.match(build(w, 'N', 'hover'), /^Refused\./);
  assert.match(build(w, 'N', 'hover', 'staging'), /^Refused\./);
});

test('every refusal of the code rule offers the override, but on a branch another session builds', () => {
  const w = building();
  for (const key of ['wip', 'todo', 'staging', 'done'] as const)
    assert.ok(build(w, 'A', 'hover', key).endsWith(OFFER), key);
  assert.ok(build(w, 'A', 'main').endsWith(OFFER));
  assert.ok(build(w, 'N', 'main').endsWith(OFFER));
  assert.ok(!build(w, 'N', 'hover').includes(OFFER));
});

test('a compact and a merge carry an open code override, and a deleted session leaves none open', () => {
  const w = W.empty();
  W.overrideCode(w, 'N', 'main', 'why', 5);
  W.replaced(w, 'N', 'N2');
  assert.equal(build(w, 'N2', 'main'), '');
  assert.match(build(w, 'N', 'main'), /^Refused\./);
  W.merge(w, 'N2', 'B');
  assert.equal(build(w, 'B', 'main'), '');
  W.gone(w, 'B');
  assert.equal(W.codeOpen(w, 'B'), undefined);
  assert.deepEqual(w.code, [{ by: 'B', branch: 'main', why: 'why', at: 5 }]);
});

test('opening code on another branch closes the one before, and the last five are listed newest first', () => {
  const w = W.empty();
  for (const n of [1, 2, 3, 4, 5, 6, 7]) W.overrideCode(w, 'N', `b${n}`, `why ${n}`, n);
  W.overrideCode(w, 'R', 'main', 'another session’s');
  assert.equal(W.codeOpen(w, 'N')?.branch, 'b7');
  assert.match(build(w, 'N', 'b6'), /^Refused\./);
  assert.deepEqual(
    W.codeLately(w, 'N').map((o) => o.at),
    [7, 6, 5, 4, 3]
  );
});

test('older records with a free hand load, and lose it', () => {
  const w = W.read({ v: 2, free: ['A'], specs: {} });
  assert.deepEqual(w, W.empty());
  assert.match(build(w, 'A', 'main'), /^Refused\./);
});

// ---------- what a session is told ----------
test('a note is told once, to the session it is for', () => {
  const w = W.empty();
  W.note(w, 'A', 'one');
  W.note(w, 'A', 'two');
  W.note(w, 'B', 'three');
  assert.deepEqual(W.notesFor(w, 'A'), ['one', 'two']);
  assert.deepEqual(W.notesFor(w, 'A'), []);
  assert.deepEqual(W.notesFor(w, 'B'), ['three']);
});

test('a deleted session’s override closes', () => {
  const w = held();
  W.override(w, SPEC, 'N', 'why');
  W.gone(w, 'N');
  assert.equal(W.overriding(w, 'N', SPEC), false);
});

test('a pass is a line of the spec’s history, and passing to its holder is not', () => {
  const w = held();
  W.handed(w, SPEC, 'B', W.PERSON, 7);
  W.handed(w, SPEC, 'B', W.PERSON, 8);
  assert.equal(W.holderOf(w, SPEC), 'B');
  assert.deepEqual(readersOf(w), ['R', 'A']);
  assert.deepEqual(w.specs[SPEC].history, [{ at: 7, by: 'person', what: 'pass', session: 'B' }]);
});

// ---------- what was saved ----------
const HERE = { folder: '/p/x', main: 'main', merge: 'git merge origin/main' };
const SAVE = { commit: 'c1', made: true, skipped: [], unsent: '' };
test('a collision and left-out files are told once, and are gone from the record when they are gone', () => {
  const w = W.empty();
  const hit = { ...SAVE, collision: ['a.ts'], skipped: ['.env'] };
  const [one, two] = W.saved(w, 'x.md', hit, HERE, 5);
  assert.match(one, /main and x\.md changed the same lines: a\.ts\. In \/p\/x run: git merge origin\/main/);
  assert.match(two, /look like secrets: \.env/);
  assert.deepEqual(W.saved(w, 'x.md', hit, HERE), []);
  W.saved(w, 'x.md', SAVE, HERE); // a save that did not look at main says nothing of the collision
  assert.deepEqual(w.specs['x.md'].collision, ['a.ts']);
  W.saved(w, 'x.md', { ...SAVE, made: false, collision: [] }, HERE, 9);
  assert.equal(w.specs['x.md'].collision, undefined);
  assert.equal(w.specs['x.md'].skipped, undefined);
});
test('a merge that is not finished is told, and changes nothing on the record', () => {
  const w = W.empty();
  assert.match(W.saved(w, 'x.md', { ...SAVE, open: ['a.ts'] }, HERE)[0], /a\.ts still have both sides/);
  assert.equal(w.specs['x.md'].saved, undefined);
});
test('a checkpoint sets the percent, and the last one at a percent is the one gone back to', () => {
  const w = W.empty();
  W.checkpoint(w, 'x.md', { percent: 40, commit: 'c1', at: 1 });
  W.checkpoint(w, 'x.md', { percent: 70, commit: 'c2', at: 2, note: 'the toggle works' });
  W.checkpoint(w, 'x.md', { percent: 40, commit: 'c3', at: 3 });
  assert.equal(W.checkpointAt(w, 'x.md', 40)?.commit, 'c3');
  assert.equal(W.checkpointAt(w, 'x.md', 50), undefined);
  W.wentBack(w, 'x.md', { percent: 70, commit: 'c4', at: 4 }, 'A');
  assert.equal(w.specs['x.md'].progress, 70);
  assert.deepEqual(w.specs['x.md'].history, [{ at: 4, by: 'A', what: 'back', why: '70%', progress: 40 }]);
});
test('a spec built on another branch leaves what was saved on the one before', () => {
  const w = W.empty();
  W.builtOn(w, 'x.md', 'one');
  W.checkpoint(w, 'x.md', { percent: 40, commit: 'c1', at: 1 });
  W.builtOn(w, 'x.md', 'one');
  assert.equal(w.specs['x.md'].checkpoints?.length, 1);
  W.builtOn(w, 'x.md', 'two');
  assert.equal(w.specs['x.md'].checkpoints, undefined);
  assert.equal(W.branchTaken(w, 'two', 'y.md'), true);
  assert.equal(W.branchTaken(w, 'two', 'x.md'), false);
});
test('a pull request closed without merging does not make a spec Completed', () => {
  assert.match(may('staging', 'done', { ...READY, pr: 'closed' }), /closed and not merged/);
});
