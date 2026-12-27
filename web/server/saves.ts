// The git under a spec. The person and the sessions speak in specs: a move and
// a percent. This file does the git those imply: a branch, its folder and its
// pull request when a spec is started, a commit that is pushed when a percent
// is set or a turn ends, main merged in when it moved, and one squashed commit
// on main when the person completes it.
// It knows nothing of the workshop or the page. What it cannot do it throws as
// a No, whose message is said to whoever asked; it leaves nothing halfway.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export class No extends Error {}

export type Pull = {
  number: number;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
  headRefOid: string; // the commit it would merge
};
// what is asked of GitHub: a test answers it itself
export type Hub = {
  ready: () => Promise<string>; // nothing when it can be used, else why not
  open: (branch: string, base: string, title: string, body: string) => Promise<number>;
  pull: (which: { number?: number; branch: string }) => Promise<Pull | undefined>;
  draft: (number: number, on: boolean) => Promise<void>;
  title: (number: number, title: string) => Promise<void>;
  merge: (number: number, head: string, subject: string) => Promise<void>;
};
export type Repo = {
  dir: string; // the main folder
  main: string; // the branch in it, which specs are merged into
  remote: string; // where it is pushed; none: everything stays on this machine
  hub?: Hub; // none when the remote is not GitHub
};
export type Folder = { branch: string; path: string };

