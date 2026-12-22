// The Shared column: the files every session may use, and a session's own files.
// Shared files are kept in one folder in the main checkout. There is one of
// each: branch folders are made without it, and a name is only taken once.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { App, Part } from '../app.js';
import { GROUPS, SHARED } from '../workshop.js';

const lines = (file: string): string[] => {
  try {
    return fs.readFileSync(file, 'utf8').split('\n');
  } catch {
    return [];
  }
};
const under = (file: string, dir: string) => file.startsWith(dir + path.sep);

// ---------- the shared files ----------
export type SharedFile = { name: string; file: string; at: number };
export function sharedIn(main: string): SharedFile[] {
  const root = path.join(main, SHARED);
  const walk = (dir: string): SharedFile[] => {
    let all: fs.Dirent[] = [];
    try {
      all = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      /* nothing was shared yet */
    }
    return all.flatMap((e) => {
      const file = path.join(dir, e.name);
      if (e.name.startsWith('.')) return [];
      if (e.isDirectory()) return walk(file);
      const st = e.isFile() && fs.statSync(file, { throwIfNoEntry: false });
      return st ? [{ name: path.relative(root, file), file, at: st.mtimeMs }] : [];
    });
  };
  return walk(root).sort((a, b) => a.name.localeCompare(b.name));
}
// The same name to a person, and to a disk that does not tell upper case from lower.
const plain = (name: string) => path.basename(name).normalize('NFC').toLowerCase();
// Why this name cannot be added, in words; nothing when it can.
export function noRoom(main: string, name: string): string {
  if (!name || name.startsWith('.') || name !== path.basename(name)) return 'That file has no name to keep';
  return sharedIn(main).some((f) => plain(f.name) === plain(name)) ? `${name} is already in Shared` : '';
}
function add(main: string, name: string, write: (to: string) => void) {
  const to = path.join(main, SHARED, name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  write(to);
}
function discard(file: string) {
  const trash = path.join(os.homedir(), '.Trash');
  if (fs.existsSync(trash)) fs.renameSync(file, path.join(trash, `${Date.now()}-${path.basename(file)}`));
  else fs.rmSync(file);
}

// ---------- a session's files ----------
// The ones it made or changed, by the calls in its transcript. A call that was
// refused or failed changed nothing.
type Change = { file: string; at: number };
type Seen = Map<string, Change>; // by the call's id
type Rec = { cwd?: string; timestamp?: string; message?: { content?: unknown } };
type Bit = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
};
const WRITING = /"name":"(Write|Edit|MultiEdit|NotebookEdit)"/;
const cache = new Map<string, { mtime: number; size: number; seen: Seen }>();
function changesIn(transcript: string): Seen {
  const st = fs.statSync(transcript, { throwIfNoEntry: false });
  if (!st) return new Map();
  const hit = cache.get(transcript);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.seen;
  const seen: Seen = new Map();
  for (const line of lines(transcript)) {
    if (!WRITING.test(line) && !line.includes('"is_error":true')) continue;
    let r: Rec;
    try {
      r = JSON.parse(line) as Rec;
    } catch {
      continue; // half-written
    }
    const content = r.message?.content;
    for (const b of Array.isArray(content) ? (content as Bit[]) : []) {
      if (b.type === 'tool_result' && b.is_error && b.tool_use_id) seen.delete(b.tool_use_id);
      if (b.type !== 'tool_use' || !b.id || !/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name ?? ''))
        continue;
      const named = b.input?.file_path ?? b.input?.notebook_path;
      if (typeof named !== 'string' || !named) continue;
      seen.set(b.id, { file: path.resolve(r.cwd || '/', named), at: Date.parse(r.timestamp || '') || 0 });
    }
  }
  cache.set(transcript, { mtime: st.mtimeMs, size: st.size, seen });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return seen;
}
// a transcript, and those of the helpers it sent out: what they wrote, it wrote
function withHelpers(transcript: string): string[] {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  try {
    const all = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
    return [transcript, ...all.map((n) => path.join(dir, n))];
  } catch {
    return [transcript];
  }
}
// mine: the session's transcripts. before: those of the session it is a side
// quest of; a side quest starts as a copy of it, and what is only copied is
// not its own. Newest first; a file that is gone is not shown.
export function madeBy(mine: string[], before: string[]): Change[] {
  const copied = new Set(before.flatMap((t) => [...changesIn(t).keys()]));
  const files = new Map<string, number>();
  for (const t of mine.flatMap(withHelpers))
    for (const [id, c] of changesIn(t))
      if (!copied.has(id)) files.set(c.file, Math.max(c.at, files.get(c.file) ?? 0));
  return [...files]
    .map(([file, at]) => ({ file, at }))
    .filter((c) => fs.existsSync(c.file))
    .sort((a, b) => b.at - a.at);
}
function filesOf(id: string, app: App) {
  const { parent, replaced } = app.load();
  const mine = [id]; // and the originals a tiny copy took the place of: it dropped their calls
  for (const at of mine)
    for (const [old, copy] of Object.entries(replaced))
      if (copy === at && !mine.includes(old)) mine.push(old);
  const before = mine.map((x) => parent[x]).filter((x) => x && !mine.includes(x));
  const branches = app.branches().map((b) => b.path);
  return (
    madeBy(mine.map(app.fileOf), before.map(app.fileOf))
      // specs have a place of their own beside these
      .filter((c) => !GROUPS.some((g) => under(c.file, path.join(app.DIR, g.folder))))
      .map((c) => {
        const home = branches.filter((b) => b && under(c.file, b)).sort((a, b) => b.length - a.length)[0];
        return {
          ...c,
          name: path.basename(c.file),
          where: home ? path.relative(home, c.file) : c.file,
          shared: under(c.file, path.join(app.DIR, SHARED)),
        };
      })
  );
}

const BASE = '/api/workshop/shared';
export const shared: Part = {
  get(p, q, _req, res, app) {
    if (p === BASE) app.json(res, 200, { files: sharedIn(app.DIR) });
    else if (p === `${BASE}/made`) {
      const id = q.get('session');
      app.json(res, 200, { files: app.isId(id) ? filesOf(id, app) : [] });
    } else return false;
    return true;
  },
  post(p, b, _req, res, app) {
    if (p !== `${BASE}/add` && p !== `${BASE}/remove`) return false;
    const no = (status: number, error: string) => (app.json(res, status, { error }), true);
    if (p === `${BASE}/remove`) {
      const f = sharedIn(app.DIR).find((x) => x.name === app.str(b.name));
      if (!f) return no(404, 'That file is no longer in Shared');
      discard(f.file);
    } else {
      // from Finder the page sends what is in it; from a session's strip, where it is
      const from = app.str(b.file);
      const name = path.basename(from || app.str(b.name));
      const full = noRoom(app.DIR, name);
      if (full) return no(409, full);
      if (from && !fs.statSync(from, { throwIfNoEntry: false })?.isFile()) return no(404, `${name} is gone`);
      if (!from && typeof b.data !== 'string') return no(400, `${name} did not arrive`);
      add(app.DIR, name, (to) =>
        from
          ? fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
          : fs.writeFileSync(to, Buffer.from(app.str(b.data), 'base64'), { flag: 'wx' })
      );
    }
    app.broadcast({ type: 'workshop' });
    app.json(res, 200, { ok: true });
    return true;
  },
};
