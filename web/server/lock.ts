// The lock: what the app answers when a session's CLI is about to use a tool.
// Every CLI lemux-app starts runs a small hook before each tool call
// (bin/lemux-lock), which asks the app; the app decides here. A spec is edited
// by its holder while it is a Draft and through an override after that, read by
// those the person let read it, and the folders of which there is one copy are
// used in the main checkout and nowhere else. And code follows the spec: the
// project's other files are written only by a session that holds a spec that is
// In progress, on that spec's branch, or that opened a code override there.
//
// What gets past it, by measurement: a spec named with @ in the prompt (attached
// with no tool call), a search that names no folder, and a shell command that
// hides the path it means (a variable, a script it wrote first). The guide
// tells a session not to; this is the part the program can hold to.
import fs from 'node:fs';
import path from 'node:path';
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
// A session writes its own widgets, no other session's, and no canvas.
function notMine(f: string, x: World): string {
  if (under(f, path.join(real(x.main), '.lemux', 'canvas'))) return DRAWN;
  const all = path.join(real(x.main), '.lemux', 'widgets');
  return under(f, all) && !under(f, path.join(all, x.me))
    ? 'Refused. Those are the widgets of another session. To make or change one of yours, run: workshop widget "<title>"'
    : '';
}
// The canvas is the person's: a session reads it, its own included, and writes none.
const DRAWN = "Refused. The canvas is the person's to draw on. You read it, with: workshop canvas";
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
  const wrong = stray(f, x);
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
  const no =
    W.refusal(x.shop, x.me, spec, writing ? 'write' : 'read', x.title) || (writing ? unsaid(spec, text) : '');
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
// a search told where to look: every spec there has to be one it may read
function search(at: string, x: World): Verdict {
  const f = real(at);
  const wrong = stray(f, x);
  if (wrong) return { deny: wrong };
  if (W.place(x.main, f) && exists(f) && fs.statSync(f).isFile()) return file(f, false, x);
  const closed = W.specsIn(x.main).filter(
    (s) => (s.file === f || s.file.startsWith(f + path.sep)) && W.access(x.shop, x.me, s) === 'none'
  );
  // the whole project, or a folder above the specs: its other files are the session's to search
  const among = W.GROUPS.some((g) => {
    const dir = path.join(x.main, g.folder);
    return f === dir || f.startsWith(dir + path.sep);
  });
  return among && closed.length
    ? {
        deny: `Refused. This search covers specs you cannot read: ${closed.map((s) => s.name).join(', ')}. Search a spec you hold or can read, by its own path.`,
      }
    : {};
}
// A shell command: all that can be told is which paths it names, so that is
// what is judged. Each word is read as a path from the folder the command runs
// in and from any folder it changes to, with * and ? filled in from the disk.
const WRITES = /(^|[\s;|&(])(sed\s+(-\S+\s+)*-\S*i|perl\s+(-\S+\s+)*-\S*i|tee|rm|mv|truncate|dd|patch)(\s|$)/;
const COPIES = /(^|[\s;|&(])(git\s+mv|mv|cp|rsync|ln|install)\s/;
const RENAMES = /(^|[\s;|&(])(git\s+mv|mv)\s/;
// the git commands that change a branch
const BUILDS =
  /(^|[\s;|&(])git\s+(?:-[Cc]\s+\S+\s+)*(commit|merge|rebase|cherry-pick|revert|reset|checkout|switch|restore|stash|apply|am|push|pull)(\s|$)/;
const COMMITS = /(^|[\s;|&(])git\s+(?:-[Cc]\s+\S+\s+)*commit(\s|$)/;
const QUOTED = /'[^']*'|"[^"]*"/g; // a commit's message is not a list of paths
// Merging a spec into main is the person's, by whatever road: GitHub's own merge, a push onto
// main from a branch, or a spec's branch merged in the main folder.
const GH = /(^|[\s;|&(])gh\s+(?:-\S+\s+\S+\s+)*/.source;
const PR_MERGE = new RegExp(`${GH}(pr\\s+(?:-\\S+\\s+\\S+\\s+)*merge(\\s|$)|api\\s[^;|&]*/merge\\b)`);
const GRAPHQL = new RegExp(`${GH}api\\s+graphql\\b`);
const ONLY_THE_PERSON =
  'Refused. Only the person merges a spec: they move it to Completed, or merge its pull request on GitHub. Your part ends at Staging.';
function merges(command: string, cwd: string, x: World): boolean {
  const main = x.trees?.find((t) => real(t.path) === real(x.main))?.name;
  const said = command.replace(QUOTED, ' ');
  // an address may be in quotes; a commit's message that speaks of merging is not one
  const bare = command.replace(QUOTED, (q) => (/\s/.test(q) ? ' ' : q.slice(1, -1)));
  if (PR_MERGE.test(bare)) return true;
  if (GRAPHQL.test(said) && /mergePullRequest|enablePullRequestAutoMerge/.test(command)) return true;
  if (!main) return false;
  const live = W.specsIn(x.main)
    .filter((s) => s.group.key === 'doing' || s.group.key === 'staging')
    .map((s) => x.shop.specs[s.name]?.branch ?? '')
    .filter((b) => b && b !== main);
  const words = (re: RegExp) => [...said.matchAll(re)].flatMap((m) => m[1].split(/\s+/).filter(Boolean));
  const onto = words(/(?:^|[\s;|&(])git\s+(?:-[Cc]\s+\S+\s+)*push\s([^;|&]*)/g);
  if (
    onto.some((w) =>
      new RegExp(`^\\+?[^:]+:(refs/heads/)?${main.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(w)
    )
  )
    return true;
  const taken = words(/(?:^|[\s;|&(])git\s+(?:-[Cc]\s+\S+\s+)*(?:merge|pull|cherry-pick|rebase)\s([^;|&]*)/g);
  if (!taken.some((w) => live.some((b) => w === b || w.endsWith(`/${b}`)))) return false;
  const dirs = named(said, cwd)
    .map((d) => d.file)
    .filter((f) => exists(f) && fs.statSync(f).isDirectory());
  return branchAt(dirs.at(-1) ?? real(cwd), x) === main;
}
function named(command: string, cwd: string): { file: string; into: boolean }[] {
  const words = command.split(/[\s;|&()'"`=]+/).filter(Boolean);
  const bases = [cwd];
  words.forEach((t, i) => {
    if (words[i - 1] === 'cd' || words[i - 1] === 'pushd') bases.push(path.resolve(bases.at(-1)!, t));
  });
  const out: { file: string; into: boolean }[] = [];
  for (const raw of words) {
    const into = raw.startsWith('>'); // the command's output goes into it
    const t = raw.replace(/^[<>]+/, '');
    if (!t || t.startsWith('-')) continue;
    for (const base of bases) {
      let found = [t];
      if (/[*?[{]/.test(t))
        try {
          found = fs.globSync(t, { cwd: base }).slice(0, 500);
        } catch {
          /* not a pattern the disk can fill in */
        }
      for (const f of found) out.push({ file: real(path.resolve(base, f)), into });
    }
  }
  return out;
}
// commands that say what is in a folder without saying what is in its files
const LISTS = /^\s*(ls|tree|stat|mkdir|git\s+(status|add|commit|log))\b[^;|&]*$/;
function shell(command: string, x: World, cwd: string): Verdict {
  const store = real(x.store);
  const all = named(command.replace(/(>+)\s+/g, '$1'), cwd);
  const folderOf = (f: string) => W.GROUPS.find((g) => f === path.join(x.main, g.folder));
  if (merges(command, cwd, x)) return { deny: ONLY_THE_PERSON };
  const statuses = new Set(
    all.flatMap(({ file: f }) => folderOf(f)?.key ?? W.place(x.main, f)?.group.key ?? [])
  );
  if (statuses.size > 1 && COPIES.test(command))
    return {
      deny: "Refused. A spec's file is not moved by hand: the app moves it, so that its session and its percent go with it. To change its status, run: workshop move <spec> <status>",
    };
  const specs = all.flatMap(({ file: f }) => (W.place(x.main, f) ? [f] : []));
  if (RENAMES.test(command) && specs.some(exists) && specs.some((f) => !exists(f)))
    return {
      deny: 'Refused. A spec is not renamed by hand: it would lose its session and its history. Ask the person to rename it in the app.',
    };
  // a git command that changes a branch: judged where it runs, unless all it takes is specs
  if (BUILDS.test(command)) {
    const at = named(command.replace(QUOTED, ' '), cwd)
      .map((d) => d.file)
      .filter(exists);
    const dirs = at.filter((f) => fs.statSync(f).isDirectory());
    const where = dirs.at(-1) ?? real(cwd);
    const oneCopy = (f: string) => W.ONE_COPY.some((d) => under(f, path.join(real(x.main), d)));
    const code = at.filter((f) => !dirs.includes(f) && branchAt(f, x) !== undefined);
    const takes = [...at.filter(oneCopy), ...(x.staged?.(where) ?? [])];
    const onlySpecs = COMMITS.test(command) && !code.length && takes.length > 0 && takes.every(oneCopy);
    const no = onlySpecs ? '' : build(where, x);
    if (no) return { deny: no, code: true };
  }
  const writes = WRITES.test(command) || COPIES.test(command);
  for (const { file: f, into } of all) {
    if (f === store) return { deny: RECORDS };
    const theirs = (into || writes) && notMine(f, x);
    if (theirs) return { deny: theirs };
    const wrong = stray(f, x);
    if (wrong) return { deny: wrong };
    const spec = W.place(x.main, f);
    if (!folderOf(f) && !spec) {
      // a file of the project's code, written by a command that says so
      const isFile = !exists(f) || fs.statSync(f).isFile();
      const no = into || (writes && isFile) ? build(f, x) : '';
      if (no) return { deny: no, code: true };
      continue;
    }
    if (!exists(f)) {
      const moved = spec ? movedTo(spec, x) : '';
      if (moved) return { deny: moved };
      // a spec that is not there yet, about to be written by the command
      const no = spec && into ? W.refusal(x.shop, x.me, spec, 'create', x.title) : '';
      if (no) return { deny: no };
      continue;
    }
    if (fs.statSync(f).isDirectory()) {
      // every step of the command only lists: "git add WIP_specs && git commit -m …"
      const lists = command.split(/&&|;/).every((step) => LISTS.test(step));
      const no = lists ? '' : search(f, x).deny;
      if (no) return { deny: no };
      continue;
    }
    if (!spec) continue;
    // a spec it may read: the command must not be one that writes where it is pointed
    const wants = into || WRITES.test(command) ? 'write' : 'read';
    const no = W.refusal(x.shop, x.me, spec, wants, x.title);
    if (no) return { deny: no };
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
    case 'Grep':
      return c.input.path ? search(at(c.input.path), x) : {};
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
  'Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Bash|mcp__claude-artifacts__.*|mcp__.*Claude_Docs__.*';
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