// ---------- running git ----------
type Ran = { ok: boolean; out: string; err: string };
const QUIET = { GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GIT_EDITOR: 'true' };
function run(cmd: string, args: string[], cwd: string, ms = 60_000): Promise<Ran> {
  return new Promise((done) =>
    execFile(
      cmd,
      args,
      { cwd, timeout: ms, maxBuffer: 64 << 20, env: { ...process.env, ...QUIET } },
      (e, out, err) => done({ ok: !e, out: out.trimEnd(), err: (err.trim() || (e?.message ?? '')).trim() })
    )
  );
}
const tryGit = (cwd: string, ...args: string[]) => run('git', ['-C', cwd, ...args], cwd);
async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await tryGit(cwd, ...args);
  if (!r.ok) throw new No(`git ${args[0]} did not work: ${short(r.err)}`);
  return r.out;
}
// the line of a long complaint that says what is wrong
export function short(err: string): string {
  const lines = err
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const said = lines.find((l) => /^(fatal|error|remote: error|! \[|GraphQL)/i.test(l)) ?? lines[0] ?? '';
  return said.replace(/^(fatal|error):\s*/i, '').slice(0, 200) || 'no reason was given';
}
const lines = (out: string) => out.split('\0').filter(Boolean);
const has = async (cwd: string, ref: string) =>
  (await tryGit(cwd, 'rev-parse', '--verify', '-q', `${ref}^{commit}`)).ok;
const within = async (cwd: string, a: string, b: string) =>
  (await tryGit(cwd, 'merge-base', '--is-ancestor', a, b)).ok;

// ---------- GitHub ----------
// The repository a remote's address names. It is said to gh every time: with a
// second remote, gh on its own may ask the repository this one was forked from.
export function githubOf(url: string): string {
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)(github\.com)[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(
      url.trim()
    );
  return m ? `${m[2]}/${m[3]}` : '';
}
export function github(dir: string, repo: string): Hub {
  const tryGh = (...args: string[]) => run('gh', args, dir);
  const gh = async (...args: string[]) => {
    const r = await tryGh(...args);
    if (!r.ok) throw new No(`GitHub said no: ${short(r.err)}`);
    return r.out;
  };
  const FIELDS = 'number,state,isDraft,headRefOid';
  return {
    async ready() {
      const there = await tryGh('--version');
      if (!there.ok)
        return 'The GitHub command gh is not installed. The person can get it from cli.github.com';
      const can = await tryGh('api', `repos/${repo}`, '--jq', '.permissions.push');
      if (can.ok) return can.out === 'true' ? '' : `The person signed in to gh cannot push to ${repo}`;
      return (await tryGh('auth', 'status')).ok
        ? `GitHub did not answer for ${repo}: ${short(can.err)}`
        : 'gh is not signed in to GitHub. The person can run: gh auth login';
    },
    async open(branch, base, title, body) {
      const args = ['pr', 'create', '-R', repo, '--head', branch, '--base', base, '--title', title];
      args.push('--body', body);
      let r = await tryGh(...args, '--draft');
      // a private repository on a free plan has no drafts
      if (!r.ok && /draft/i.test(r.err)) r = await tryGh(...args);
      const n = Number(/\/pull\/(\d+)/.exec(r.out)?.[1]);
      if (!r.ok || !n) throw new No(`The pull request could not be opened: ${short(r.err)}`);
      return n;
    },
    async pull({ number, branch }) {
      if (number)
        return JSON.parse(await gh('pr', 'view', `${number}`, '-R', repo, '--json', FIELDS)) as Pull;
      const args = ['pr', 'list', '-R', repo, '--head', branch, '--state', 'all', '--limit', '20'];
      const all = JSON.parse(await gh(...args, '--json', FIELDS)) as Pull[];
      return all.find((p) => p.state === 'OPEN') ?? all[0];
    },
    async draft(number, on) {
      await tryGh('pr', 'ready', `${number}`, '-R', repo, ...(on ? ['--undo'] : []));
    },
    async title(number, title) {
      await gh('api', '-X', 'PATCH', `repos/${repo}/pulls/${number}`, '-f', `title=${title}`, '--silent');
    },
    async merge(number, head, subject) {
      const how = ['--squash', '--match-head-commit', head, '--subject', subject, '--body', ''];
      await gh('pr', 'merge', `${number}`, '-R', repo, ...how);
    },
  };
}
// the repository of a folder: nothing when it is not one, or is on no branch
export async function repoOf(dir: string): Promise<Repo | undefined> {
  const at = await tryGit(dir, 'symbolic-ref', '--short', 'HEAD');
  if (!at.ok || !(await has(dir, 'HEAD'))) return undefined;
  const main = at.out;
  const remotes = (await tryGit(dir, 'remote')).out.split('\n').filter(Boolean);
  const set = (await tryGit(dir, 'config', `branch.${main}.remote`)).out;
  const remote = remotes.includes(set) ? set : remotes.includes('origin') ? 'origin' : '';
  // the address as git uses it, and as it is written: one of them may be a short form of the other
  const url = await Promise.all([
    tryGit(dir, 'remote', 'get-url', remote),
    tryGit(dir, 'config', `remote.${remote}.url`),
  ]);
  const gh = remote ? url.map((u) => githubOf(u.out)).find(Boolean) : '';
  return { dir, main, remote, ...(gh ? { hub: github(dir, gh) } : {}) };
}

// ---------- names ----------
// "ui/dark_mode_spec.md" → "ui dark mode"
export const wordsOf = (spec: string) =>
  spec
    .replace(/\.md$/i, '')
    .replace(/[_\s-]*spec$/i, '')
    .replace(/[^A-Za-z0-9.]+/g, ' ')
    .trim()
    .toLowerCase() || 'spec';
export const branchFor = (spec: string) =>
  wordsOf(spec)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'spec';
export const fallbackSubject = (spec: string) => `feat: ${wordsOf(spec)}`.slice(0, 72);
// May this be a spec's one line on main? Nothing when it may, else why not.
export function badSubject(said: string): string {
  if (!/^[a-z]+(\([^()\s]+\))?!?: \S/.test(said))
    return 'It starts with a type, as in "feat(ui): add dark mode" or "fix: keep the order of the list".';
  if (said.length > 72) return `It has ${said.length} characters, and 72 is the most.`;
  return /[\r\n]/.test(said) ? 'It is one line.' : '';
}
// Files that are never saved on their own: what they hold is not for a repository.
const EXAMPLE = /\.(example|sample|template|dist|defaults?)$/i;
const SECRET =
  /^(\.env(\..+)?|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|service[-_]?account.*\.json|.+\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk))$/i;
export const isSecret = (file: string) => {
  const name = path.posix.basename(file);
  return SECRET.test(name) && !EXAMPLE.test(name);
};

// ---------- main, as it was last sent ----------
const sentMain = (r: Repo) => `refs/remotes/${r.remote}/${r.main}`;
const sentBranch = (r: Repo, branch: string) => `refs/remotes/${r.remote}/${branch}`;
async function look(r: Repo, ...branches: string[]) {
  if (r.remote) await tryGit(r.dir, 'fetch', '-q', r.remote, ...branches);
}
async function tip(r: Repo): Promise<string> {
  return r.remote && (await has(r.dir, sentMain(r))) ? sentMain(r) : `refs/heads/${r.main}`;
}
// what main has here that was never sent, but for the folders in `apart`
async function unsentOn(r: Repo, apart: readonly string[]): Promise<string[]> {
  const from = await tip(r);
  const out = await tryGit(r.dir, 'diff', '--name-only', '-z', `${from}...refs/heads/${r.main}`);
  return lines(out.out).filter((f) => !apart.some((d) => f.startsWith(`${d}/`)));
}

