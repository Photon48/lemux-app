// The git under a spec: staging, the person's merge, and what is left over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as G from '../server/saves.js';
import { ONE_COPY } from '../server/workshop.js';
import { SPEC, begin, commit, mainMoves, project, put, read, sh } from './project.js';

test('staging sends all of it with main in it, and the pull request is ready under its line', async (t) => {
  const { r, web, other } = project(t);
  const at = await begin(r);
  put(at.path, 'new.txt', 'x');
  mainMoves(other, 'b.txt', 'b');
  const { saved, pr } = await G.stage(r, at, SPEC, 'feat(ui): add dark mode', at.pr);
  assert.equal(pr, 1);
  assert.deepEqual([web.prs[0].isDraft, web.prs[0].title], [false, 'feat(ui): add dark mode']);
  assert.equal((await r.hub!.pull({ number: 1, branch: '' }))?.headRefOid, saved.commit);
  mainMoves(other, 'new.txt', 'another');
  await r.hub!.draft(1, true);
  const no = await G.stage(r, at, SPEC, 'feat(ui): add dark mode', at.pr);
  assert.deepEqual(no.saved.collision, ['new.txt']);
  assert.equal(web.prs[0].isDraft, true);
});

test('completing: one commit on main, the spec filed, the main folder up to date, nothing left over', async (t) => {
  const { r, dir, far, other } = project(t);
  const at = await begin(r);
  for (const n of [1, 2, 3]) {
    put(at.path, 'new.txt', `${n}`);
    await G.save(r, at, `chore: save ${n}`, false);
  }
  await G.stage(r, at, SPEC, 'feat(ui): add dark mode', at.pr);
  assert.equal(await G.whereIs(r, at.branch, at.pr), 'open');
  assert.match(await G.tidy(r, at, at.pr), /not merged/);
  // the person has a draft of another spec open, and a file staged, in the main folder
  put(dir, 'WIP_specs/next_spec.md', '# Next');
  put(dir, 'staged.txt', 'mine');
  sh(dir, 'add', 'staged.txt');
  mainMoves(other, 'b.txt', 'b');
  await G.squash(r, at.branch, 'feat(ui): add dark mode', ONE_COPY, at.pr);
  assert.equal(await G.whereIs(r, at.branch, at.pr), 'merged');
  assert.equal(await G.bringUp(r), '');
  fs.mkdirSync(path.join(dir, 'completed_specs'));
  fs.renameSync(path.join(dir, 'todo_specs', SPEC), path.join(dir, 'completed_specs', SPEC));
  assert.equal(await G.fileSpec(r, SPEC, 'completed_specs', ONE_COPY), '');
  assert.equal(await G.tidy(r, at, at.pr), '');
  assert.deepEqual(sh(far, 'log', '--format=%s', 'main').split('\n'), [
    'docs(specs): add the completed dark mode spec',
    'feat(ui): add dark mode',
    'feat: something else',
    'feat: start',
  ]);
  assert.equal(read(dir, 'new.txt'), '3');
  assert.deepEqual(sh(dir, 'status', '--porcelain').split('\n').sort(), ['?? WIP_specs/', 'A  staged.txt']);
  assert.ok(!fs.existsSync(at.path));
  for (const d of [dir, far]) assert.equal(sh(d, 'branch', '--format=%(refname:short)'), 'main');
});

test('work on main that was never sent is not sent with a spec', async (t) => {
  const { r, dir, far } = project(t);
  commit(dir, 'mine.txt', 'mine', 'feat: mine');
  const before = sh(far, 'rev-parse', 'main');
  fs.mkdirSync(path.join(dir, 'completed_specs'));
  fs.renameSync(path.join(dir, 'todo_specs', SPEC), path.join(dir, 'completed_specs', SPEC));
  assert.match(await G.fileSpec(r, SPEC, 'completed_specs', ONE_COPY), /never sent/);
  assert.equal(sh(far, 'rev-parse', 'main'), before);
});

test('a folder with unsaved files, or a branch with work the merge did not have, is not removed', async (t) => {
  const { r } = project(t);
  const at = await begin(r);
  put(at.path, 'new.txt', 'x');
  await G.stage(r, at, SPEC, 'feat: x', at.pr);
  await G.squash(r, at.branch, 'feat: x', ONE_COPY, at.pr);
  put(at.path, '.env', 'KEY=1');
  assert.equal(await G.dirty(at.path), true);
  assert.notEqual(await G.tidy(r, at, at.pr), '');
  assert.equal(read(at.path, '.env'), 'KEY=1');
  fs.rmSync(path.join(at.path, '.env'));
  commit(at.path, 'late.txt', 'x', 'feat: late');
  assert.match(await G.tidy(r, at, at.pr), /did not have/);
  assert.ok(fs.existsSync(at.path));
});

test('with no remote all of it happens on this machine', async (t) => {
  const { r, dir } = project(t, { remote: false });
  const at = await begin(r);
  assert.equal(at.pr, undefined);
  put(at.path, 'new.txt', 'x');
  const { saved } = await G.stage(r, at, SPEC, 'feat: add dark mode');
  assert.equal(saved.unsent, '');
  assert.equal(await G.whereIs(r, at.branch), 'open');
  put(dir, 'WIP_specs/next_spec.md', '# Next');
  await G.squash(r, at.branch, 'feat: add dark mode', ONE_COPY);
  assert.equal(sh(dir, 'log', '--format=%s'), 'feat: add dark mode\nfeat: start');
  assert.equal(read(dir, 'new.txt'), 'x');
  assert.equal(await G.tidy(r, at), '');
  assert.equal(sh(dir, 'branch', '--format=%(refname:short)'), 'main');
});

test('with a remote that is not GitHub, main is merged here and sent', async (t) => {
  const { r: hubbed, dir, far, other } = project(t);
  const r: G.Repo = { ...hubbed, hub: undefined };
  const at = await begin(r);
  put(at.path, 'new.txt', 'x');
  await G.stage(r, at, SPEC, 'feat: add dark mode');
  mainMoves(other, 'b.txt', 'b');
  await G.squash(r, at.branch, 'feat: add dark mode', ONE_COPY);
  assert.deepEqual(sh(far, 'log', '--format=%s', 'main').split('\n').slice(0, 2), [
    'feat: add dark mode',
    'feat: something else',
  ]);
  assert.equal(read(dir, 'b.txt'), 'b');
  commit(at.path, 'late.txt', 'x', 'feat: late');
  assert.match(await G.tidy(r, at), /not in main/);
  sh(at.path, 'reset', '-q', '--hard', 'HEAD~1');
  assert.equal(await G.tidy(r, at), '');
  assert.equal(sh(far, 'branch', '--format=%(refname:short)'), 'main');
});

test('a pull request that main has overtaken is not merged, and says what to do', async (t) => {
  const { r, web, other } = project(t);
  const at = await begin(r);
  put(at.path, 'a.txt', 'one\nMINE\nthree\n');
  await G.stage(r, at, SPEC, 'feat: x', at.pr);
  mainMoves(other, 'a.txt', 'one\nTHEIRS\nthree\n');
  r.hub!.merge = () => Promise.reject(new G.No('GitHub said no: not mergeable'));
  await assert.rejects(G.squash(r, at.branch, 'feat: x', ONE_COPY, at.pr), /same lines.*back to In progress/);
  assert.equal(web.prs[0].state, 'OPEN');
});
