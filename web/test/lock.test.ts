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
  // refused for the code rule, and marked so, exactly when the words are that rule's
  assert.equal(
    v.code,
    /cannot change the project|built on the branch|where the code is closed/.test(v.deny ?? '') || undefined
  );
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
    refused(
      ask('R', tool, { [key]: spec('WIP_specs/hold.md') }),
      /"Session A" holds hold\.md.*workshop override/
    );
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

test('To do and Completed specs are read by all, and written through an override only', () => {
  for (const who of ['A', 'B']) {
    allowed(read(who, spec('todo_specs/later.md')));
    allowed(read(who, spec('completed_specs/done.md')));
    refused(write(who, spec('todo_specs/later.md')), /workshop override later\.md/);
    refused(write(who, spec('completed_specs/done.md')), /Completed.*workshop override done\.md/);
  }
});

test('the holder of a spec that has left Draft is refused writing it, and told the override', () => {
  allowed(read('B', spec('staging_specs/own.md')));
  for (const [tool, key] of WRITERS)
    refused(
      ask('B', tool, { [key]: spec('staging_specs/own.md') }),
      /in Staging, and its text is agreed.*workshop override own\.md/
    );
});

test('under an override a session writes the spec, whoever holds it and whatever its status', () => {
  const open = structuredClone(shop);
  W.override(open, 'done.md', 'B', 'a link is dead');
  W.override(open, 'hold.md', 'B', 'bookkeeping');
  W.override(open, 'own.md', 'B', 'the port changed');
  const as = (file: string) =>
    L.verdict(
      { tool: 'Edit', input: { file_path: spec(file) }, cwd: main },
      { main, branches: [branch], shop: open, me: 'B', store, title: (id) => `Session ${id}` }
    );
  allowed(as('completed_specs/done.md'));
  allowed(as('WIP_specs/hold.md'));
  allowed(as('staging_specs/own.md'));
  refused(as('todo_specs/later.md'), /workshop override later\.md/); // one spec's override is not another's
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
  refused(write('R', spec('link.md')), /"Session A" holds hold\.md/);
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
    refused(run('A', command), /not moved by hand.*workshop move <spec> <status>/);
});

test('a spec is not renamed by hand', () => {
  refused(run('A', 'mv WIP_specs/hold.md WIP_specs/hover.md'), /not renamed by hand/);
  refused(run('A', 'git mv WIP_specs/hold.md WIP_specs/radio/hold.md'), /not renamed by hand/);
});

test('a spec reached by the path it had before it moved is refused with where it is now', () => {
  const v = read('B', spec('WIP_specs/own.md'));
  refused(v, /own\.md is not in WIP_specs\/ any more\. It is Staging now/);
  assert.ok(v.deny?.includes(spec('staging_specs/own.md')));
  refused(write('B', spec('in_progress_specs/own.md')), /It is Staging now/);
  refused(run('B', 'cat todo_specs/own.md'), /It is Staging now/);
});

// ---------- what a spec's text does not say ----------
test('a spec written with a status or a percent line near its top is refused', () => {
  const put = (content: string) => ask('A', 'Write', { file_path: spec('WIP_specs/hold.md'), content });
  refused(put('# Hold\n\nstatus: draft\n'), /says no status.*workshop move hold\.md <status>/);
  refused(put('# Hold\nprogress: 40\n'), /says no percent.*workshop progress hold\.md/);
  allowed(put('# Hold\n\nIts status: unknown.\n'));
  refused(
    ask('B', 'Write', { file_path: spec('WIP_specs/new.md'), content: 'progress: 5\n' }),
    /says no percent/
  );
});

test('an edit that would leave a status or a percent line in a spec is refused', () => {
  const edit = (input: Record<string, unknown>) =>
    ask('A', 'Edit', { file_path: spec('WIP_specs/hold.md'), ...input });
  refused(edit({ old_string: '# Hold', new_string: '# Hold\nstatus: draft' }), /says no status/);
  refused(edit({ old_string: '# Hold', new_string: '# Hold\n\nprogress: 40' }), /says no percent/);
  allowed(edit({ old_string: '# Hold', new_string: '# Hold steady' }));
  refused(
    ask('A', 'MultiEdit', {
      file_path: spec('WIP_specs/hold.md'),
      edits: [
        { old_string: '# Hold', new_string: '# Hover' },
        { old_string: '# Hover', new_string: '# Hover\nprogress: 1' },
      ],
    }),
    /says no percent/
  );
});