// ---------- starting ----------
// A branch, its folder and its draft pull request. `had`: the folder it is built in already, or
// a branch it had whose folder is gone. `apart`: the folders of which there is one copy, in the
// main folder, and none in a branch's. What was made is unmade when a later step does not work.
export async function start(
  r: Repo,
  spec: string,
  apart: readonly string[],
  had: { folder?: Folder; branch?: string; pr?: number } = {}
): Promise<Folder & { pr?: number }> {
  const cannot = await r.hub?.ready();
  if (cannot) throw new No(`${cannot}. Nothing was made.`);
  const undo: (() => Promise<unknown>)[] = [];
  try {
    const at = had.folder ?? (await makeFolder(r, spec, apart, had.branch, undo));
    if (!r.hub) return at;
    const pull = await openPull(r, at, { number: had.pr }, wordsOf(spec), spec);
    return { ...at, pr: pull.number };
  } catch (e) {
    for (const back of undo.reverse()) await back();
    throw e;
  }
}
async function makeFolder(
  r: Repo,
  spec: string,
  apart: readonly string[],
  had: string | undefined,
  undo: (() => Promise<unknown>)[]
): Promise<Folder> {
  await look(r, r.main);
  let branch = had && (await has(r.dir, `refs/heads/${had}`)) ? had : '';
  const made = !branch;
  if (!branch) {
    const want = branchFor(spec);
    const taken = async (b: string) =>
      (await has(r.dir, `refs/heads/${b}`)) ||
      (!!r.remote && (await tryGit(r.dir, 'ls-remote', '--exit-code', '--heads', r.remote, b)).ok);
    branch = want;
    for (let n = 2; await taken(branch); n++) branch = `${want}-${n}`;
  }
  const folder = path.join(r.dir, '.claude', 'worktrees', branch.replace(/[^\w.-]+/g, '-'));
  if (fs.existsSync(folder)) throw new No(`There is a folder at ${folder} already.`);
  // work on main that was never sent is what the person is looking at, so it is built on too
  const from = (await unsentOn(r, apart)).length ? `refs/heads/${r.main}` : await tip(r);
  const add = ['worktree', 'add', '--no-checkout'];
  await tryGit(r.dir, 'worktree', 'prune');
  await git(r.dir, ...add, ...(made ? ['--no-track', '-b', branch, folder, from] : [folder, branch]));
  undo.push(async () => {
    await tryGit(r.dir, 'worktree', 'remove', '--force', folder);
    if (made) await tryGit(r.dir, 'branch', '-D', branch);
  });
  await git(folder, 'sparse-checkout', 'set', '--no-cone', '/*', ...apart.map((f) => `!/${f}/`));
  await git(folder, 'checkout', '-q', branch);
  await passOver(r.dir, folder);
  if (made && r.remote) undo.push(() => tryGit(r.dir, 'push', '-q', r.remote, '--delete', branch));
  return { branch, path: folder };
}
// a branch's folder is not one of main's own changes
export async function passOver(dir: string, folder: string) {
  if ((await tryGit(dir, 'check-ignore', '-q', folder)).ok) return;
  const info = path.resolve(dir, await git(dir, 'rev-parse', '--git-common-dir'), 'info');
  fs.mkdirSync(info, { recursive: true });
  fs.appendFileSync(path.join(info, 'exclude'), '\n.claude/worktrees/\n');
}
// the open pull request of a branch, opened if there is none
async function openPull(
  r: Repo,
  at: Folder,
  known: { number?: number },
  title: string,
  spec: string
): Promise<{ number: number; isDraft: boolean }> {
  const hub = r.hub!;
  const had = await hub.pull({ ...known, branch: at.branch });
  if (had?.state === 'OPEN') return had;
  // GitHub opens none for a branch with nothing of its own
  if (await within(at.path, 'HEAD', await tip(r)))
    await git(at.path, 'commit', '-q', '--no-verify', '--allow-empty', '-m', `chore: start ${wordsOf(spec)}`);
  const unsent = await send(r, at);
  if (unsent) throw new No(`The branch ${at.branch} could not be sent to GitHub: ${unsent}.`);
  const number = await hub.open(at.branch, r.main, title, `Builds \`${spec}\`.`);
  return { number, isDraft: true };
}

