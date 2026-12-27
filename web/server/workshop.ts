// The workshop: who holds which spec, which sessions own which artifact, and
// which sessions were folded into which. A spec's status is the folder it is
// in, and one table here says which moves between statuses there are, for the
// person and for a session alike. This file is the rules, with nothing of the
// server in it. The app keeps one Workshop per folder in app.json and asks
// here before a session reads or writes a spec, moves one, or changes code.
import fs from 'node:fs';
import path from 'node:path';

// ---------- where specs are ----------
// Five folders at the root of the main checkout. The folder a spec is in is
// its status. `held`: a spec there has a session, and keeps it from one such
// status to the next; only Completed has none. `open`: every session may read
// it.
export type Group = {
  key: 'wip' | 'todo' | 'doing' | 'staging' | 'done';
  name: string;
  folder: string;
  held: boolean;
  open: boolean;
};
export type Key = Group['key'];
export const GROUPS: readonly Group[] = [
  { key: 'wip', name: 'Draft', folder: 'WIP_specs', held: true, open: false },
  { key: 'todo', name: 'To do', folder: 'todo_specs', held: true, open: true },
  { key: 'doing', name: 'In progress', folder: 'in_progress_specs', held: true, open: false },
  { key: 'staging', name: 'Staging', folder: 'staging_specs', held: true, open: false },
  { key: 'done', name: 'Completed', folder: 'completed_specs', held: false, open: true },
];
export const groupOf = (key: string) => GROUPS.find((g) => g.key === key);
// the word a session types for each status, and the status it means by what it typed:
// "todo", "to-do", "In progress", "in_progress", "draft", the folder's name
export const WORD: Record<Key, string> = {
  wip: 'draft',
  todo: 'todo',
  doing: 'in-progress',
  staging: 'staging',
  done: 'completed',
};
export function groupCalled(said: string): Group | undefined {
  const flat = (s: string) => s.toLowerCase().replace(/[\s_/-]+/g, '');
  const w = flat(said);
  return GROUPS.find((g) =>
    [g.key, g.name, g.folder, WORD[g.key], g.key === 'done' ? 'complete' : g.key].some((x) => flat(x) === w)
  );
}
// the one folder of files every session may use
export const SHARED = 'shared_files';
// what a branch folder is made without: there is one copy of these, in the main checkout
export const ONE_COPY = [...GROUPS.map((g) => g.folder), SHARED];

// A spec is known by its path inside its status folder, so it stays the same
// spec when it moves from one status to the next.
export type Place = { group: Group; name: string };
const inside = (file: string, dir: string) => {
  const rel = path.relative(dir, file);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : '';
};
export function place(main: string, file: string): Place | undefined {
  for (const group of GROUPS) {
    const name = inside(file, path.join(main, group.folder));
    if (name) return { group, name };
  }
  return undefined;
}
// a path in one of the one-copy folders of a branch folder, where no such folder belongs:
// the folder's name, else nothing
export function strayCopy(branchFolders: string[], file: string): string {
  for (const dir of branchFolders)
    for (const folder of ONE_COPY)
      if (file === path.join(dir, folder) || inside(file, path.join(dir, folder))) return folder;
  return '';
}

