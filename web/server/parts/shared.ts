// The Shared column: the files every session may use.
// Shared files are kept in one folder in the main checkout. There is one of
// each: branch folders are made without it, and a name is only taken once.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Part } from '../app.js';
import { SHARED } from '../workshop.js';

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

const BASE = '/api/workshop/shared';
export const shared: Part = {
  get(p, _q, _req, res, app) {
    if (p !== BASE) return false;
    app.json(res, 200, { files: sharedIn(app.DIR) });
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
      // from Finder the page sends what is in it; for one too big to send, where it is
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