// ---------- a save ----------
export type Saved = {
  commit: string; // what the folder is at now
  made: boolean; // there was something to save
  skipped: string[]; // files that look like secrets, left out
  unsent: string; // why it did not reach the remote
  open?: string[]; // nothing was saved: these files are in the middle of a merge
  collision?: string[]; // main and the branch changed these alike; undefined: main was not looked at
};
// the files a merge left marked and nobody has settled yet
async function unsettled(folder: string): Promise<string[]> {
  const all = lines((await tryGit(folder, 'diff', '--name-only', '-z', '--diff-filter=U')).out);
  return all.filter((f) => {
    try {
      return /^<{7} /m.test(fs.readFileSync(path.join(folder, f), 'utf8'));
    } catch {
      return false; // settled by taking the file out
    }
  });
}
const onBranch = async (at: Folder) =>
  (await tryGit(at.path, 'symbolic-ref', '--short', 'HEAD')).out === at.branch;
// Everything git does not ignore is committed and sent. The project's own commit hooks are not
// run: a save takes the work as it is, finished or not.
export async function save(r: Repo, at: Folder, message: string, catchUp: boolean): Promise<Saved> {
  if (!(await onBranch(at))) throw new No(`The folder ${at.path} is not on the branch ${at.branch}.`);
  const open = await unsettled(at.path);
  const now = await git(at.path, 'rev-parse', 'HEAD');
  if (open.length) return { commit: now, made: false, skipped: [], unsent: '', open };
  await git(at.path, 'add', '-A');
  const staged = ['diff', '--cached', '--name-only', '--no-renames', '-z'];
  const skipped = lines(await git(at.path, ...staged, '--diff-filter=d')).filter(isSecret);
  if (skipped.length) await git(at.path, 'reset', '-q', '--', ...skipped);
  const merging = await has(at.path, 'MERGE_HEAD');
  const made = merging || !!(await git(at.path, ...staged));
  if (made) await git(at.path, 'commit', '-q', '--no-verify', '-m', message.slice(0, 200));
  const collision = catchUp ? await mergeMain(r, at) : undefined;
  const unsent = await send(r, at);
  return {
    commit: await git(at.path, 'rev-parse', 'HEAD'),
    made,
    skipped,
    unsent,
    ...(collision ? { collision } : {}),
  };
}
// Main merged into the branch, if it moved. The files both changed alike, when it cannot be:
// then nothing is merged, and the folder is as it was.
async function mergeMain(r: Repo, at: Folder): Promise<string[]> {
  await look(r, r.main);
  const from = await tip(r);
  if (await within(at.path, from, 'HEAD')) return [];
  const says = `chore: merge ${r.main} into ${at.branch}`;
  const m = await tryGit(at.path, 'merge', '-q', '--no-verify', '-m', says, from);
  if (m.ok) return [];
  const files = lines((await tryGit(at.path, 'diff', '--name-only', '-z', '--diff-filter=U')).out);
  await tryGit(at.path, 'merge', '--abort');
  return files.length ? files : [short(m.err)];
}
// what a session types to settle a collision itself
export const mergeLine = (r: Repo) => `git merge ${r.remote ? `${r.remote}/` : ''}${r.main}`;
// the branch pushed, if the remote does not have it: nothing, or why it did not work
async function send(r: Repo, at: Folder): Promise<string> {
  if (!r.remote) return '';
  const there = sentBranch(r, at.branch);
  const same = async () =>
    (await tryGit(at.path, 'rev-parse', '-q', '--verify', there)).out ===
    (await tryGit(at.path, 'rev-parse', 'HEAD')).out;
  if (await same()) return '';
  const push = () =>
    tryGit(at.path, 'push', '-q', '--no-verify', '-u', r.remote, `HEAD:refs/heads/${at.branch}`);
  let p = await push();
  if (!p.ok && /rejected|fetch first|non-fast-forward/i.test(p.err)) {
    // something was added to it on GitHub: taken in first
    await look(r, at.branch);
    const m = await tryGit(at.path, 'merge', '-q', '--no-verify', '--no-edit', there);
    if (m.ok) p = await push();
    else await tryGit(at.path, 'merge', '--abort');
  }
  return p.ok ? '' : short(p.err);
}

