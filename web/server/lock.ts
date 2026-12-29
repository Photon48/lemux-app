// The lock: what the app answers when a session's CLI is about to use a tool.
// Every CLI lemux-app starts runs a small hook before each tool call
// (bin/lemux-lock), which asks the app; the app decides here. It judges what a
// call changes, and never what it reads. A spec is edited by its holder while it
// is a Draft and through an override after that, and the folders of which there
// is one copy are used in the main checkout and nowhere else. And code follows
// the spec: the project's other files are written only by a session that holds a
// spec that is In progress, on that spec's branch, or that opened a code
// override there. A file outside the project is nobody's business.
//
// What gets past it: a shell command that hides the path it writes (a variable
// from elsewhere, a script). The guide tells a session not to; this is the part
// the program can hold to.
import fs from 'node:fs';
import path from 'node:path';
import * as S from './shell.js';
import * as W from './workshop.js';

export type Call = { tool: string; input: Record<string, unknown>; cwd: string };
export type World = {
  main: string; // the main checkout, where the one copy is
  branches: string[]; // the other branch folders
  shop: W.Workshop;
  me: string; // the session calling
  store: string; // the file the app keeps its own records in
  title: (id: string) => string;
  // the artifacts this call is about, by the app's reckoning: its name, and whether the caller owns it
  arts?: { key: string; title: string; mine: boolean }[];
  // Every folder of the project with the branch that is in it, the main checkout included.
  // Without it the lock does not judge writes to the project's code.
  trees?: { path: string; name: string }[];
  above?: string[]; // the sessions this one is a side quest of, nearest first
  staged?: (cwd: string) => string[]; // the files a commit made in that folder now would take
};
export type Verdict = {
  deny?: string; // refused, and why, in words the session reads
  code?: true; // refused because code follows the spec: the session builds no spec that is In progress here
  created?: string; // let through: it is writing a new spec of this name, which it will hold
};

// The file a path means: links followed and, where the disk does not tell
// upper case from lower, spelt the way the disk spells it. Whether or not it
// exists yet.
export function real(file: string): string {
  try {
    return fs.realpathSync.native(file);
  } catch {
    const up = path.dirname(file);
    return up === file ? file : path.join(real(up), path.basename(file));
  }
}
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const exists = (f: string) => fs.existsSync(f);

function stray(file: string, x: World): string {
  const folder = W.strayCopy(x.branches, file);
  if (!folder) return '';
  return folder === W.SHARED
    ? `Refused. Shared files have one copy, for every branch. Use the one in ${path.join(x.main, folder)}.`
    : `Refused. Specs have one copy, in the main checkout. Use ${path.join(x.main, folder)}.`;
}
// The app's own records are not a session's to change: what they say is what
// the person did.
const RECORDS = "Refused. lemux-app's own records are not a session's to change.";