// Every spec of the folder as it is on disk now: the .md files of the five folders.
export type SpecFile = Place & { file: string };
export function specsIn(main: string): SpecFile[] {
  const md = (dir: string): string[] => {
    let all: fs.Dirent[] = [];
    try {
      all = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      /* the folder is not there yet */
    }
    return all.flatMap((e) =>
      e.isDirectory()
        ? md(path.join(dir, e.name))
        : e.isFile() && e.name.endsWith('.md')
          ? [path.join(dir, e.name)]
          : []
    );
  };
  return GROUPS.flatMap((group) =>
    md(path.join(main, group.folder))
      .sort()
      .map((file) => ({ group, name: inside(file, path.join(main, group.folder)), file }))
  );
}
// The spec a session means by what it typed: its name, with or without the
// folder and the ".md". More than one when the words fit several.
export function specsCalled(all: SpecFile[], said: string): SpecFile[] {
  const want = said.trim().replace(/^\.\//, '');
  const forms = (s: SpecFile) => [s.name, `${s.group.folder}/${s.name}`, s.file, path.posix.basename(s.name)];
  const fits = (s: SpecFile) => forms(s).some((f) => f === want || f === `${want}.md`);
  return all.filter(fits);
}

// ---------- what a spec's text does not say ----------
// The folder is the status and the percent is the app's record, so neither is
// written in the text, where it could say something else. Both are looked for
// among the first lines, where they used to be kept.
const TOP = 12;
const PROGRESS = /^progress:\s*(\d{1,3})\s*%?\s*$/i;
const STATUS = /^status:\s*\S/i;
const top = (text: string) => text.split('\n', TOP);
// the percent an older spec carries: a "progress: 40" line among the first few
export function progressOf(text: string): number | undefined {
  const m = top(text)
    .map((l) => PROGRESS.exec(l))
    .find(Boolean);
  return m ? Math.min(100, Number(m[1])) : undefined;
}
// the line a spec's text may not carry, if it has one
export function saysStatus(text: string): 'status' | 'progress' | '' {
  const head = top(text);
  return head.some((l) => STATUS.test(l)) ? 'status' : head.some((l) => PROGRESS.test(l)) ? 'progress' : '';
}
// the text with its percent line taken out, and no doubled blank line left where it stood
export function withoutProgress(text: string): string {
  const all = text.split('\n');
  const at = all.findIndex((l, n) => n < TOP && PROGRESS.test(l));
  if (at < 0) return text;
  all.splice(at, 1);
  if (all[at] === '' && (at === 0 || all[at - 1] === '')) all.splice(at, 1);
  return all.join('\n');
}

// ---------- what is remembered ----------
// Who did something: the person, the app itself, a move made outside the app
// (Finder, git), or a session by its id. A session's id is never one of the
// three words.
export type Who = string;
export const PERSON = 'person';
export const OUTSIDE = 'outside';
export const isSession = (by: Who) => by !== PERSON && by !== OUTSIDE && by !== 'app';
// one line of a spec's history
export type Event = {
  at: number;
  by: Who;
  what: 'move' | 'override' | 'pass' | 'put back' | 'rename' | 'back';
  from?: Key;
  to?: Key;
  progress?: number; // the percent it had at that moment
  why?: string; // an override's reason; a rename's old name
  session?: string; // a pass: to whom
};
export type Override = { by: string; why: string; at: number };
// one code override: a session changed code on a branch with no spec, and why. `open`: it still may
export type CodeOverride = Override & { branch: string; open?: true };
// a save that carries a percent: what the code was when the holder said so
export type Checkpoint = { percent: number; commit: string; at: number; note?: string };
// What the app's git (saves.ts) did last for a spec, on the branch it is built on.
export type Kept = {
  pr?: number; // its pull request
  subject?: string; // its one line on main, and the pull request's title
  saved?: number; // when its work was last saved
  checkpoints?: Checkpoint[]; // oldest first
  unsent?: string; // the last save did not reach the remote, and why
  collision?: string[]; // main changed the same lines, in these files
  skipped?: string[]; // files left out of the saves, because they look like secrets
};
const KEPT_OF: (keyof Kept)[] = ['pr', 'subject', 'saved', 'checkpoints', 'unsent', 'collision', 'skipped'];
export type SpecRec = Kept & {
  tidy?: true; // merged: its folder and branch go once no session is at work in it
  holder?: string;
  readers: string[];
  progress?: number; // once it has been In progress; gone again in Draft
  branch?: string; // the branch it is built on, from when it was started
  seen?: Key; // the status the app last saw it in, or put it in
  history?: Event[];
  overrides?: Override[]; // open now: these sessions may change its text
};
export type Workshop = {
  v: number;
  specs: Record<string, SpecRec>; // by spec name
  artifacts: Record<string, { owners: string[]; shared?: boolean }>; // by artifact id
  merged: Record<string, string[]>; // a session → the sessions folded into it, oldest first
  code: CodeOverride[]; // every code override, oldest first, the ones open now included
  notes: Record<string, string[]>; // a session → what it is to be told at its next turn
};
export const VERSION = 2;
export const empty = (): Workshop => ({
  v: VERSION,
  specs: {},
  artifacts: {},
  merged: {},
  code: [],
  notes: {},
});
// what was saved, whatever version wrote it, with nothing missing
export function read(saved: unknown): Workshop {
  const s = (typeof saved === 'object' && saved !== null ? saved : {}) as Partial<Workshop>;
  const w = { ...empty(), ...s, v: VERSION };
  Reflect.deleteProperty(w, 'free'); // older records: the free hand there used to be
  return w;
}
const uniq = (ids: string[]) => [...new Set(ids)];
const without = (ids: string[], id: string) => ids.filter((x) => x !== id);
const specOf = (w: Workshop, name: string) => (w.specs[name] ??= { readers: [] });
const artOf = (w: Workshop, id: string) => (w.artifacts[id] ??= { owners: [] });
const KEPT = 200; // lines of history
function record(s: SpecRec, e: Event) {
  s.history = [...(s.history ?? []), e].slice(-KEPT);
}
// an entry that says nothing is not kept
function tidy(w: Workshop) {
  for (const [n, s] of Object.entries(w.specs)) {
    if (!s.overrides?.length) Reflect.deleteProperty(s, 'overrides');
    const says =
      s.holder || s.readers.length || s.progress !== undefined || s.branch || s.seen || s.history?.length;
    if (!says && !s.overrides) Reflect.deleteProperty(w.specs, n);
  }
  for (const [n, m] of Object.entries(w.merged)) if (!m.length) Reflect.deleteProperty(w.merged, n);
  for (const [n, m] of Object.entries(w.notes)) if (!m.length) Reflect.deleteProperty(w.notes, n);
}

// ---------- specs: who may do what ----------
// A Draft is edited freely by its holder. From To do on the text is agreed:
// it changes through an override only, its holder included.
export type Access = 'write' | 'read' | 'none';
export const overriding = (w: Workshop, session: string, name: string) =>
  !!w.specs[name]?.overrides?.some((o) => o.by === session);
export function access(w: Workshop, session: string, at: Place): Access {
  const s = w.specs[at.name];
  if (overriding(w, session, at.name)) return 'write';
  if (at.group.key === 'wip' && s?.holder === session) return 'write';
  // To do and Completed: reference material for every session
  if (at.group.open || s?.holder === session) return 'read';
  return s?.readers.includes(session) ? 'read' : 'none';
}
export const holderOf = (w: Workshop, name: string) => w.specs[name]?.holder ?? '';

// What a session is told when the lock stops it: what happened, and what to
// do next. `title` gives a session's name as the person sees it.
export type Wants = 'read' | 'write' | 'create';
const overrideLine = (name: string) => `workshop override ${name} "<why>"`;
export function refusal(
  w: Workshop,
  session: string,
  at: Place,
  wants: Wants,
  title: (id: string) => string
): string {
  const { group, name } = at;
  if (wants === 'create')
    return group.key === 'wip'
      ? ''
      : `Refused. A new spec starts in ${GROUPS[0].folder}/. A spec's status is changed with: workshop move <spec> <status>`;
  const has = access(w, session, at);
  if (has === 'write' || (has === 'read' && wants === 'read')) return '';
  const holder = holderOf(w, name);
  const who = `The session "${title(holder)}"`;
  if (wants === 'read')
    return holder
      ? `Refused. ${who} holds ${name}. Ask the person whether they will let you read it, or whether you should take it over; if they agree, run: workshop take ${name}`
      : `Refused. Nobody holds ${name}. To hold it, run: workshop take ${name}`;
  if (group.key === 'done')
    return `Refused. ${name} is Completed. If its text has to be changed, run: ${overrideLine(name)}. An override changes the text only. It does not reopen the spec or let you build from it: new work is a new spec.`;
  if (holder === session)
    return `Refused. ${name} is ${group.key === 'todo' ? 'in To do' : group.key === 'doing' ? 'In progress' : 'in Staging'}, and its text is agreed. To change it, run: ${overrideLine(name)}`;
  const text = `To change its text only, run: ${overrideLine(name)}`;
  if (!holder) return `Refused. Nobody holds ${name}. To hold it, run: workshop take ${name}. ${text}`;
  return `Refused. ${who} holds ${name}. ${text}. To take it over, ask the person; if they agree, run: workshop take ${name}`;
}

// ---------- specs: holding ----------
// Pass: `to` becomes the only session that holds it. The one who held it
// keeps reading it: it has the text in its conversation already and will
// usually have to follow the spec.
export function pass(w: Workshop, name: string, to: string) {
  const s = specOf(w, name);
  const was = s.holder;
  s.holder = to;
  s.readers = without(uniq([...s.readers, ...(was && was !== to ? [was] : [])]), to);
}
// Pass, on the record: who gave it to whom. A session that takes a spec nobody holds gives it to itself.
export function handed(w: Workshop, name: string, to: string, by: Who, at = Date.now()) {
  if (holderOf(w, name) === to) return;
  pass(w, name, to);
  record(specOf(w, name), { at, by, what: 'pass', session: to });
}
export function letRead(w: Workshop, name: string, session: string) {
  const s = specOf(w, name);
  if (s.holder !== session) s.readers = uniq([...s.readers, session]);
}
export function stopReading(w: Workshop, name: string, session: string) {
  const s = w.specs[name];
  if (s) s.readers = without(s.readers, session);
  tidy(w);
}
// the session that wrote a new spec holds it
export function created(w: Workshop, name: string, by: string) {
  if (!w.specs[name]?.holder) pass(w, name, by);
  specOf(w, name).seen ??= 'wip';
}
// A spec keeps what is remembered of it under a new name.
export function renamed(w: Workshop, from: string, to: string, by: Who = PERSON, at = Date.now()) {
  if (!w.specs[from] || from === to) return;
  w.specs[to] = w.specs[from];
  Reflect.deleteProperty(w.specs, from);
  record(w.specs[to], { at, by, what: 'rename', why: from });
}

// ---------- specs: the moves there are ----------
// One table for the person's drag, the Status list and a session's command.
// What a move needs: `full`, the percent at 100; `merged`, its pull request
// merged if it has one; `started`, a session to build it and a branch.
export type Rule = { no: string } | { full?: true; merged?: true; started?: true };
export function rule(from: Key, to: Key): Rule {
  if (from === 'done') return { no: 'Completed stays as it is. A follow-up is a new spec.' };
  if (from === 'wip' && to !== 'todo') return { no: 'A Draft is agreed in To do first.' };
  if (from === 'todo' && (to === 'staging' || to === 'done')) return { no: 'It has not been built.' };
  if (to === 'done') return { full: true, merged: true };
  if (to === 'staging') return { full: true };
  if (to === 'doing' && from === 'todo') return { started: true };
  return {};
}
// what is known about the spec at the moment of the move
export type Facts = {
  progress?: number;
  holder?: string; // who would hold it once it is In progress: the one named, else the one it has
  branch?: string; // the branch it would be built on; undefined when none was found
  pr?: 'open' | 'merged' | 'closed' | 'none'; // 'none': it has no pull request, or the project has none
};
// May this spec go from one status to the other? Nothing when it may, else why not.
// `hint`: with the command that is the next step, for a session; the person is told the reason alone.
export function mayMove(name: string, from: Group, to: Group, facts: Facts, hint = true): string {
  if (from.key === to.key) return `${name} is ${inWords(to)} already.`;
  const r = rule(from.key, to.key);
  if ('no' in r) return `Refused. ${name} is ${inWords(from)}. ${r.no}`;
  const goal = to.key === 'done' ? 'Completed' : 'moved to Staging';
  if (r.full && facts.progress !== 100) {
    if (facts.progress === undefined)
      return `Refused. ${name} has no percent yet. A spec is ${goal} only at 100%.`;
    const next =
      hint && from.key === 'doing' ? ` When it is all built, run: workshop progress ${name} 100` : '';
    return `Refused. ${name} is at ${facts.progress}%. A spec is ${goal} only at 100%.${next}`;
  }
  if (r.merged && facts.pr === 'open')
    return `Refused. The pull request of ${name} is not merged yet. Only the person merges it: they move the spec to Completed, or merge it on GitHub.`;
  if (r.merged && facts.pr === 'closed')
    return `Refused. The pull request of ${name} was closed and not merged. To go on with it, move the spec back to In progress.`;
  if (r.started && !facts.holder)
    return `Refused. ${name} needs a session to build it. ${hint ? `Run: workshop move ${name} ${WORD.doing}` : 'Drag it onto a session.'}`;
  if (r.started && facts.branch === undefined) return `Refused. No branch was found to build ${name} on.`;
  return '';
}
const inWords = (g: Group) =>
  ({ wip: 'a Draft', todo: 'in To do', doing: 'In progress', staging: 'in Staging', done: 'Completed' })[
    g.key
  ];
// A session moves the spec it holds, or one nobody holds. Another session's is not its to move.
export function mayMoveBy(w: Workshop, name: string, session: string, title: (id: string) => string): string {
  const h = holderOf(w, name);
  return !h || h === session
    ? ''
    : `Refused. The session "${title(h)}" holds ${name}, so it is not yours to move. To take it over, ask the person; if they agree, run: workshop take ${name}`;
}
// The move itself, in what is remembered: the caller has checked it and moves the file.
// `holder`: the session named to hold it (the person started it with that one).
export function move(
  w: Workshop,
  name: string,
  from: Key,
  to: Key,
  by: Who,
  more: { holder?: string; branch?: string; at?: number } = {}
) {
  const s = specOf(w, name);
  const before = s.progress;
  // a session that moves a spec nobody holds into Draft or In progress holds it
  const taker = more.holder ?? (isSession(by) && !s.holder && (to === 'wip' || to === 'doing') ? by : '');
  if (taker && taker !== s.holder) pass(w, name, taker);
  if (to === 'wip') Reflect.deleteProperty(s, 'progress');
  if (to === 'doing') {
    s.progress ??= 0;
    if (more.branch !== undefined) builtOn(w, name, more.branch);
  }
  if (to === 'done') {
    Reflect.deleteProperty(s, 'holder');
    s.readers = [];
  }
  Reflect.deleteProperty(s, 'overrides'); // an override does not outlast the status it was opened in
  s.seen = to;
  record(s, {
    at: more.at ?? Date.now(),
    by,
    what: 'move',
    from,
    to,
    ...(before === undefined ? {} : { progress: before }),
  });
}

// The branch it is built on. On another one than before, what was saved there is not its own.
export function builtOn(w: Workshop, name: string, branch: string) {
  const s = specOf(w, name);
  if (s.branch !== undefined && s.branch !== branch) for (const k of KEPT_OF) Reflect.deleteProperty(s, k);
  s.branch = branch;
}

// ---------- specs: what was saved ----------
// What a save came to. It gives what the session has to be told of it: a collision with main, or
// files left out, once each and not at every save.
export type SaveSaid = {
  commit: string;
  made: boolean;
  skipped: string[];
  unsent: string;
  open?: string[];
  collision?: string[];
};
const listed = (files: string[]) =>
  files.length > 6 ? `${files.slice(0, 6).join(', ')} and ${files.length - 6} more` : files.join(', ');
export function saved(
  w: Workshop,
  name: string,
  x: SaveSaid,
  says: { folder: string; main: string; merge: string },
  at = Date.now()
): string[] {
  const s = specOf(w, name);
  if (x.open)
    return [
      `The merge in ${says.folder} is not finished: ${listed(x.open)} still have both sides in them. Nothing of ${name} is saved until they are settled.`,
    ];
  const had = { collision: s.collision?.join(), skipped: s.skipped?.join() };
  const keep = <K extends keyof Kept>(k: K, v: Kept[K] | undefined | '') => {
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) Reflect.deleteProperty(s, k);
    else s[k] = v as SpecRec[K];
  };
  if (x.made || s.saved === undefined) s.saved = at;
  keep('unsent', x.unsent);
  keep('skipped', x.skipped);
  if (x.collision) keep('collision', x.collision);
  return [
    ...(s.collision && s.collision.join() !== had.collision
      ? [
          `${says.main} and ${name} changed the same lines: ${listed(s.collision)}. In ${says.folder} run: ${says.merge}. Settle those files. The next save carries it. Ask the person where the two cannot both be right.`,
        ]
      : []),
    ...(s.skipped && s.skipped.join() !== had.skipped
      ? [`Left out of the saves of ${name}, because they look like secrets: ${listed(s.skipped)}.`]
      : []),
  ];
}
export function checkpoint(w: Workshop, name: string, c: Checkpoint) {
  const s = specOf(w, name);
  s.progress = c.percent;
  s.checkpoints = [...(s.checkpoints ?? []), c].slice(-KEPT);
}
// the last time it was at that percent
export const checkpointAt = (w: Workshop, name: string, percent: number) =>
  w.specs[name]?.checkpoints?.filter((c) => c.percent === percent).at(-1);