// ---------- going back ----------
// The files as they were at a checkpoint, in a new commit on top: nothing is lost. What main
// brought in since stays, or the branch would take it out of main again when it is merged.
export async function back(r: Repo, at: Folder, commit: string, message: string): Promise<string> {
  if (!(await has(at.path, commit))) throw new No('That checkpoint is not in this branch any more.');
  const main = await git(at.path, 'merge-base', 'HEAD', await tip(r));
  let tree = await git(at.path, 'rev-parse', `${commit}^{tree}`);
  if (!(await within(at.path, main, commit))) {
    const m = await tryGit(at.path, 'merge-tree', '--write-tree', commit, main);
    if (!m.ok)
      throw new No(
        `${r.main} was merged in after that checkpoint and changed the same lines, so the app cannot go back by itself. The checkpoint is the commit ${commit.slice(0, 9)}.`
      );
    tree = m.out.split('\n')[0];
  }
  const made = await git(at.path, 'commit-tree', tree, '-p', 'HEAD', '-m', message);
  await git(at.path, 'merge', '-q', '--ff-only', made);
  await send(r, at);
  return made;
}

// ---------- staging ----------
// All of it saved, main in it, sent, and its pull request ready to be read.
export async function stage(
  r: Repo,
  at: Folder,
  spec: string,
  subject: string,
  pr?: number
): Promise<{ saved: Saved; pr?: number }> {
  const cannot = await r.hub?.ready();
  if (cannot) throw new No(`${cannot}. Nothing changed.`);
  const saved = await save(r, at, `chore: save ${wordsOf(spec)} at 100%`, true);
  if (saved.open || saved.collision?.length || saved.unsent || !r.hub) return { saved };
  const pull = await openPull(r, at, { number: pr }, subject, spec);
  await r.hub.title(pull.number, subject);
  if (pull.isDraft) await r.hub.draft(pull.number, false);
  return { saved, pr: pull.number };
}