const under = (f: string, dir: string) => f === dir || f.startsWith(dir + path.sep);
// The branch a file of the project is on: the folder it is in that is nearest to it.
// Nothing for a file outside the project, and for the parts of it that are not code:
// the folders of which there is one copy, and what the app itself keeps there.
function branchAt(f: string, x: World): string | undefined {
  const main = real(x.main);
  if ([...W.ONE_COPY, '.lemux'].some((d) => under(f, path.join(main, d)))) return undefined;
  return (x.trees ?? [])
    .map((t) => ({ ...t, path: real(t.path) }))
    .filter((t) => under(f, t.path))
    .sort((a, b) => b.path.length - a.path.length)[0]?.name;
}
// A session writes its own widgets, and no other session's.
function notMine(f: string, x: World): string {
  const all = path.join(real(x.main), '.lemux', 'widgets');
  return under(f, all) && !under(f, path.join(all, x.me))
    ? 'Refused. Those are the widgets of another session. To make or change one of yours, run: workshop widget "<title>"'
    : '';
}
// code follows the spec: may this session change a file on that branch?
function build(f: string, x: World): string {
  const branch = branchAt(f, x);
  return branch === undefined
    ? ''
    : W.mayBuild(x.shop, x.me, branch, x.above ?? [], W.specsIn(x.main), x.title);
}
// A spec's text says no status and no percent.
function unsaid(spec: W.Place, text: string | undefined): string {
  const says = text === undefined ? '' : W.saysStatus(text);
  if (!says) return '';
  return says === 'status'
    ? `Refused. A spec's text says no status: the folder it is in is its status. To change it, run: workshop move ${spec.name} <status>`
    : `Refused. A spec's text says no percent: the app keeps it. To set it, run: workshop progress ${spec.name} <0-100>`;
}
// a spec that is not where the session looks for it, because it was moved: where it is now
function movedTo(spec: W.Place, x: World): string {
  const now = W.specsIn(x.main).filter((s) => s.name === spec.name);
  return now.length === 1
    ? `Refused. ${spec.name} is not in ${spec.group.folder}/ any more. It is ${now[0].group.name} now, at ${now[0].file}`
    : '';
}
// one file, read or written. `text`: what the file would say once written, where that can be told
function file(at: string, writing: boolean, x: World, text?: string): Verdict {
  const f = real(at);
  if (writing && f === real(x.store)) return { deny: RECORDS };
  const theirs = writing && notMine(f, x);
  if (theirs) return { deny: theirs };
  // looked for where it is not: told where it is
  const wrong = writing || !exists(f) ? stray(f, x) : '';
  if (wrong) return { deny: wrong };
  const spec = W.place(x.main, f);
  if (!spec) {
    const no = writing ? build(f, x) : '';
    return no ? { deny: no, code: true } : {};
  }
  if (!exists(f)) {
    const moved = movedTo(spec, x);
    if (moved) return { deny: moved };
    if (!writing) return {};
    const no = W.refusal(x.shop, x.me, spec, 'create', x.title) || unsaid(spec, text);
    return no ? { deny: no } : { created: spec.name };
  }
  if (!writing) return {};
  const no = W.refusal(x.shop, x.me, spec, 'write', x.title) || unsaid(spec, text);
  return no ? { deny: no } : {};
}
// what an Edit would leave in the file
function edited(at: string, edits: { old: string; new: string; all: boolean }[]): string | undefined {
  let text: string;
  try {
    text = fs.readFileSync(real(at), 'utf8');
  } catch {
    return undefined;
  }
  for (const e of edits) {
    if (!e.old) continue;
    text = e.all ? text.split(e.old).join(e.new) : text.replace(e.old, () => e.new);
  }
  return text;
}
// ---------- a shell command ----------
// Judged by the files its steps write (shell.ts), and by the git commands in it.
// the git commands that change a branch
const BUILDS = new Set(
  'commit merge rebase cherry-pick revert reset checkout switch restore stash apply am push pull'.split(' ')
);
// Merging a spec into main is the person's, by whatever road: GitHub's own merge, a push onto
// main from a branch, or a spec's branch merged in the main folder.
const PR_MERGE = /^gh\s(?:-\S+\s+\S+\s+)*(pr\s+(?:-\S+\s+\S+\s+)*merge(\s|$)|api\s.*\/merge\b)/;
const GRAPHQL = /^gh\s(?:-\S+\s+\S+\s+)*api\s+graphql\b/;
const ONLY_THE_PERSON =
  'Refused. Only the person merges a spec: they move it to Completed, or merge its pull request on GitHub. Your part ends at Staging.';
