// A real project for the tests of the git under a spec: its folder, the bare repository it is
// pushed to, and a GitHub that merges in that one.
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as G from '../server/saves.js';
import { ONE_COPY } from '../server/workshop.js';

const WHO = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
export const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...WHO, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
export const put = (dir: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
export const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
export const commit = (dir: string, file: string, text: string, says: string) => {
  put(dir, file, text);
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', says);
};

type Pr = G.Pull & { branch: string; title: string };
// a project with one file and one spec; `web`: what stands in for GitHub, and its pull requests
export function project(t: TestContext, how: { remote?: boolean } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-saves-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [dir, far, other] = ['project', 'far.git', 'other'].map((n) => path.join(root, n));
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  sh(dir, 'config', 'user.name', 'T');
  sh(dir, 'config', 'user.email', 't@example.com');
  put(dir, 'todo_specs/dark_mode_spec.md', '# Dark mode');
  commit(dir, 'a.txt', 'one\ntwo\nthree\n', 'feat: start');
  const prs: Pr[] = [];
  const web = { prs, cannot: '', refuseOpen: false };
  const r: G.Repo = { dir, main: 'main', remote: '' };
  if (how.remote === false) return { r, dir, far, web, other };
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', far]);
  sh(dir, 'remote', 'add', 'origin', far);
  sh(dir, 'push', '-q', '-u', 'origin', 'main');
  execFileSync('git', ['clone', '-q', far, other]);
  const at = (b: string) => sh(far, 'rev-parse', b);
  const fresh = (p?: Pr) => {
    if (p?.state === 'OPEN') p.headRefOid = at(p.branch);
    return p && { ...p };
  };
  const hub: G.Hub = {
    ready: () => Promise.resolve(web.cannot),
    open(branch, _base, title) {
      if (web.refuseOpen) return Promise.reject(new G.No('The pull request could not be opened: no'));
      assert.notEqual(at(branch), at('main'), 'GitHub opens none for a branch with nothing of its own');
      prs.push({
        number: prs.length + 1,
        state: 'OPEN',
        isDraft: true,
        headRefOid: at(branch),
        branch,
        title,
      });
      return Promise.resolve(prs.length);
    },
    pull: ({ number, branch }) =>
      Promise.resolve(fresh(number ? prs[number - 1] : prs.filter((p) => p.branch === branch).at(-1))),
    draft: (n, on) => Promise.resolve(void (prs[n - 1].isDraft = on)),
    title: (n, title) => Promise.resolve(void (prs[n - 1].title = title)),
    merge(n, head, subject) {
      const p = prs[n - 1];
      if (at(p.branch) !== head) return Promise.reject(new G.No('GitHub said no: the head was modified'));
      const tree = sh(far, 'merge-tree', '--write-tree', 'main', head).split('\n')[0];
      sh(far, 'update-ref', 'refs/heads/main', sh(far, 'commit-tree', tree, '-p', 'main', '-m', subject));
      p.state = 'MERGED';
      return Promise.resolve();
    },
  };
  return { r: { ...r, remote: 'origin', hub }, dir, far, web, other };
}
export const SPEC = 'dark_mode_spec.md';
export const begin = (r: G.Repo) => G.start(r, SPEC, ONE_COPY);
// main moves on GitHub, by someone else's hand
export function mainMoves(other: string, file: string, text: string) {
  sh(other, 'pull', '-q');
  commit(other, file, text, 'feat: something else');
  sh(other, 'push', '-q', 'origin', 'main');
}