// ---------- code follows the spec ----------
// A builds build.md, In progress, on the branch "hover" that is in the branch folder; Q is A's side quest.
const built = structuredClone(shop);
W.move(built, 'build.md', 'todo', 'doing', 'A', { branch: 'hover' });
const code = (me: string, tool: string, input: Record<string, unknown>, cwd = main, w = built) =>
  L.verdict(
    { tool, input, cwd },
    {
      main,
      branches: [branch],
      trees: [
        { path: main, name: 'main' },
        { path: branch, name: 'hover' },
      ],
      above: me === 'Q' ? ['A'] : [],
      staged: () => stagedNow,
      shop: w,
      me,
      store,
      title: (id) => `Session ${id}`,
    }
  );
let stagedNow: string[] = [];
const put = (me: string, file: string) => code(me, 'Write', { file_path: file, content: 'x' });
const sh = (me: string, command: string, cwd = main) => code(me, 'Bash', { command }, cwd);

test('the session building a spec writes code on that spec’s branch, and nowhere else', (t) => {
  fs.writeFileSync(spec('in_progress_specs/build.md'), '# Build');
  t.after(() => fs.rmSync(spec('in_progress_specs/build.md')));
  for (const [tool, key] of WRITERS) allowed(code('A', tool, { [key]: path.join(branch, 'src/a.ts') }));
  allowed(put('A', path.join(branch, 'src/new.ts')));
  refused(put('A', spec('src/a.ts')), /built on the branch hover, and this is the branch main/);
  allowed(put('Q', path.join(branch, 'src/a.ts'))); // its side quest works under it
  refused(put('Q', spec('src/a.ts')), /built on the branch hover/);
});

test('a session with no spec that is In progress writes no file of the project', (t) => {
  fs.writeFileSync(spec('in_progress_specs/build.md'), '# Build');
  t.after(() => fs.rmSync(spec('in_progress_specs/build.md')));
  for (const [tool, key] of WRITERS) {
    refused(
      code('B', tool, { [key]: spec('src/a.ts') }),
      /You hold no spec that is In progress|is in Staging/
    );
    refused(
      code('R', tool, { [key]: path.join(branch, 'src/a.ts') }),
      /You hold no spec that is In progress/
    );
  }
  refused(put('R', spec('README.md')), /cannot change the project/);
});

test('reading, the spec folders, shared files and files outside the project are not code', () => {
  allowed(code('R', 'Read', { file_path: spec('src/a.ts') }));
  allowed(code('R', 'Grep', { pattern: 'x', path: main }));
  allowed(put('R', spec('shared_files/data.csv')));
  allowed(put('R', path.join(root, 'elsewhere/notes.md')));
  allowed(put('R', spec('.lemux/files/shot.png')));
  assert.deepEqual(put('R', spec('WIP_specs/mine.md')), { created: 'mine.md' }); // a Draft is always written
  allowed(sh('R', 'npm test'));
  allowed(sh('R', 'git status && git log --oneline && git diff'));
  allowed(sh('R', 'cat src/a.ts'));
});

test('a shell command that writes a file of the project is judged like the file tools', (t) => {
  fs.writeFileSync(spec('in_progress_specs/build.md'), '# Build');
  t.after(() => fs.rmSync(spec('in_progress_specs/build.md')));
  refused(sh('R', 'echo hi > src/a.ts'), /cannot change the project/);
  refused(sh('R', 'echo hi >> src/new.ts'), /cannot change the project/);
  refused(sh('R', 'rm src/a.ts'), /cannot change the project/);
  refused(sh('R', "sed -i '' 's/a/b/' src/a.ts"), /cannot change the project/);
  refused(sh('R', 'cp src/a.ts src/b.ts'), /cannot change the project/);
  allowed(sh('R', `echo hi > ${path.join(root, 'elsewhere.txt')}`));
  allowed(sh('A', 'echo hi > src/a.ts', branch));
  refused(sh('A', 'echo hi > src/a.ts'), /built on the branch hover/);
});

test('the git commands that change a branch need a spec that is In progress there', (t) => {
  fs.writeFileSync(spec('in_progress_specs/build.md'), '# Build');
  t.after(() => fs.rmSync(spec('in_progress_specs/build.md')));
  for (const command of [
    'git commit -m "feat: hover"',
    'git add -A && git commit -m "feat: hover"',
    'git merge main',
    'git rebase main',
    'git cherry-pick abc123',
    'git revert HEAD',
    'git reset --hard',
    'git checkout main',
    'git restore src/a.ts',
    'git stash',
    'git push',
    'git pull',
  ]) {
    refused(sh('R', command), /cannot change the project/);
    refused(sh('A', command), /built on the branch hover/);
    allowed(sh('A', command, branch));
    allowed(sh('Q', command, branch));
  }
  refused(sh('R', `git -C ${branch} commit -m x`), /cannot change the project/);
  allowed(sh('A', `git -C ${branch} commit -m x`));
  allowed(sh('A', `cd ${branch} && git commit -m "fix: the main one"`));
  for (const command of [
    'git status',
    'git log',
    'git diff',
    'git fetch',
    'git branch hover2',
    'git worktree add ../x',
  ])
    allowed(sh('R', command));
});