function merges(s: S.Step, x: World): boolean {
  // a title or a message that speaks of merging is not a merge
  const said = s.words.map((w) => (/\s/.test(w) ? '…' : w)).join(' ');
  if (PR_MERGE.test(said)) return true;
  if (GRAPHQL.test(said) && s.words.some((w) => /mergePullRequest|enablePullRequestAutoMerge/.test(w)))
    return true;
  const main = x.trees?.find((t) => real(t.path) === real(x.main))?.name;
  const g = S.git(s);
  if (!main || !g) return false;
  if (g.does === 'push')
    return g.args.some((a) => /^\+?[^:]+:/.test(a) && a.replace(/^[^:]+:(refs\/heads\/)?/, '') === main);
  if (!['merge', 'pull', 'cherry-pick', 'rebase'].includes(g.does) || !g.dir) return false;
  const live = W.specsIn(x.main)
    .filter((sp) => sp.group.key === 'doing' || sp.group.key === 'staging')
    .map((sp) => x.shop.specs[sp.name]?.branch ?? '')
    .filter((b) => b && b !== main);
  return (
    g.args.some((a) => live.some((b) => a === b || a.endsWith(`/${b}`))) && branchAt(real(g.dir), x) === main
  );
}
// a commit that takes specs and shared files only: by what is staged, and what the command adds
function onlySpecs(all: S.Step[], where: string, x: World): boolean {
  const oneCopy = (f: string) => W.ONE_COPY.some((d) => under(f, path.join(real(x.main), d)));
  const takes = [...(x.staged?.(where) ?? [])];
  for (const g of all.flatMap((s) => S.git(s) ?? [])) {
    if (g.does !== 'add' && g.does !== 'commit') continue;
    const said = g.args.filter(
      (a, i) =>
        !a.startsWith('-') &&
        !(g.does === 'commit' && /^(-[a-zA-Z]*[mF]|--message|--file)$/.test(g.args[i - 1] ?? ''))
    );
    // everything there is, not only specs
    if (!said.length && g.args.some((a) => /^(-[a-zA-Z]*[aAu][a-zA-Z]*|--all|--update)$/.test(a)))
      return false;
    takes.push(...said.flatMap((a) => S.at(a, g.dir ?? where) ?? []).map(real));
  }
  return takes.length > 0 && takes.every(oneCopy);
}
// one file or folder that a command writes
function written(at: string, x: World): Verdict {
  const f = real(at);
  if (f === real(x.store)) return { deny: RECORDS };
  const no = notMine(f, x) || stray(f, x);
  if (no) return { deny: no };
  // a folder of specs is every spec in it
  const spec = W.place(x.main, f);
  const isDir = exists(f) && fs.statSync(f).isDirectory();
  if (isDir && (spec || W.GROUPS.some((g) => f === path.join(x.main, g.folder)))) {
    const held = W.specsIn(x.main).filter((s) => under(s.file, f));
    const deny = held.map((s) => W.refusal(x.shop, x.me, s, 'write', x.title)).find(Boolean);
    return deny ? { deny } : {};
  }
  if (spec) {
    const deny = exists(f)
      ? W.refusal(x.shop, x.me, spec, 'write', x.title)
      : movedTo(spec, x) || W.refusal(x.shop, x.me, spec, 'create', x.title);
    return deny ? { deny } : {};
  }
  const deny = build(f, x);
  return deny ? { deny, code: true } : {};
}
// a spec copied or moved to another status, or renamed
function byHand(w: S.Writes, x: World): string {
  const statusOf = (f: string) =>
    W.GROUPS.find((g) => f === path.join(x.main, g.folder))?.key ?? W.place(x.main, f)?.group.key;
  const from = w.from.map(real);
  const to = w.files.map(real).filter((f) => !from.includes(f));
  const was = from.flatMap((f) => statusOf(f) ?? []);
  const is = to.flatMap((f) => statusOf(f) ?? []);
  if (was.some((a) => is.some((b) => a !== b)))
    return "Refused. A spec's file is not moved by hand: the app moves it, so that its session and its percent go with it. To change its status, run: workshop move <spec> <status>";
  return w.moves &&
    is.length &&
    from.some((f) => W.place(x.main, f) && exists(f)) &&
    to.some((f) => !exists(f))
    ? 'Refused. A spec is not renamed by hand: it would lose its session and its history. Ask the person to rename it in the app.'
    : '';
}
function shell(command: string, x: World, cwd: string): Verdict {
  const all = S.steps(command, cwd);
  if (all.some((s) => merges(s, x))) return { deny: ONLY_THE_PERSON };
  for (const s of all) {
    // a git command that changes a branch: judged where it runs, unless all it takes is specs
    const g = S.git(s);
    if (g?.dir && BUILDS.has(g.does)) {
      const where = real(g.dir);
      const no = g.does === 'commit' && onlySpecs(all, where, x) ? '' : build(where, x);
      if (no) return { deny: no, code: true };
    }
    const w = S.writes(s);
    const hand = byHand(w, x);
    if (hand) return { deny: hand };
    for (const f of w.files) {
      const v = written(f, x);
      if (v.deny) return v;
    }
  }
  return {};
}

export function verdict(c: Call, x: World): Verdict {
  const at = (v: unknown) => path.resolve(c.cwd, str(v));
  switch (c.tool) {
    case 'Read':
      return c.input.file_path ? file(at(c.input.file_path), false, x) : {};
    case 'Write':
      return c.input.file_path ? file(at(c.input.file_path), true, x, str(c.input.content)) : {};
    case 'Edit':
    case 'MultiEdit': {
      if (!c.input.file_path) return {};
      const one = (e: Record<string, unknown>) => ({
        old: str(e.old_string),
        new: str(e.new_string),
        all: e.replace_all === true,
      });
      const edits = Array.isArray(c.input.edits)
        ? (c.input.edits as Record<string, unknown>[]).map(one)
        : [one(c.input)];
      return file(at(c.input.file_path), true, x, edited(at(c.input.file_path), edits));
    }
    case 'NotebookEdit':
      return c.input.notebook_path ? file(at(c.input.notebook_path), true, x) : {};
    case 'Bash':
      return shell(str(c.input.command), x, c.cwd);
    default: {
      // a call to the artifact tools or the Docs connector, about an artifact it does not own
      const not = x.arts?.find((a) => !a.mine);
      return not
        ? {
            deny: `Refused. You do not own ${not.title}. Ask the person whether you should be added as an owner; if they agree, run: workshop own ${not.key}`,
          }
        : {};
    }
  }
}

// What the CLI is handed at start: run the hook before these tools.
export const TOOLS =
  'Read|Edit|Write|MultiEdit|NotebookEdit|Bash|mcp__claude-artifacts__.*|mcp__.*Claude_Docs__.*';
// The same hook runs when the person sends a prompt (the app says what changed
// for this session since its last turn) and when a turn ends (what the session
// had open for that turn closes).
export const settings = (hook: string) => ({
  hooks: {
    PreToolUse: [{ matcher: TOOLS, hooks: [{ type: 'command', command: hook, timeout: 10 }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: hook, timeout: 10 }] }],
    Stop: [{ hooks: [{ type: 'command', command: hook, timeout: 10 }] }],
  },
});
// what the app adds to a prompt, as the CLI reads it
export const told = (says: string) => ({
  hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: says },
});
// the hook's answer, as the CLI reads it
export const refused = (why: string) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: why,
  },
});
