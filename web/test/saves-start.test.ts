// The git under a spec: its names, and starting one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as G from '../server/saves.js';
import { ONE_COPY } from '../server/workshop.js';
import { SPEC, begin, commit, project, put, read, sh } from './project.js';

test('names: the branch, the words and the line on main are read from the spec’s name', () => {
  assert.equal(G.branchFor('dark_mode_spec.md'), 'dark-mode');
  assert.equal(G.branchFor('ui/Dark Mode-spec.md'), 'ui-dark-mode');
  assert.equal(G.wordsOf('altitude-hold.md'), 'altitude hold');
  assert.equal(G.fallbackSubject('dark_mode_spec.md'), 'feat: dark mode');
  for (const good of ['feat: add it', 'fix(api)!: drop x']) assert.equal(G.badSubject(good), '');
  assert.match(G.badSubject('added dark mode'), /starts with a type/);
  assert.match(G.badSubject(`feat: ${'x'.repeat(70)}`), /72 is the most/);
});

test('the repository on GitHub is read from the remote’s address', () => {
  for (const url of [
    'https://github.com/a/b.git',
    'https://github.com/a/b',
    'git@github.com:a/b.git',
    'ssh://git@github.com/a/b.git',
    'https://user:word@github.com/a/b.git',
  ])
    assert.equal(G.githubOf(url), 'a/b');
  for (const url of ['https://gitlab.com/a/b.git', '/tmp/b.git', 'https://example.com/github.com/a'])
    assert.equal(G.githubOf(url), '');
});

test('files that look like secrets are known by name, and examples of them are not', () => {
  for (const f of [
    '.env',
    'web/.env.local',
    'deploy/server.pem',
    'id_rsa',
    'service-account-x.json',
    '.netrc',
  ])
    assert.equal(G.isSecret(f), true, f);
  for (const f of [
    '.env.example',
    '.env.sample',
    'src/keys.ts',
    'environment.ts',
    'id_rsa.pub',
    'keyboard.md',
  ])
    assert.equal(G.isSecret(f), false, f);
});

test('starting makes the branch, its folder without the one-copy folders, and a draft pull request', async (t) => {
  const { r, dir, far, web } = project(t);
  const at = await begin(r);
  assert.equal(at.branch, 'dark-mode');
  assert.equal(at.path, path.join(dir, '.claude/worktrees/dark-mode'));
  assert.equal(at.pr, 1);
  assert.deepEqual([web.prs[0].isDraft, web.prs[0].title], [true, 'dark mode']);
  assert.ok(fs.existsSync(path.join(at.path, 'a.txt')));
  assert.ok(!fs.existsSync(path.join(at.path, 'todo_specs')));
  assert.equal(sh(far, 'rev-parse', 'dark-mode'), sh(at.path, 'rev-parse', 'HEAD'));
  assert.equal(sh(dir, 'status', '--porcelain'), ''); // the folder is not one of main's changes
});

test('a name that is taken gets a number, and a branch whose folder is gone gets its folder back', async (t) => {
  const { r, dir } = project(t);
  sh(dir, 'branch', 'dark-mode');
  const at = await begin(r);
  assert.equal(at.branch, 'dark-mode-2');
  put(at.path, 'new.txt', 'x');
  await G.save(r, at, 'chore: save', false);
  sh(dir, 'worktree', 'remove', '--force', at.path);
  const again = await G.start(r, SPEC, ONE_COPY, { branch: at.branch, pr: at.pr });
  assert.deepEqual([again.branch, again.pr], [at.branch, at.pr]);
  assert.equal(read(again.path, 'new.txt'), 'x');
});

test('when GitHub cannot be used nothing is made, and what was made is unmade', async (t) => {
  const { r, dir, far, web } = project(t);
  web.cannot = 'gh is not signed in';
  await assert.rejects(begin(r), /not signed in.*Nothing was made/);
  web.cannot = '';
  web.refuseOpen = true;
  await assert.rejects(begin(r), /could not be opened/);
  assert.equal(sh(dir, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal(sh(far, 'branch', '--format=%(refname:short)'), 'main');
  assert.ok(!fs.existsSync(path.join(dir, '.claude/worktrees/dark-mode')));
});

test('a branch starts from main as it was sent, and from here when code here was never sent', async (t) => {
  const { r, dir } = project(t);
  const sent = sh(dir, 'rev-parse', 'main');
  commit(dir, 'WIP_specs/x.md', '# X', 'docs(specs): add x');
  const at = await begin(r);
  assert.equal(sh(at.path, 'rev-parse', 'HEAD~1'), sent);
  commit(dir, 'mine.txt', 'mine', 'feat: mine');
  const two = await G.start(r, 'other_spec.md', ONE_COPY);
  assert.equal(read(two.path, 'mine.txt'), 'mine');
});
