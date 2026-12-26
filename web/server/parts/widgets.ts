// Session widgets: small live pages cc writes to show something, in a bar beside the terminal.
// Each session has a folder of them in the main checkout: one HTML file a widget, the numbers
// they share, and the formulas for what is worked out from those. What is in the bar, kept or
// cleared is the app's own record, by session: a cleared widget keeps its file and its numbers.
import fs from 'node:fs';
import path from 'node:path';
import type { App, Part } from '../app.js';
import { note } from '../workshop.js';

// ---------- the record ----------
// at: its place by age, the newest highest. m: the file as the app last saw it.
export type Shelf = Record<string, { at: number; m: number; kept?: true; away?: true }>;
const LATEST = 3;
const next = (s: Shelf) => Math.max(Date.now(), ...Object.values(s).map((x) => x.at + 1));
// only so many that are not kept: the oldest of the others is cleared
function trim(s: Shelf) {
  Object.values(s)
    .filter((x) => !x.kept && !x.away)
    .sort((a, b) => b.at - a.at)
    .slice(LATEST)
    .forEach((x) => (x.away = true));
}
// The files as they are now: a new one, or one that was changed, is the newest.
export function seen(s: Shelf, files: { name: string; m: number }[]) {
  for (const name of Object.keys(s)) if (!files.some((f) => f.name === name)) Reflect.deleteProperty(s, name);
  for (const f of [...files].sort((a, b) => a.m - b.m)) {
    const had = Object.hasOwn(s, f.name) ? s[f.name] : undefined;
    if (had?.m === f.m) continue;
    s[f.name] = { at: next(s), m: f.m, ...(had?.kept ? { kept: true as const } : {}) };
  }
  trim(s);
}
const GESTURES = ['keep', 'unkeep', 'clear', 'open', 'clear-all'] as const;
export function gesture(s: Shelf, what: (typeof GESTURES)[number], name = ''): boolean {
  if (what === 'clear-all') {
    for (const x of Object.values(s)) if (!x.kept) x.away = true;
    return true;
  }
  const x = Object.hasOwn(s, name) ? s[name] : undefined;
  if (!x) return false;
  if (what === 'keep') x.kept = true;
  else delete x.kept;
  if (what === 'clear') x.away = true;
  if (what === 'open') {
    delete x.away;
    x.at = next(s);
  }
  trim(s);
  return true;
}