test('a commit that takes specs only needs no spec that is In progress', (t) => {
  t.after(() => (stagedNow = []));
  allowed(sh('R', 'git add WIP_specs/hold.md && git commit -m "docs: the spec for the main branch"'));
  allowed(sh('R', 'git add WIP_specs completed_specs && git commit -m "docs: move a spec"')); // whole folders
  allowed(sh('R', 'git commit -m "docs: move it" -- todo_specs/later.md completed_specs/done.md'));
  refused(
    sh('R', 'git add WIP_specs/hold.md src/a.ts && git commit -m "docs: both"'),
    /cannot change the project/
  );
  refused(sh('R', 'git commit -m "docs: nothing named"'), /cannot change the project/);
  stagedNow = [spec('todo_specs/later.md')];
  allowed(sh('R', 'git commit -m "docs: what is staged is a spec"'));
  stagedNow = [spec('todo_specs/later.md'), spec('src/a.ts')];
  refused(sh('R', 'git commit -m "docs: what is staged is not only specs"'), /cannot change the project/);
});

test('under a code override a session writes the project with no spec, on that branch', () => {
  const open = structuredClone(shop);
  W.overrideCode(open, 'R', 'main', 'a typo');
  allowed(code('R', 'Write', { file_path: spec('README.md'), content: 'x' }, main, open));
  allowed(code('R', 'Bash', { command: 'git commit -am "docs: a typo"' }, main, open));
  refused(
    code('B', 'Write', { file_path: spec('README.md'), content: 'x' }, main, open),
    /cannot change the project|is in Staging/
  );
});

test('the same hook is run when a prompt is sent and when a turn ends', () => {
  const { hooks } = L.settings('/bin/lemux-lock');
  for (const event of ['PreToolUse', 'UserPromptSubmit', 'Stop'] as const)
    assert.equal(hooks[event][0].hooks[0].command, '/bin/lemux-lock', event);
  assert.deepEqual(L.told('x').hookSpecificOutput, {
    hookEventName: 'UserPromptSubmit',
    additionalContext: 'x',
  });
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

// ---------- widgets ----------
test('a session writes its own widgets with no spec, and no other session’s', () => {
  const of = (id: string, name: string) => path.join(main, '.lemux', 'widgets', id, name);
  allowed(write('B', of('B', 'flight.html')));
  allowed(run('B', `echo '{}' > ${of('B', 'numbers.json')}`));
  refused(write('B', of('A', 'flight.html')), /widgets of another session/);
  refused(run('B', `echo '{}' > ${of('A', 'numbers.json')}`), /widgets of another session/);
  refused(run('B', `rm ${of('A', 'flight.html')}`), /widgets of another session/);
  allowed(read('B', of('A', 'flight.html')));
});

// ---------- the canvas ----------
test('a session writes no canvas, its own included, and may read one', () => {
  const of = (id: string, name: string) => path.join(main, '.lemux', 'canvas', id, name);
  for (const id of ['A', 'B']) {
    refused(write('B', of(id, 'scene.json')), /the person's to draw on/);
    refused(run('B', `echo '{}' > ${of(id, 'scene.json')}`), /the person's to draw on/);
    refused(run('B', `rm ${of(id, 'regions/r.png')}`), /the person's to draw on/);
  }
  allowed(read('B', of('B', 'regions/r.png')));
});

// ---------- only the person merges ----------
test('a session is refused every way of merging a spec into main', (t) => {
  fs.writeFileSync(spec('in_progress_specs/build.md'), '# Build');
  t.after(() => fs.rmSync(spec('in_progress_specs/build.md')));
  for (const command of [
    'gh pr merge 7 --squash',
    'cd src && gh pr merge',
    'gh -R a/b pr merge 7',
    'gh pr -R a/b merge 7',
    'gh api -X PUT repos/a/b/pulls/7/merge',
    'gh api -X PUT "repos/a/b/pulls/7/merge"',
    'gh api graphql -f query="mutation { mergePullRequest(input: {}) { clientMutationId } }"',
    'git push origin hover:main',
    'git push origin HEAD:refs/heads/main',
    'git merge --squash hover',
    'git merge origin/hover',
  ])
    refused(sh('A', command), /Only the person merges a spec/);
  for (const command of [
    'gh pr view 7',
    'gh pr list --state merged',
    'git log --merges',
    'git merge origin/main',
    'git commit -m "docs: say how gh pr merge works"',
  ])
    allowed(sh('A', command, branch));
});
