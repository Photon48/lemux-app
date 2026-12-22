// The lock: what the app answers when a session's CLI is about to use a tool.
// Every CLI lemux-app starts runs a small hook before each tool call
// (bin/lemux-lock), which asks the app; the app decides here. A spec is edited
// by its holder only and read by those the person let read it, and the folders
// of which there is one copy are used in the main checkout and nowhere else.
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
};
export type Verdict = {
  deny?: string; // refused, and why, in words the session reads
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

// one file, read or written
function file(at: string, writing: boolean, x: World): Verdict {
  const f = real(at);
  if (writing && f === real(x.store)) return { deny: RECORDS };
  const wrong = stray(f, x);
  if (wrong) return { deny: wrong };
  const spec = W.place(x.main, f);
  if (!spec) return {};
  if (writing && !exists(f)) {
    const no = W.refusal(x.shop, x.me, spec, 'create', x.title);
    return no ? { deny: no } : { created: spec.name };
  }
  const no = W.refusal(x.shop, x.me, spec, writing ? 'write' : 'read', x.title);
  return no ? { deny: no } : {};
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
  const statuses = new Set(
    all.flatMap(({ file: f }) => folderOf(f)?.key ?? W.place(x.main, f)?.group.key ?? [])
  );
  if (statuses.size > 1 && COPIES.test(command))
    return {
      deny: 'Refused. Only the person moves a spec to another status. Ask them to move it in the app.',
    };
  for (const { file: f, into } of all) {
    if (f === store) return { deny: RECORDS };
    const wrong = stray(f, x);
    if (wrong) return { deny: wrong };
    const spec = W.place(x.main, f);
    if (!folderOf(f) && !spec) continue;
    if (!exists(f)) {
      // a spec that is not there yet, about to be written by the command
      const no = spec && into ? W.refusal(x.shop, x.me, spec, 'create', x.title) : '';
      if (no) return { deny: no };
      continue;
    }
    if (fs.statSync(f).isDirectory()) {
      const no = LISTS.test(command) ? '' : search(f, x).deny;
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
    case 'Edit':
    case 'MultiEdit':
      return c.input.file_path ? file(at(c.input.file_path), true, x) : {};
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
export const settings = (hook: string) => ({
  hooks: {
    PreToolUse: [{ matcher: TOOLS, hooks: [{ type: 'command', command: hook, timeout: 10 }] }],
  },
});
// the hook's answer, as the CLI reads it
export const refused = (why: string) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: why,
  },
});