export function wentBack(w: Workshop, name: string, c: Checkpoint, by: Who) {
  const s = specOf(w, name);
  const was = s.progress;
  checkpoint(w, name, c);
  s.saved = c.at;
  record(s, {
    at: c.at,
    by,
    what: 'back',
    why: `${c.percent}%`,
    ...(was === undefined ? {} : { progress: was }),
  });
}
// Is that branch another spec's, one that is Completed included?
export const branchTaken = (w: Workshop, branch: string, name: string) =>
  Object.entries(w.specs).some(([n, s]) => n !== name && s.branch === branch);

// ---------- specs: the percent ----------
// It exists once a spec has been In progress, changes only there, and is set by its holder.
export function mayProgress(
  w: Workshop,
  session: string,
  at: Place,
  percent: number,
  title: (id: string) => string
): string {
  const { group, name } = at;
  if (!Number.isInteger(percent) || percent < 0 || percent > 100)
    return 'workshop: a percent is a whole number from 0 to 100.';
  if (group.key !== 'doing')
    return {
      wip: `Refused. ${name} is a Draft, and a Draft has no percent.`,
      todo: `Refused. ${name} is in To do, where its percent does not change. It changes while the spec is In progress.`,
      staging: `Refused. ${name} is in Staging, where its percent does not change. Move it back to In progress first: workshop move ${name} ${WORD.doing}`,
      done: `Refused. ${name} is Completed, at 100%.`,
    }[group.key];
  const h = holderOf(w, name);
  if (h === session) return '';
  return h
    ? `Refused. The session "${title(h)}" holds ${name}, and a spec's holder sets its percent.`
    : `Refused. Nobody holds ${name}. To hold it, run: workshop take ${name}`;
}
export function setProgress(w: Workshop, name: string, percent: number) {
  specOf(w, name).progress = percent;
}
// read once from the line an older spec carries: a Draft has none
export function migrated(w: Workshop, name: string, key: Key, percent: number) {
  const s = specOf(w, name);
  if (key === 'wip') Reflect.deleteProperty(s, 'progress');
  else s.progress ??= key === 'done' || key === 'staging' ? 100 : percent;
}
export const progressIn = (w: Workshop, name: string) => w.specs[name]?.progress;

