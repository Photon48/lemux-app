// The git under a spec: saves, main merged in, and going back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as G from '../server/saves.js';
import { begin, commit, mainMoves, project, put, read, sh } from './project.js';

test('a save takes all that git does not ignore but secrets, runs no hook, and is sent', async (t) => {
  const { r, dir, far } = project(t);
  const at = await begin(r);
  put(dir, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(dir, '.git/hooks/pre-commit'), 0o755);
  put(at.path, 'new.txt', 'x');
  put(at.path, 'web/.env', 'KEY=1');
  const x = await G.save(r, at, 'chore: save dark mode', false);
  assert.deepEqual([x.made, x.skipped, x.unsent], [true, ['web/.env'], '']);
  assert.equal(sh(far, 'rev-parse', 'dark-mode'), x.commit);
  assert.match(sh(far, 'ls-tree', '-r', '--name-only', 'dark-mode'), /new\.txt/);
  assert.doesNotMatch(sh(far, 'ls-tree', '-r', '--name-only', 'dark-mode'), /\.env/);
  assert.equal(read(at.path, 'web/.env'), 'KEY=1');
  const again = await G.save(r, at, 'chore: save dark mode', false);
  assert.deepEqual([again.made, again.commit], [false, x.commit]);
});

test('a save that cannot be sent is kept here, and the next one sends it', async (t) => {
  const { r, far } = project(t);
  const at = await begin(r);
  fs.renameSync(far, `${far}.away`);
  put(at.path, 'new.txt', 'x');
  const x = await G.save(r, at, 'chore: save', true);
  assert.equal(x.made, true);
  assert.notEqual(x.unsent, '');
  fs.renameSync(`${far}.away`, far);
  const y = await G.save(r, at, 'chore: save', true);
  assert.deepEqual([y.made, y.unsent], [false, '']);
  assert.equal(sh(far, 'rev-parse', 'dark-mode'), x.commit);
});

test('what was added to the branch on GitHub is taken in, not overwritten', async (t) => {
  const { r, other, far } = project(t);
  const at = await begin(r);
  sh(other, 'fetch', '-q');
  sh(other, 'checkout', '-q', 'dark-mode');
  commit(other, 'review.txt', 'from the review', 'fix: from the review');
  sh(other, 'push', '-q', 'origin', 'dark-mode');
  put(at.path, 'new.txt', 'x');
  assert.equal((await G.save(r, at, 'chore: save', false)).unsent, '');
  assert.equal(read(at.path, 'review.txt'), 'from the review');
  assert.match(sh(far, 'ls-tree', '--name-only', 'dark-mode'), /new\.txt[\s\S]*review\.txt/);
});

test('main is merged in when it moved', async (t) => {
  const { r, other } = project(t);
  const at = await begin(r);
  mainMoves(other, 'b.txt', 'b');
  put(at.path, 'new.txt', 'x');
  const x = await G.save(r, at, 'chore: save', true);
  assert.deepEqual(x.collision, []);
  assert.equal(read(at.path, 'b.txt'), 'b');
});

test('a collision merges nothing, half a merge is not saved, and a settled one is', async (t) => {
  const { r, other } = project(t);
  const at = await begin(r);
  mainMoves(other, 'a.txt', 'one\nTHEIRS\nthree\n');
  put(at.path, 'a.txt', 'one\nMINE\nthree\n');
  const x = await G.save(r, at, 'chore: save', true);
  assert.deepEqual([x.made, x.collision, x.unsent], [true, ['a.txt'], '']);
  assert.equal(read(at.path, 'a.txt'), 'one\nMINE\nthree\n');
  assert.equal(sh(at.path, 'status', '--porcelain'), '');
  // the session merges by itself, and its turn ends before it is through
  assert.throws(() => sh(at.path, ...G.mergeLine(r).split(' ').slice(1)));
  const half = await G.save(r, at, 'chore: save', true);
  assert.deepEqual([half.open, half.made], [['a.txt'], false]);
  put(at.path, 'a.txt', 'one\nBOTH\nthree\n');
  const done = await G.save(r, at, 'chore: save', true);
  assert.deepEqual([done.open, done.made, done.collision], [undefined, true, []]);
  assert.equal(sh(at.path, 'log', '-1', '--format=%P').split(' ').length, 2);
});

test('going back restores the files of a checkpoint, loses nothing and keeps what main brought', async (t) => {
  const { r, other } = project(t);
  const at = await begin(r);
  put(at.path, 'work.txt', 'at 40');
  const c = await G.save(r, at, 'chore: save at 40%', false);
  mainMoves(other, 'b.txt', 'b');
  put(at.path, 'work.txt', 'at 70');
  put(at.path, 'extra.txt', 'x');
  const later = await G.save(r, at, 'chore: save at 70%', true);
  const made = await G.back(r, at, c.commit, 'chore: go back');
  assert.equal(read(at.path, 'work.txt'), 'at 40');
  assert.ok(!fs.existsSync(path.join(at.path, 'extra.txt')));
  assert.equal(read(at.path, 'b.txt'), 'b');
  assert.equal(sh(at.path, 'rev-parse', `${made}~1`), later.commit);
  assert.equal(sh(at.path, 'status', '--porcelain'), '');
});
