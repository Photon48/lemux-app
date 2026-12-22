import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrate, nothing, plan, problems } from '../migrate.js';
import { lastEdited } from '../server/lastedited.js';
import { munge } from '../server/transcript.js';

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-migrate-')));
  const dir = path.join(root, 'proj');
  const lemux = path.join(root, 'lemux');
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  put(path.join(dir, 'README.md'), 'See docs/WIP_specs/a.md and docs/completed_specs/b.md.\n');
  put(path.join(dir, 'docs/WIP_specs/a.md'), '# A\nnext to `docs/completed_specs/b.md`\n');
  put(path.join(dir, 'docs/completed_specs/b.md'), '# B\n`docs/`: `WIP_specs/`\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'x');
  put(path.join(dir, "docs/WIP_specs/it's new.md"), 'from docs/WIP_specs/a.md\n');
  put(
    path.join(lemux, 'app.json'),
    JSON.stringify({ archived: ['s1'], replaced: { x: 'y' } }, null, 2) + '\n'
  );
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  return { root, dir, lemux, put, git, read };
}

test('specs move, references follow, a second run finds nothing, and undo puts it all back', () => {
  const { dir, lemux, git, read } = repo();
  const status = git('status', '--porcelain');
  const app = fs.readFileSync(path.join(lemux, 'app.json'), 'utf8');
  const p = plan(dir, lemux);
  assert.deepEqual(problems(dir, p), []);
  assert.deepEqual(p.look, ['docs/completed_specs/b.md:2']);
  const backup = migrate(dir, lemux, p);
  assert.equal(read('README.md'), 'See WIP_specs/a.md and completed_specs/b.md.\n');
  assert.equal(read("WIP_specs/it's new.md"), 'from WIP_specs/a.md\n');
  assert.ok(fs.existsSync(path.join(dir, 'staging_specs/.gitkeep')));
  const after = fs.readFileSync(path.join(lemux, 'app.json'), 'utf8');
  assert.ok(
    after.startsWith(app.replace(/\n}\n$/, '')),
    'what was in app.json is still there, byte for byte'
  );
  assert.ok(nothing(plan(dir, lemux)));

  execFileSync('bash', [path.join(backup, 'undo.sh')]);
  assert.equal(git('status', '--porcelain'), status);
  assert.equal(read("docs/WIP_specs/it's new.md"), 'from docs/WIP_specs/a.md\n');
  assert.equal(fs.readFileSync(path.join(lemux, 'app.json'), 'utf8'), app);
  assert.ok(!fs.existsSync(path.join(dir, 'WIP_specs')) && !fs.existsSync(path.join(dir, 'todo_specs')));
});

test('it stops on uncommitted changes, another branch, or a folder in the way', () => {
  const { dir, lemux, put, git } = repo();
  put(path.join(dir, 'README.md'), 'changed');
  assert.match(problems(dir, plan(dir, lemux)).join(), /uncommitted/);
  git('checkout', '-q', '--', '.');
  git('switch', '-qc', 'other');
  fs.mkdirSync(path.join(dir, 'WIP_specs'));
  const bad = problems(dir, plan(dir, lemux)).join();
  assert.match(bad, /not main/);
  assert.match(bad, /WIP_specs\/ is there already/);
});

test('the last session to edit a spec, not counting refused edits, by the name of its tiny copy', () => {
  const { root, dir, put } = repo();
  const projects = path.join(root, 'projects');
  const edit = (id: string, at: string, file: string, bad = false) =>
    [
      {
        timestamp: at,
        message: { content: [{ type: 'tool_use', id, name: 'Edit', input: { file_path: file } }] },
      },
      {
        message: { content: [{ type: 'tool_result', tool_use_id: id, ...(bad ? { is_error: true } : {}) }] },
      },
    ]
      .map((r) => JSON.stringify(r) + '\n')
      .join('');
  const a = path.join(dir, 'docs/WIP_specs/a.md');
  const home = path.join(projects, munge(dir));
  put(path.join(home, 'one.jsonl'), edit('1', '2026-01-02', a));
  put(path.join(home, 'two.jsonl'), edit('2', '2026-01-01', a) + edit('3', '2026-01-03', a, true));
  assert.deepEqual(lastEdited(dir, { one: 'copy' }, projects), {
    'a.md': { session: 'copy', at: '2026-01-02' },
  });
});