// ---------- specs: an override ----------
// The one way a spec's text changes once it is agreed, or when it is another
// session's: said out loud, with a reason, and on the record. It opens the
// text and nothing else: it moves nothing, sets no percent and unlocks no code
// (a code override is another thing, further down).
export function mayOverride(w: Workshop, session: string, at: Place, why: string): string {
  const { group, name } = at;
  if (group.key === 'wip' && holderOf(w, name) === session)
    return `You hold ${name}, and it is a Draft: edit it as it is. No override is needed.`;
  return why.trim() ? '' : `Refused. An override needs a reason. Run: ${overrideLine(name)}`;
}
export function override(w: Workshop, name: string, session: string, why: string, at = Date.now()) {
  const s = specOf(w, name);
  s.overrides = [...(s.overrides ?? []).filter((o) => o.by !== session), { by: session, why, at }];
  record(s, { at, by: session, what: 'override', why });
}
export function overrideDone(w: Workshop, name: string, session: string): boolean {
  const s = w.specs[name];
  const had = !!s?.overrides?.some((o) => o.by === session);
  if (s?.overrides) s.overrides = s.overrides.filter((o) => o.by !== session);
  tidy(w);
  return had;
}
// a session's turn ended: what it had open closes, code included
export function turnEnded(w: Workshop, session: string): string[] {
  codeDone(w, session);
  const open = Object.entries(w.specs)
    .filter(([, s]) => s.overrides?.some((o) => o.by === session))
    .map(([n]) => n);
  for (const n of open) overrideDone(w, n, session);
  return open;
}

