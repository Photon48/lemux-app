import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insideDir, expandHome, readyDrops } from '../server/paths.js';

test('insideDir accepts the root and its descendants', () => {
  assert.equal(insideDir('/p/.lemux/files/a.png', '/p/.lemux/files'), true);
  assert.equal(insideDir('/p/.lemux/files', '/p/.lemux/files'), true);
  assert.equal(insideDir('/p/.lemux/files/deep/er/x', '/p/.lemux/files/'), true);
});

test('insideDir refuses what only looks like it is inside', () => {
  assert.equal(insideDir('/p/.lemux/files/../../tree.json', '/p/.lemux/files'), false);
  assert.equal(insideDir('/p/.lemux/files2/x', '/p/.lemux/files'), false);
  assert.equal(insideDir('/etc/passwd', '/p/.lemux/files'), false);
  assert.equal(insideDir('', '/p/.lemux/files'), false);
});

test('expandHome swaps a leading ~ for the home dir and leaves the rest alone', () => {
  assert.equal(expandHome('~/x'), os.homedir() + '/x');
  assert.equal(expandHome('/abs/~/x'), '/abs/~/x');
});

test('git passes over dropped files, with nothing of the project changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-drops-'));
  const status = () =>
    execFileSync('git', ['-C', dir, 'status', '--porcelain', '-uall'], { encoding: 'utf8' });
  try {
    execFileSync('git', ['init', '-q', dir]);
    fs.mkdirSync(path.join(dir, '.lemux', 'files'), { recursive: true }); // from before
    fs.writeFileSync(path.join(dir, '.lemux', 'files', 'a.png'), 'x');
    assert.match(status(), /a\.png/);
    assert.equal(readyDrops(dir), path.join(dir, '.lemux', 'files'));
    assert.equal(status(), '');
    assert.equal(fs.existsSync(path.join(dir, '.gitignore')), false);
    // the person's own rule stays
    fs.writeFileSync(path.join(dir, '.lemux', '.gitignore'), 'mine');
    readyDrops(dir);
    assert.equal(fs.readFileSync(path.join(dir, '.lemux', '.gitignore'), 'utf8'), 'mine');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