// ---------- a widget's file ----------
type Head = { title: string; sets: Record<string, unknown>; uses: string[]; error?: string };
const BLOCK = /<script\b(?=[^>]*\bid=["']?widget["'\s>])[^>]*>([\s\S]*?)<\/script>/i;
const plainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
// a title is typed into the prompt in square brackets, so it has none of its own
const oneLine = (s: string) => s.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
const titled = (name: string) => {
  const t = name.replace(/[-_]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
// what it says of itself, in the JSON it begins with
export function headOf(html: string, name: string): Head {
  const none = { title: titled(name), sets: {}, uses: [] };
  const said = BLOCK.exec(html)?.[1];
  if (said === undefined) return { ...none, error: 'It does not begin with its JSON block.' };
  let v: unknown;
  try {
    v = JSON.parse(said);
  } catch (e) {
    return { ...none, error: `Its JSON block cannot be read: ${e instanceof Error ? e.message : ''}` };
  }
  if (!plainObject(v)) return { ...none, error: 'Its JSON block is not an object.' };
  return {
    title: (typeof v.title === 'string' && oneLine(v.title)) || none.title,
    sets: plainObject(v.sets) ? v.sets : {},
    uses: Array.isArray(v.uses) ? v.uses.filter((x) => typeof x === 'string') : [],
  };
}
export const slug = (title: string) =>
  title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '') || 'widget';

// ---------- a session's folder ----------
const BIG = 2_000_000;
const NUMBERS = 'numbers.json';
const FORMULAS = 'formulas.js';
const rootOf = (main: string) => path.join(main, '.lemux', 'widgets');
const folderOf = (main: string, id: string) => path.join(rootOf(main), id);
const read = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
type Found = { name: string; m: number; file: string };
export function filesIn(dir: string): Found[] {
  let all: string[] = [];
  try {
    all = fs.readdirSync(dir).filter((n) => n.endsWith('.html') && !n.startsWith('.'));
  } catch {
    /* it has made none */
  }
  return all.flatMap((n) => {
    const file = path.join(dir, n);
    const st = fs.lstatSync(file, { throwIfNoEntry: false }); // a link is not followed out of the folder
    return st?.isFile() && st.size && st.size < BIG
      ? [{ name: n.slice(0, -5), m: Math.floor(st.mtimeMs), file }]
      : [];
  });
}
const headIn = (f: Found) => headOf(read(f.file), f.name);
export function numbersIn(dir: string): { numbers: Record<string, unknown>; error?: string } {
  const text = read(path.join(dir, NUMBERS)).trim();
  if (!text) return { numbers: {} };
  try {
    const v: unknown = JSON.parse(text);
    if (plainObject(v)) return { numbers: v };
  } catch {
    /* said below */
  }
  return { numbers: {}, error: `${NUMBERS} is not a JSON object.` };
}
function writeNumbers(dir: string, numbers: Record<string, unknown>) {
  const file = path.join(dir, NUMBERS);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(numbers, null, 2) + '\n');
  fs.renameSync(`${file}.tmp`, file);
}
// a number a widget sets has the value the widget starts with, until something sets it
export function begin(dir: string) {
  const { numbers, error } = numbersIn(dir);
  if (error) return;
  const missing = filesIn(dir)
    .flatMap((f) => Object.entries(headIn(f).sets))
    .filter(([k]) => !Object.hasOwn(numbers, k));
  if (missing.length) writeNumbers(dir, { ...Object.fromEntries(missing.reverse()), ...numbers });
}
// The widgets of a session that was merged go to the one it went into, cleared. What both
// have under one name stays as the one that goes on has it.
export function bring(from: string, into: string, shelf: Shelf) {
  const files = filesIn(from);
  if (!files.length) return;
  fs.mkdirSync(into, { recursive: true });
  for (const f of files) {
    let name = f.name;
    for (let n = 2; fs.existsSync(path.join(into, `${name}.html`)); n++) name = `${f.name}-${n}`;
    const to = path.join(into, `${name}.html`);
    fs.copyFileSync(f.file, to);
    shelf[name] = { at: next(shelf), m: Math.floor(fs.statSync(to).mtimeMs), away: true };
  }
  const [theirs, ours] = [numbersIn(from), numbersIn(into)];
  if (!ours.error) writeNumbers(into, { ...theirs.numbers, ...ours.numbers });
  const [f, g] = [from, into].map((d) => read(path.join(d, FORMULAS)));
  if (f.trim()) fs.writeFileSync(path.join(into, FORMULAS), `${f}\n${g}`); // of two for one name, the last counts
}

// ---------- what is going on ----------
// A widget cc said it is about to write, by session; and what went wrong in one, as the page saw it.
const making = new Map<string, { name: string; title: string; m: number; idle: number }>();
const failed = new Map<string, { m: number; error: string }>();
const wrong = (id: string, f: Found) => {
  const x = failed.get(`${id}/${f.name}`);
  return x?.m === f.m ? x.error : undefined;
};

const shelfOf = (app: App, id: string): Shelf => app.load().widgets?.[id] ?? {};
const keep = (app: App, id: string, shelf: Shelf) =>
  app.save((s) => {
    const all = (s.widgets ??= {});
    if (Object.keys(shelf).length) all[id] = shelf;
    else Reflect.deleteProperty(all, id);
  });
const tell = (app: App, id: string) => app.broadcast({ type: 'widgets', id });
function done(app: App, id: string) {
  if (making.delete(id)) tell(app, id);
}
// the disk, taken into the record
function sync(app: App, id: string) {
  const dir = folderOf(app.DIR, id);
  const files = filesIn(dir);
  const shelf = shelfOf(app, id);
  const before = JSON.stringify(shelf);
  seen(shelf, files);
  if (JSON.stringify(shelf) !== before) {
    keep(app, id, shelf);
    begin(dir);
  }
  const about = making.get(id);
  if (about && files.some((f) => f.name === about.name && f.m !== about.m)) making.delete(id);
}
let watching = false;
const waiting = new Map<string, NodeJS.Timeout>();
function watch(app: App) {
  if (watching) return;
  watching = true;
  app.ownFolder('widgets');
  fs.watch(rootOf(app.DIR), { recursive: true }, (_e, file) => {
    const at = file ?? '';
    const id = at.split(path.sep)[0];
    if (!app.isId(id) || at.endsWith('.tmp')) return;
    clearTimeout(waiting.get(id)); // a file is looked at once it is written, not halfway
    waiting.set(
      id,
      setTimeout(() => {
        waiting.delete(id);
        sync(app, id);
        tell(app, id);
      }, 120)
    );
  }).on('error', () => (watching = false));
}
// An interrupted turn says nothing when it ends, so while something is being made the app looks.
let looking: NodeJS.Timeout | undefined;
function look(app: App) {
  looking ??= setInterval(() => {
    const busy = new Set(app.list().flatMap((s) => (s.state === 'busy' ? [s.id] : [])));
    for (const [id, x] of making) {
      x.idle = busy.has(id) ? 0 : x.idle + 1;
      if (x.idle >= 3 || !app.clis.has(id)) done(app, id);
    }
    if (making.size) return;
    clearInterval(looking);
    looking = undefined;
  }, 2000);
}

// ---------- what cc is told ----------
const value = ([k, v]: [string, unknown]) => {
  const s = JSON.stringify(v);
  return `${k} = ${s.length > 80 ? `${s.slice(0, 79)}…` : s}`;
};
// the widgets of a session, by the name cc writes for each
export const widgetNames = (main: string, id: string) =>
  filesIn(folderOf(main, id)).map((f) => {
    const { title } = headIn(f);
    return { what: f.name, title, alias: `[widget: ${title}]` };
  });
// one that is in a message being sent: where it is, and its numbers as they are now
export function widgetSaid(main: string, id: string, name: string): string {
  const dir = folderOf(main, id);
  const f = filesIn(dir).find((x) => x.name === name);
  if (!f) return '';
  const { sets, uses } = headIn(f);
  const mine = Object.entries(numbersIn(dir).numbers).filter(
    ([k]) => Object.hasOwn(sets, k) || uses.includes(k)
  );
  return `${f.file}${mine.length ? ` (now ${mine.map(value).join(', ')})` : ''}`;
}
function numbersSaid(dir: string): string {
  const { numbers, error } = numbersIn(dir);
  const all = Object.entries(numbers).map(value);
  const formulas = read(path.join(dir, FORMULAS)).trim();
  return [
    error ??
      (all.length ? `Numbers in this session: ${all.join(', ')}.` : 'This session has no numbers yet.'),
    ...(formulas ? [`${FORMULAS} now:\n${formulas.slice(0, 3000)}`] : []),
  ].join('\n');
}
const how = (dir: string, title: string) => `
Write the files with your Write or Edit tool, not from the shell. It is one HTML fragment with its own <style> and <script>. It has no network: no libraries, no images from elsewhere. The bar is about 300px wide and the person can enlarge it, so draw with SVG (a viewBox, width 100%) or HTML that stretches. Little text and no heading: the bar shows the title. Use these CSS variables, which follow light and dark: --bg --panel --line --ink --ink-2 --accent --accent-soft --ok --warn --bad.

Begin it with this block:
<script type="application/json" id="widget">{"title":${JSON.stringify(title)},"sets":{"battery":90},"uses":["weight"]}</script>
sets: every number its controls change, with its first value; they are kept when the widget is cleared or the app restarts. uses: numbers it only reads. A number of the same name in another widget is the same number, so use the names below where they fit.

In its script: widget.get("battery"), widget.set("battery", 120), and widget.on(draw), which runs draw now and whenever a number changes. In draw, also put the controls where the numbers are.
A number worked out from others is written once, in ${path.join(dir, FORMULAS)}, and is read like any other: formulas({ weight: (n) => 1950 + 5 * n.battery })
`;
function widgetsSaid(app: App, id: string): string {
  const dir = folderOf(app.DIR, id);
  const shelf = shelfOf(app, id);
  const files = filesIn(dir);
  if (!files.length) return 'You have made no widget. To make one, run: workshop widget "<title>"';
  const rows = files.map((f) => {
    const x = headIn(f);
    const error = x.error ?? wrong(id, f);
    const s = shelf[f.name];
    const where = s?.away ? 'cleared from the bar' : s?.kept ? 'kept in the bar' : 'in the bar';
    return `  [widget: ${x.title}] ${where}, ${f.file}${error ? `\n    It fails: ${error}` : ''}`;
  });
  return `Your widgets:\n${rows.join('\n')}\n${numbersSaid(dir)}`;
}

const BASE = '/api/workshop/widget';
export const widgets: Part = {
  start(app) {
    if (fs.existsSync(rootOf(app.DIR))) watch(app);
  },
  get(p, q, _req, res, app) {
    if (p !== '/api/widgets') return false;
    const id = q.get('id') ?? '';
    if (!app.isId(id)) return (app.json(res, 400, { error: 'no such session' }), true);
    const dir = folderOf(app.DIR, id);
    sync(app, id);
    const shelf = shelfOf(app, id);
    const about = making.get(id);
    // the short name it was dragged in under, where that is not its whole title
    const names = app.aliasesOf(id).filter((a) => a.kind === 'widget');
    app.json(res, 200, {
      widgets: filesIn(dir).flatMap((f) => {
        const s = Object.hasOwn(shelf, f.name) ? shelf[f.name] : undefined;
        const html = read(f.file);
        const alias = names.find((a) => a.what === f.name)?.alias;
        return s ? [{ name: f.name, ...s, ...headOf(html, f.name), alias, ...(s.away ? {} : { html }) }] : [];
      }),
      ...numbersIn(dir),
      formulas: read(path.join(dir, FORMULAS)),
      making: about ? { name: about.name, title: about.title } : null,
    });
    return true;
  },
  post(p, b, _req, res, app) {
    if (p !== BASE && p !== `${BASE}/number` && p !== `${BASE}/failed`) return false;
    const no = (status: number, error: string) => (app.json(res, status, { error }), true);
    const id = app.str(b.id);
    if (!app.isId(id)) return no(400, 'no such session');
    const dir = folderOf(app.DIR, id);
    if (p === BASE) {
      const what = GESTURES.find((g) => g === b.do);
      const shelf = shelfOf(app, id);
      if (!what || !gesture(shelf, what, app.str(b.name))) return no(404, 'That widget is gone');
      keep(app, id, shelf);
      tell(app, id);
      app.json(res, 200, { ok: true });
      return true;
    }
    const f = filesIn(dir).find((x) => x.name === b.name);
    if (!f) return no(404, 'That widget is gone');
    const { title, sets } = headIn(f);
    if (p === `${BASE}/number`) {
      // a widget sets only what it says it sets
      const key = app.str(b.key);
      const value = b.value ?? null;
      if (!Object.hasOwn(sets, key)) return no(403, `${title} does not set ${key}`);
      if (JSON.stringify(value).length > 10_000) return no(413, `${key} is too big to keep`);
      const { numbers, error } = numbersIn(dir);
      if (error) return no(409, error);
      writeNumbers(dir, { ...numbers, [key]: value });
    } else {
      const error = app.str(b.error).slice(0, 500);
      if (error && wrong(id, f) !== error) {
        failed.set(`${id}/${f.name}`, { m: f.m, error });
        app.reshape((w) => note(w, id, `Your widget "${title}" (${f.file}) fails: ${error}`));
      }
    }
    app.json(res, 200, { ok: true });
    return true;
  },
  says(me, todo, said, app) {
    if (todo !== 'widget') return undefined;
    const title = oneLine(said);
    if (!title) return widgetsSaid(app, me);
    watch(app);
    const dir = folderOf(app.DIR, me);
    fs.mkdirSync(dir, { recursive: true });
    const files = filesIn(dir);
    const old = files.find((f) => headIn(f).title.toLowerCase() === title.toLowerCase());
    let name = old?.name ?? slug(title);
    if (!old) for (let n = 2; files.some((f) => f.name === name); n++) name = `${slug(title)}-${n}`;
    making.set(me, { name, title, m: old?.m ?? 0, idle: 0 });
    tell(app, me);
    look(app);
    const file = path.join(dir, `${name}.html`);
    return [
      old
        ? `The person sees "${title}" being changed. Change ${file}`
        : `The person sees "${title}" being made. Write it to ${file}`,
      how(dir, title),
      numbersSaid(dir),
      `Where you mention it to the person, write [widget: ${title}]: they click that to open it.`,
    ].join('\n');
  },
  stopped: (id, app) => done(app, id),
  gone(id, app) {
    making.delete(id);
    fs.rmSync(folderOf(app.DIR, id), { recursive: true, force: true });
    keep(app, id, {});
  },
  // compacted, or taken back: the same session under another id
  replaced(was, now, app) {
    const [from, to] = [was, now].map((id) => folderOf(app.DIR, id));
    if (!fs.existsSync(from) || fs.existsSync(to)) return;
    fs.renameSync(from, to);
    const shelf = shelfOf(app, was);
    keep(app, was, {});
    keep(app, now, shelf);
  },
  merged(from, into, app) {
    const shelf = shelfOf(app, into);
    bring(folderOf(app.DIR, from), folderOf(app.DIR, into), shelf);
    keep(app, into, shelf);
    tell(app, into);
  },
};