// ---------- specs: moves made outside the app ----------
// The app remembers where it last saw each spec. One found in another folder
// was moved by hand (Finder, git): if the table allows that move it is taken
// as made, and if not the spec is strayed until the person puts it back.
export function seen(w: Workshop, specs: SpecFile[], at = Date.now()) {
  for (const { name, group } of specs) {
    const s = specOf(w, name);
    s.seen ??= group.key;
    if (s.seen === group.key) continue;
    const from = groupOf(s.seen)!;
    const no = mayMove(name, from, group, { progress: s.progress, holder: s.holder, branch: s.branch ?? '' });
    if (!no) move(w, name, from.key, group.key, OUTSIDE, { at });
  }
  // a spec whose file is gone is remembered only for what was done with it
  const here = new Set(specs.map((s) => s.name));
  for (const [n, s] of Object.entries(w.specs))
    if (!here.has(n) && !s.holder && !s.readers.length && !s.history?.length)
      Reflect.deleteProperty(w.specs, n);
}
// where a strayed spec came from, and why it may not be where it is
export function strayed(w: Workshop, at: Place): { from: Key; why: string } | undefined {
  const s = w.specs[at.name];
  const from = s?.seen && s.seen !== at.group.key ? groupOf(s.seen) : undefined;
  if (!from || !s) return undefined;
  const why = mayMove(at.name, from, at.group, {
    progress: s.progress,
    holder: s.holder,
    branch: s.branch ?? '',
  });
  return why ? { from: from.key, why: why.replace(/^Refused\. /, '') } : undefined;
}
export function putBack(w: Workshop, name: string, at = Date.now()) {
  const s = w.specs[name];
  if (s?.seen) record(s, { at, by: PERSON, what: 'put back', to: s.seen });
}

