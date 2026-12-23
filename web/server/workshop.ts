// The workshop: who holds which spec, which sessions own which artifact, and
// which sessions were folded into which. Only the person changes any of it;
// this file is the rules, with nothing of the server in it. The app keeps one
// Workshop per folder in app.json and asks here before a session reads or
// writes a spec.
import fs from 'node:fs';
import path from 'node:path';

// ---------- where specs are ----------
// Five folders at the root of the main checkout. The folder a spec is in is
// its status. A spec in a "held" group has one session that may edit it; the
// others are finished text that no session edits.
export type Group = {
  key: 'wip' | 'todo' | 'doing' | 'staging' | 'done';
  name: string;
  folder: string;
  held: boolean;
};
export const GROUPS: readonly Group[] = [
  { key: 'wip', name: 'Draft', folder: 'WIP_specs', held: true },
  { key: 'todo', name: 'To do', folder: 'todo_specs', held: false },
  { key: 'doing', name: 'In progress', folder: 'in_progress_specs', held: true },
  { key: 'staging', name: 'Staging', folder: 'staging_specs', held: true },
  { key: 'done', name: 'Completed', folder: 'completed_specs', held: false },
];
export const groupOf = (key: string) => GROUPS.find((g) => g.key === key);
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
export type SpecFile = Place & { file: string; progress?: number };
// the percent its holder keeps at the top of the file: a "progress: 40" line among the first few
export function progressOf(text: string): number | undefined {
  const m = /^progress:\s*(\d{1,3})\s*%?\s*$/im.exec(text.split('\n', 12).join('\n'));
  return m ? Math.min(100, Number(m[1])) : undefined;
}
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
      .map((file) => {
        let head = '';
        try {
          head = fs.readFileSync(file, 'utf8').slice(0, 2000);
        } catch {
          /* gone since it was listed */
        }
        const progress = progressOf(head);
        return {
          group,
          name: inside(file, path.join(main, group.folder)),
          file,
          ...(progress === undefined ? {} : { progress }),
        };
      })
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

// ---------- what is remembered ----------
export type Workshop = {
  v: number;
  specs: Record<string, { holder?: string; readers: string[] }>; // by spec name
  artifacts: Record<string, { owners: string[]; shared?: boolean }>; // by artifact id
  merged: Record<string, string[]>; // a session → the sessions folded into it, oldest first
};
export const VERSION = 1;
export const empty = (): Workshop => ({ v: VERSION, specs: {}, artifacts: {}, merged: {} });
// what was saved, whatever version wrote it, with nothing missing
export function read(saved: unknown): Workshop {
  const s = (typeof saved === 'object' && saved !== null ? saved : {}) as Partial<Workshop>;
  return { ...empty(), ...s, v: VERSION };
}
const uniq = (ids: string[]) => [...new Set(ids)];
const without = (ids: string[], id: string) => ids.filter((x) => x !== id);
const specOf = (w: Workshop, name: string) => (w.specs[name] ??= { readers: [] });
const artOf = (w: Workshop, id: string) => (w.artifacts[id] ??= { owners: [] });
// an entry that says nothing is not kept
function tidy(w: Workshop) {
  for (const [n, s] of Object.entries(w.specs))
    if (!s.holder && !s.readers.length) Reflect.deleteProperty(w.specs, n);
  for (const [n, m] of Object.entries(w.merged)) if (!m.length) Reflect.deleteProperty(w.merged, n);
}

// ---------- specs: who may do what ----------
export type Access = 'write' | 'read' | 'none';
export function access(w: Workshop, session: string, at: Place): Access {
  // finished text: reference material for every session, edited by none
  if (!at.group.held) return 'read';
  const s = w.specs[at.name];
  if (s?.holder === session) return 'write';
  return s?.readers.includes(session) ? 'read' : 'none';
}
export const holderOf = (w: Workshop, name: string) => w.specs[name]?.holder ?? '';

// What a session is told when the lock stops it: what happened, and what to
// do next. `title` gives a session's name as the person sees it.
export type Wants = 'read' | 'write' | 'create';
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
      : `Refused. A new spec starts in ${GROUPS[0].folder}/. Only the person moves a spec to another status.`;
  const has = access(w, session, at);
  if (has === 'write' || (has === 'read' && wants === 'read')) return '';
  if (group.key === 'todo')
    return `Refused. ${name} is in To do, where no session edits it. Ask the person to start it: they move it to In progress and make a session its holder.`;
  if (group.key === 'done') return `Refused. ${name} is Completed and stays as it is.`;
  const holder = holderOf(w, name);
  const take = `if they agree, run: workshop take ${name}`;
  const ask =
    wants === 'read'
      ? `Ask the person whether they will let you read it, or whether you should take it over; to take it over, ${take}`
      : `Ask the person whether you should take it over; ${take}`;
  if (!holder) return `Refused. Nobody holds ${name}. ${ask}`;
  const who = `The session "${title(holder)}"`;
  return has === 'read'
    ? `Refused. You can read ${name} but not write it. ${who} holds it. ${ask}`
    : `Refused. ${who} holds ${name}. ${ask}`;
}

// ---------- specs: the person's gestures ----------
// Pass: `to` becomes the only session that can edit it. The one who held it
// keeps reading it: it has the text in its conversation already and will
// usually have to follow the spec.
export function pass(w: Workshop, name: string, to: string) {
  const s = specOf(w, name);
  const was = s.holder;
  s.holder = to;
  s.readers = without(uniq([...s.readers, ...(was && was !== to ? [was] : [])]), to);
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
}
// The person moved it to another status. Finished text has no holder and
// needs no readers; a spec taken into a held group keeps who it had.
export function moved(w: Workshop, name: string, to: Group) {
  if (!to.held) Reflect.deleteProperty(w.specs, name);
}
export function renamed(w: Workshop, from: string, to: string) {
  if (!w.specs[from] || from === to) return;
  w.specs[to] = w.specs[from];
  Reflect.deleteProperty(w.specs, from);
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
  }
  for (const a of Object.values(w.artifacts)) a.owners = swap(a.owners);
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
// Compact: a tiny copy took the session's place. It is the same session to the person.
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
    owns: Object.entries(w.artifacts)
      .filter(([, a]) => a.owners.includes(session))
      .map(([n]) => n),
    shared: Object.entries(w.artifacts)
      .filter(([, a]) => a.shared)
      .map(([n]) => n),
    merged: w.merged[session] ?? [],
  };
}

// ---------- what a session is told at the start ----------
// the core guide, with this folder's paths in it
export const guideFor = (template: string, main: string) => template.replaceAll('{{main}}', main);