// ---------- completing ----------
// Where the work of a branch is: in main already, waiting to be merged, or nowhere to be found.
export type Where = 'merged' | 'open' | 'closed' | 'none';
export async function whereIs(r: Repo, branch: string, pr?: number): Promise<Where> {
  const pull = await r.hub?.pull({ number: pr, branch });
  if (pull) return pull.state === 'MERGED' ? 'merged' : pull.state === 'OPEN' ? 'open' : 'closed';
  const ref = `refs/heads/${branch}`;
  if (!(await has(r.dir, ref))) return 'none';
  return (await within(r.dir, ref, `refs/heads/${r.main}`)) ? 'merged' : 'open';
}
// The person's merge: the branch goes into main as one commit. `apart`: as for `start`.
export async function squash(
  r: Repo,
  branch: string,
  subject: string,
  apart: readonly string[],
  pr?: number
): Promise<void> {
  if (!r.hub) return squashHere(r, branch, subject, apart);
  const pull = await r.hub.pull({ number: pr, branch });
  if (pull?.state === 'MERGED') return;
  if (pull?.state !== 'OPEN') throw new No('It has no open pull request to merge.');
  await look(r, branch);
  // merged is what the pull request shows, so nothing may be here that it does not have
  if (await has(r.dir, `refs/heads/${branch}`))
    if (!(await within(r.dir, `refs/heads/${branch}`, pull.headRefOid)))
      throw new No('Some of its work was never sent to GitHub, so its pull request does not show it.');
  if (pull.isDraft) await r.hub.draft(pull.number, false);
  try {
    await r.hub.merge(pull.number, pull.headRefOid, subject);
  } catch (e) {
    await look(r, r.main);
    const both = await tryGit(r.dir, 'merge-tree', '--write-tree', await tip(r), pull.headRefOid);
    if (both.ok || !(await has(r.dir, pull.headRefOid))) throw e;
    throw new No(`It and ${r.main} changed the same lines. Move it back to In progress to settle them.`);
  }
  if ((await r.hub.pull({ number: pull.number, branch }))?.state !== 'MERGED')
    throw new No('GitHub took the merge and has not made it yet. Try again when it has.');
}
// what main would be with that branch in it: nothing when both changed the same lines
async function mergedTree(r: Repo, branch: string): Promise<string> {
  const m = await tryGit(r.dir, 'merge-tree', '--write-tree', `refs/heads/${r.main}`, `refs/heads/${branch}`);
  return m.ok ? m.out.split('\n')[0] : '';
}
const mainTree = (r: Repo) => git(r.dir, 'rev-parse', `refs/heads/${r.main}^{tree}`);
// With no GitHub: the same on this machine, and main is sent if there is somewhere to send it.
async function squashHere(r: Repo, branch: string, subject: string, apart: readonly string[]) {
  const behind = await bringUp(r);
  if (behind) throw new No(`The main folder could not be brought up to date: ${behind}.`);
  // other work on main that the person has not sent is not sent for them
  const alone = !!r.remote && !(await unsentOn(r, apart)).length;
  const tree = await mergedTree(r, branch);
  if (!tree)
    throw new No(`It and ${r.main} changed the same lines. Move it back to In progress to settle them.`);
  if (tree === (await mainTree(r))) return;
  const made = await git(r.dir, 'commit-tree', tree, '-p', `refs/heads/${r.main}`, '-m', subject);
  await git(r.dir, 'merge', '-q', '--ff-only', made);
  if (alone) await tryGit(r.dir, 'push', '-q', '--no-verify', r.remote, r.main); // or with the spec's file
}
// The main folder brought up to date with what was merged: nothing, or why it could not be.
export async function bringUp(r: Repo): Promise<string> {
  if (!r.remote) return '';
  const f = await tryGit(r.dir, 'fetch', '-q', r.remote, r.main);
  if (!f.ok) return short(f.err);
  const from = await tip(r);
  if (await within(r.dir, from, 'HEAD')) return '';
  const m = await tryGit(r.dir, 'merge', '-q', '--no-verify', '--no-edit', from);
  if (m.ok) return '';
  // only what this merge began is undone
  if (await has(r.dir, 'MERGE_HEAD')) await tryGit(r.dir, 'merge', '--abort');
  return short(m.err);
}
// A spec's file committed on main where it is now, and nothing else with it. Sent too, unless
// that would send work on main that the person has not sent.
export async function fileSpec(
  r: Repo,
  spec: string,
  folder: string,
  apart: readonly string[]
): Promise<string> {
  const now = `${folder}/${spec}`;
  if ((await tryGit(r.dir, 'check-ignore', '-q', now)).ok) return ''; // the project keeps its specs out of git
  await git(r.dir, 'add', '--', now);
  const old = apart.map((d) => `${d}/${spec}`).filter((f) => f !== now);
  const tracked = lines(await git(r.dir, 'ls-files', '-z', '--', ...old)).filter(
    (f) => !fs.existsSync(path.join(r.dir, f))
  );
  const about = ['--', now, ...tracked];
  if (await git(r.dir, 'status', '--porcelain', ...about)) {
    const says = `docs(specs): add the completed ${wordsOf(spec)} spec`;
    await git(r.dir, 'commit', '-q', '--no-verify', '--only', '-m', says, ...about);
  }
  if (!r.remote) return '';
  if ((await unsentOn(r, apart)).length)
    return `${r.main} has other work that was never sent, so the spec was committed there and not sent.`;
  const p = await tryGit(r.dir, 'push', '-q', '--no-verify', r.remote, r.main);
  return p.ok ? '' : `The spec was committed on ${r.main} and could not be sent: ${short(p.err)}.`;
}
// The folder and the branch of a merged spec removed. Refused by git when the folder has files
// that were not saved; the branch is kept when it has work the merged pull request did not.
export async function tidy(r: Repo, at: { branch: string; path?: string }, pr?: number): Promise<string> {
  const ref = `refs/heads/${at.branch}`;
  const pull = await r.hub?.pull({ number: pr, branch: at.branch });
  if (r.hub && pull?.state !== 'MERGED') return 'its pull request is not merged';
  if (pull) {
    await look(r, at.branch);
    if ((await has(r.dir, ref)) && !(await within(r.dir, ref, pull.headRefOid)))
      return 'it has work that its pull request did not have';
  }
  if (!r.hub && (await has(r.dir, ref)) && (await mergedTree(r, at.branch)) !== (await mainTree(r)))
    return `it has work that is not in ${r.main}`;
  if (at.path && fs.existsSync(at.path)) {
    const gone = await tryGit(r.dir, 'worktree', 'remove', at.path);
    if (!gone.ok) return short(gone.err);
  }
  await tryGit(r.dir, 'worktree', 'prune');
  if (await has(r.dir, ref)) await git(r.dir, 'branch', '-q', '-D', at.branch);
  if (r.remote) {
    // gone there already when the person deleted it on GitHub
    await tryGit(r.dir, 'push', '-q', '--no-verify', r.remote, '--delete', at.branch);
    await tryGit(r.dir, 'update-ref', '-d', sentBranch(r, at.branch));
  }
  return '';
}
// files in it that were never saved, but for those git ignores
export const dirty = async (folder: string) => !!(await git(folder, 'status', '--porcelain'));