// ---------- code follows the spec ----------
// A session changes the project's files only while it holds a spec that is In
// progress, on the branch that spec is built on. A side quest works under the
// spec of the session it came from (`above`: its parents, nearest first). A
// change that builds nothing needs no spec: the session opens a code override.
const CODE_LINE = 'workshop override code "<why>"';
const OUTSIDE_A_SPEC = ` For a change that builds nothing and leaves the three reasons true, run: ${CODE_LINE}`;
export function mayBuild(
  w: Workshop,
  session: string,
  branch: string,
  above: string[],
  specs: SpecFile[],
  title: (id: string) => string
): string {
  const no = needsSpec(w, session, branch, above, specs, title);
  if (!no) return '';
  const on = onBranch(w, session, branch, above, specs);
  // an override does not outlast what it would have been refused for
  if (codeOpen(w, session, branch) && !on.theirs && !on.staged) return '';
  return on.theirs ? no : no + OUTSIDE_A_SPEC;
}
function needsSpec(
  w: Workshop,
  session: string,
  branch: string,
  above: string[],
  specs: SpecFile[],
  title: (id: string) => string
): string {
  const builders = [session, ...above];
  const held = specs.filter((s) => s.group.held && builders.includes(holderOf(w, s.name)));
  const building = held.filter((s) => s.group.key === 'doing');
  if (building.some((s) => (w.specs[s.name]?.branch ?? '') === branch)) return '';
  const mine = (s: SpecFile) => holderOf(w, s.name) === session;
  const [b] = building;
  if (b)
    return `Refused. ${b.name} is built on the branch ${w.specs[b.name]?.branch || 'of the main checkout'}, and this is ${branch ? `the branch ${branch}` : 'the main checkout'}. ${mine(b) ? `To build it here instead, run in this folder: workshop branch ${b.name}` : `It is held by "${title(holderOf(w, b.name))}".`}`;
  const [s] = held.filter(mine);
  if (!s)
    return 'Refused. You hold no spec that is In progress, so you cannot change the project. To build a spec, take one that is in To do (workshop take <spec>) and start it (workshop move <spec> in-progress).';
  return {
    wip: `Refused. ${s.name} is a Draft, and a Draft is not built. When the person says it is good, move it to To do, then start it: workshop move ${s.name} ${WORD.doing}`,
    todo: `Refused. ${s.name} is in To do. To start building it, run: workshop move ${s.name} ${WORD.doing}`,
    staging: `Refused. ${s.name} is in Staging, where the code is closed too. To fix something, move it back: workshop move ${s.name} ${WORD.doing}`,
    doing: `Refused. ${s.name} is In progress.`,
    done: `Refused. ${s.name} is Completed.`,
  }[s.group.key];
}
// the specs that have a say about a branch: the one this session builds there (a side quest:
// its parent's), one another session builds there, and one in Staging there
function onBranch(w: Workshop, session: string, branch: string, above: string[], specs: SpecFile[]) {
  const there = specs.filter((s) => (w.specs[s.name]?.branch ?? '') === branch);
  const doing = there.filter((s) => s.group.key === 'doing' && holderOf(w, s.name));
  const isMine = (s: SpecFile) => [session, ...above].includes(holderOf(w, s.name));
  return {
    mine: doing.find(isMine),
    theirs: doing.find((s) => !isMine(s)),
    staged: there.find((s) => s.group.key === 'staging'),
  };
}

