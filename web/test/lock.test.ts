import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as L from '../server/lock.js';
import * as W from '../server/workshop.js';

// A holds hold.md and R can read it; nobody holds free.md; B has nothing but its own.md.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-lock-')));
const main = path.join(root, 'main');
const branch = path.join(root, 'branch');
const store = path.join(root, 'lemux', 'app.json');
const spec = (file: string) => path.join(main, file);
const shop = W.empty();
W.pass(shop, 'hold.md', 'A');
W.letRead(shop, 'hold.md', 'R');
W.pass(shop, 'own.md', 'B');

before(() => {
  const files = {
    [spec('WIP_specs/hold.md')]: '# Hold',
    [spec('WIP_specs/free.md')]: '# Free',
    [spec('staging_specs/own.md')]: '# Own',
    [spec('todo_specs/later.md')]: '# Later',
    [spec('completed_specs/done.md')]: '# Done',
    [spec('shared_files/data.csv')]: '1,2',
    [spec('src/a.ts')]: 'export {};',
    [path.join(branch, 'src/a.ts')]: 'export {};',
    [store]: '{}',
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  fs.mkdirSync(spec('in_progress_specs'));
  fs.symlinkSync(spec('WIP_specs/hold.md'), spec('link.md'));
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const ask = (me: string, tool: string, input: Record<string, unknown>, cwd = main) =>
  L.verdict(
    { tool, input, cwd },
    { main, branches: [branch], shop, me, store, title: (id) => `Session ${id}` }
  );
const read = (me: string, file: string) => ask(me, 'Read', { file_path: file });
const write = (me: string, file: string) => ask(me, 'Write', { file_path: file, content: 'x' });
const run = (me: string, command: string, cwd = main) => ask(me, 'Bash', { command }, cwd);
const allowed = (v: L.Verdict) => assert.deepEqual(v, {});
const refused = (v: L.Verdict, why: RegExp) => {
  assert.match(v.deny ?? '(let through)', why);
  assert.match(v.deny ?? '', /^Refused\./);
  assert.equal(v.created, undefined);
};
const WRITERS: [string, string][] = [
  ['Write', 'file_path'],
  ['Edit', 'file_path'],
  ['MultiEdit', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
];

// ---------- reading and writing a spec ----------
test('the holder reads and writes its spec with every file tool', () => {
  allowed(read('A', spec('WIP_specs/hold.md')));
  for (const [tool, key] of WRITERS) allowed(ask('A', tool, { [key]: spec('WIP_specs/hold.md') }));
});

test('a reader reads the spec and is refused every way of writing it', () => {
  allowed(read('R', spec('WIP_specs/hold.md')));
  for (const [tool, key] of WRITERS)
    refused(ask('R', tool, { [key]: spec('WIP_specs/hold.md') }), /can read hold\.md but not write it/);
});

test('a session with nothing is refused both, and told who holds the spec', () => {
  refused(read('B', spec('WIP_specs/hold.md')), /"Session A" holds hold\.md/);
  for (const [tool, key] of WRITERS)
    refused(ask('B', tool, { [key]: spec('WIP_specs/hold.md') }), /"Session A" holds hold\.md/);
});

test('a path is taken from the folder the session is in', () => {
  refused(ask('B', 'Read', { file_path: 'WIP_specs/hold.md' }), /holds hold\.md/);
  refused(ask('B', 'Read', { file_path: '../WIP_specs/hold.md' }, spec('src')), /holds hold\.md/);
});

test('an unheld spec is refused to every session', () => {
  refused(read('A', spec('WIP_specs/free.md')), /Nobody holds free\.md/);
  refused(write('A', spec('WIP_specs/free.md')), /Nobody holds free\.md/);
});

test('To do and Completed specs are read by all and written by none', () => {
  for (const who of ['A', 'B']) {
    allowed(read(who, spec('todo_specs/later.md')));
    allowed(read(who, spec('completed_specs/done.md')));
    refused(write(who, spec('todo_specs/later.md')), /To do/);
    refused(write(who, spec('completed_specs/done.md')), /Completed/);
  }
});

test('a new spec in WIP_specs is let through and will be held by its writer', () => {
  assert.deepEqual(write('B', spec('WIP_specs/new.md')), { created: 'new.md' });
  assert.deepEqual(write('B', spec('WIP_specs/radio/new.md')), { created: 'radio/new.md' });
});

test('a new spec in any other status folder is refused', () => {
  for (const g of W.GROUPS.filter((g) => g.key !== 'wip'))
    refused(write('B', spec(`${g.folder}/new.md`)), /starts in WIP_specs\//);
});

test('a link to a spec is the spec', () => {
  refused(read('B', spec('link.md')), /"Session A" holds hold\.md/);
  refused(write('R', spec('link.md')), /not write it/);
  allowed(write('A', spec('link.md')));
});

test('a file that is no spec is nobody else’s business', () => {
  allowed(read('B', spec('src/a.ts')));
  allowed(write('B', spec('src/a.ts')));
  allowed(write('B', spec('src/new.ts')));
  allowed(write('B', path.join(branch, 'src/a.ts')));
  allowed(write('B', spec('shared_files/data.csv')));
});

// ---------- one copy ----------
test('a spec or shared file inside a branch folder is refused, with the way to the one copy', () => {
  for (const f of ['WIP_specs/x.md', 'todo_specs/x.md']) {
    const v = write('A', path.join(branch, f));
    refused(v, /one copy, in the main checkout/);
    assert.ok(v.deny?.includes(spec(path.dirname(f))));
  }
  const v = write('A', path.join(branch, 'shared_files/data.csv'));
  refused(v, /Shared files have one copy/);
  assert.ok(v.deny?.includes(spec('shared_files')));
  refused(run('A', 'echo hi > WIP_specs/x.md', branch), /one copy, in the main checkout/);
});

test('from a branch folder a session uses the spec it holds in the main checkout', () => {
  allowed(ask('A', 'Edit', { file_path: spec('WIP_specs/hold.md') }, branch));
  refused(ask('B', 'Edit', { file_path: spec('WIP_specs/hold.md') }, branch), /"Session A" holds/);
});

// ---------- searching ----------
test('a search of one spec needs the right to read it', () => {
  const grep = (me: string, at: string) => ask(me, 'Grep', { pattern: 'x', path: at });
  allowed(grep('A', spec('WIP_specs/hold.md')));
  allowed(grep('R', spec('WIP_specs/hold.md')));
  refused(grep('B', spec('WIP_specs/hold.md')), /"Session A" holds hold\.md/);
});

test('a search of a spec folder is refused when it holds a spec the session cannot read, and names it', () => {
  const grep = (me: string, at: string) => ask(me, 'Grep', { pattern: 'x', path: at });
  const v = grep('A', spec('WIP_specs'));
  refused(v, /cannot read: free\.md\./);
  refused(grep('B', spec('WIP_specs')), /free\.md, hold\.md/);
  allowed(grep('B', spec('staging_specs')));
  allowed(grep('A', spec('todo_specs')));
  allowed(grep('A', spec('in_progress_specs')));
});

test('a search of the project root, or with no folder named, is let through', () => {
  allowed(ask('B', 'Grep', { pattern: 'x', path: main }));
  allowed(ask('B', 'Grep', { pattern: 'x' }));
});

// ---------- the shell ----------
test('a shell command that names a spec needs the right to read it', () => {
  refused(run('B', 'cat WIP_specs/hold.md'), /"Session A" holds hold\.md/);
  refused(run('B', `cd src && head -3 "${spec('WIP_specs/hold.md')}" | wc -l`), /"Session A" holds hold\.md/);
  refused(run('B', 'cat <WIP_specs/hold.md'), /"Session A" holds hold\.md/);
  allowed(run('R', 'cat WIP_specs/hold.md'));
  allowed(run('A', 'cat WIP_specs/hold.md'));
  allowed(run('B', 'cat todo_specs/later.md completed_specs/done.md'));
});

test('no session moves a spec to another status, not even its holder', () => {
  for (const command of [
    'git mv WIP_specs/hold.md in_progress_specs/',
    'git mv WIP_specs/hold.md in_progress_specs/hold.md',
    'mv WIP_specs/hold.md staging_specs',
    'git add -A && mv WIP_specs/hold.md completed_specs/',
  ])
    refused(run('A', command), /Only the person moves a spec/);
});

test('reading from two status folders is not a move', () => {
  allowed(run('A', 'diff WIP_specs/hold.md todo_specs/later.md'));
});

test('another port, and the workshop command itself, are let through', () => {
  allowed(run('A', 'curl http://localhost:3000/'));
  allowed(run('A', 'curl http://localhost:44001/'));
  allowed(run('A', 'workshop take hold.md'));
});

test('the app’s records are out of a session’s reach, and another app.json is not', () => {
  refused(run('A', `cat ${store}`), /own records/);
  refused(run('A', `echo '{}' > "${store}"`), /own records/);
  refused(write('A', store), /own records/);
  allowed(run('A', 'cat app.json src/app.json'));
  allowed(write('A', spec('app.json')));
});

test('ordinary commands, and tools the lock does not know, are let through', () => {
  for (const command of ['npm test', 'git status', 'ls WIP_specs', 'git commit -am "docs: x"', ''])
    allowed(run('B', command));
  allowed(ask('B', 'WebFetch', { url: 'http://localhost:4400' }));
  allowed(ask('B', 'TodoWrite', { file_path: spec('WIP_specs/hold.md') }));
});

test('a call without the path it should have is let through for the CLI to answer', () => {
  for (const tool of ['Read', 'Write', 'Edit', 'NotebookEdit', 'Grep', 'Bash']) allowed(ask('B', tool, {}));
});

test('what the CLI reads as a refusal carries the reason', () => {
  assert.deepEqual(L.refused('Refused. No.').hookSpecificOutput, {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'Refused. No.',
  });
});
