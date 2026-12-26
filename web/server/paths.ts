// Paths that arrive in requests are untrusted: resolve them before trusting a prefix.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const expandHome = (p: string): string =>
  p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;

// True when `file`, once resolved, is `root` or lies beneath it. A prefix
// check on the raw string lets `root/../elsewhere` and `root2/…` through.
export function insideDir(file: string, root: string): boolean {
  const r = path.resolve(root);
  const f = path.resolve(file);
  return f === r || f.startsWith(r + path.sep);
}

// Where files dropped into a project's sessions are saved, made ready. They are the person's own
// (screenshots, mostly), so git is told to pass over the folder from inside it: the project's
// .gitignore is not ours to change. One that is there already is left as it is.
export const dropsOf = (dir: string): string => path.join(dir, '.lemux', 'files');
export const readyDrops = (dir: string): string => readyOwn(dir, 'files');
// the same for any folder the app keeps in a project, such as its widgets
export function readyOwn(dir: string, name: string): string {
  const files = path.join(dir, '.lemux', name);
  fs.mkdirSync(files, { recursive: true });
  const ignore = path.join(dir, '.lemux', '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# files dropped into lemux-app: not for git\n*\n');
  return files;
}