// ---------- code: an override ----------
// A change outside a spec: the session opens code on one branch by itself, with
// a reason, until its turn ends. Nobody judges the reason. It is kept and shown
// to the person, and the cases a rule can name are refused.
export function mayOverrideCode(
  w: Workshop,
  session: string,
  branch: string,
  why: string,
  above: string[],
  specs: SpecFile[],
  title: (id: string) => string
): string {
  if (!why.trim()) return `Refused. An override needs a reason. Run: ${CODE_LINE}`;
  const { mine, theirs, staged } = onBranch(w, session, branch, above, specs);
  if (mine) return `You are building ${mine.name} here. No override is needed.`;
  if (theirs)
    return `Refused. ${theirs.name} is being built on this branch by "${title(holderOf(w, theirs.name))}". Its code is that session's to change.`;
  return staged
    ? `Refused. ${staged.name} is in Staging on this branch. To change it, move it back: workshop move ${staged.name} ${WORD.doing}`
    : '';
}
// One branch at a time: opening one closes the one before.
export function overrideCode(w: Workshop, session: string, branch: string, why: string, at = Date.now()) {
  codeDone(w, session);
  w.code = [...w.code, { by: session, branch, why, at, open: true as const }].slice(-KEPT);
}
export function codeDone(w: Workshop, session: string): boolean {
  const mine = w.code.filter((o) => o.by === session && o.open);
  for (const o of mine) Reflect.deleteProperty(o, 'open');
  return mine.length > 0;
}
// the override a session has open, on that branch or (none named) on any
export const codeOpen = (w: Workshop, session: string, branch?: string) =>
  w.code.filter((o) => o.open && o.by === session && (branch === undefined || o.branch === branch)).at(-1);
// a session's last few, newest first
export const codeLately = (w: Workshop, session: string, n = 5) =>
  w.code
    .filter((o) => o.by === session)
    .slice(-n)
    .reverse();

// ---------- what a session is told at its next turn ----------
export function note(w: Workshop, session: string, says: string) {
  w.notes[session] = [...(w.notes[session] ?? []), says].slice(-20);
}
export function notesFor(w: Workshop, session: string): string[] {
  const all = w.notes[session] ?? [];
  Reflect.deleteProperty(w.notes, session);
  return all;
}

// ---------- artifacts ----------
// Owning is the right to view and to edit. Shared is owned by every session.
// An artifact seen for the first time belongs to the sessions that made or
// changed it; after that its owners are whoever the person says, none included.
export function firstSeen(w: Workshop, artifact: string, makers: string[]): boolean {
  if (w.artifacts[artifact]) return false;
  w.artifacts[artifact] = { owners: uniq(makers) };
  return true;
}
export const owns = (w: Workshop, session: string, artifact: string) => {
  const a = w.artifacts[artifact];
  return !!a && (a.shared === true || a.owners.includes(session));
};
export function give(w: Workshop, artifact: string, session: string) {
  const a = artOf(w, artifact);
  a.owners = uniq([...a.owners, session]);
}
export function share(w: Workshop, artifact: string, on: boolean) {
  const a = artOf(w, artifact);
  if (on) a.shared = true;
  else Reflect.deleteProperty(a, 'shared');
  tidy(w);
}

// ---------- sessions coming and going ----------
// every place a session is named, rewritten by `to` (nothing: the session is taken out)
function everywhere(w: Workshop, id: string, to: string) {
  const swap = (ids: string[]) => uniq(ids.flatMap((x) => (x !== id ? [x] : to ? [to] : [])));
  for (const s of Object.values(w.specs)) {
    if (s.holder === id) {
      if (to) s.holder = to;
      else Reflect.deleteProperty(s, 'holder');
    }
    s.readers = without(swap(s.readers), s.holder ?? '');
    if (s.overrides)
      s.overrides = s.overrides.flatMap((o) => (o.by !== id ? [o] : to ? [{ ...o, by: to }] : []));
  }
  for (const a of Object.values(w.artifacts)) a.owners = swap(a.owners);
  // a deleted session's stay on the record, with nothing open
  if (!to) codeDone(w, id);
  else for (const o of w.code) if (o.by === id) o.by = to;
  const told = w.notes[id];
  Reflect.deleteProperty(w.notes, id);
  if (told && to) w.notes[to] = [...(w.notes[to] ?? []), ...told];
}
// Merge: A folds into B. What A held, could read and owned is B's now, and so
// is what was folded into A before.
export function merge(w: Workshop, a: string, b: string) {
  if (a === b) return;
  everywhere(w, a, b);
  w.merged[b] = uniq([...(w.merged[b] ?? []), ...(w.merged[a] ?? []), a]);
  Reflect.deleteProperty(w.merged, a);
  tidy(w);
}
// Compact: a tiny copy took the session's place. It is the same session to the
// person, so all that the session had is the copy's: what it holds in every
// status, what it reads, its open overrides, code included.
export function replaced(w: Workshop, was: string, now: string) {
  if (was === now) return;
  everywhere(w, was, now);
  if (w.merged[was]) {
    w.merged[now] = uniq([...(w.merged[now] ?? []), ...w.merged[was]]);
    Reflect.deleteProperty(w.merged, was);
  }
  tidy(w);
}
// Deleted: its specs are left unheld and its ownerships end.
export function gone(w: Workshop, id: string) {
  everywhere(w, id, '');
  Reflect.deleteProperty(w.merged, id);
  for (const [b, m] of Object.entries(w.merged)) w.merged[b] = without(m, id);
  tidy(w);
}

// ---------- what a session has ----------
export function holdings(w: Workshop, session: string) {
  const specs = Object.entries(w.specs);
  return {
    holds: specs.filter(([, s]) => s.holder === session).map(([n]) => n),
    reads: specs.filter(([, s]) => s.readers.includes(session)).map(([n]) => n),
    overrides: specs.filter(([, s]) => s.overrides?.some((o) => o.by === session)).map(([n]) => n),
    owns: Object.entries(w.artifacts)
      .filter(([, a]) => a.owners.includes(session))
      .map(([n]) => n),
    shared: Object.entries(w.artifacts)
      .filter(([, a]) => a.shared)
      .map(([n]) => n),
    merged: w.merged[session] ?? [],
    code: codeOpen(w, session),
  };
}

// ---------- what a session is told at the start ----------
// the core guide, with this folder's paths in it
export const guideFor = (template: string, main: string) => template.replaceAll('{{main}}', main);
