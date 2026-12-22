// Moves a folder's specs from docs/WIP_specs and docs/completed_specs to the
// workshop's five folders at its root, updates every file that names the old
// paths, and stamps app.json. Written for a folder that was already in use.
// It changes the working tree and stops there: the commit and the pull request
// are the person's.
//
//   npx tsx migrate.ts <folder> [--dry-run]      LEMUX_DIR: where app.json is
//
// Nothing here can see whether a CLI is mid-task. Whoever runs it makes sure none is.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LEMUX_DIR } from './server/tree.js';
import { empty, VERSION } from './server/workshop.js';

const MOVES = [
  ['docs/WIP_specs', 'WIP_specs'],
  ['docs/completed_specs', 'completed_specs'],
] as const;
const NEW = ['todo_specs', 'in_progress_specs', 'staging_specs'];
const OLD = /docs\/(WIP_specs|completed_specs)\b/g;
// named without "docs/" in front: may lean on the old place, so a person looks at it
const BARE = /(?<!docs\/)\b(WIP_specs|completed_specs)\b/;
const LEFT_ALONE = ['docs/archive/', '.lemux/', '.claude/'];

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
const lines = (s: string) => s.split('\0').filter(Boolean);

export type Plan = {
  moves: (readonly [string, string])[];
  untracked: string[]; // specs git does not have: they move too, and git cannot bring them back
  edits: { file: string; count: number }[]; // by the path the file has now
  look: string[]; // "file:line" that names a spec folder without docs/
  make: string[];
  stamp: boolean;
};
type Saved = { workshop?: Record<string, { v?: number }> };
const store = (lemux: string) => path.join(lemux, 'app.json');
const textOf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

export function plan(dir: string, lemux: string): Plan {
  const moves = MOVES.filter(([from]) => fs.existsSync(path.join(dir, from)));
  const edits: Plan['edits'] = [];
  const look: string[] = [];
  const all = new Set(lines(git(dir, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')));
  for (const file of all) {
    const at = path.join(dir, file);
    if (LEFT_ALONE.some((d) => file.startsWith(d))) continue;
    if (!fs.lstatSync(at, { throwIfNoEntry: false })?.isFile()) continue;
    const bytes = fs.readFileSync(at);
    if (bytes.includes(0)) continue; // a picture or a film
    const text = bytes.toString('utf8');
    const count = text.match(OLD)?.length ?? 0;
    if (count) {
      // a file in another encoding would not survive being read and written
      if (!Buffer.from(text).equals(bytes)) look.push(`${file} (not UTF-8: not changed)`);
      else edits.push({ file, count });
    }
    if (moves.length) text.split('\n').forEach((l, i) => BARE.test(l) && look.push(`${file}:${i + 1}`));
  }
  const saved = JSON.parse(textOf(store(lemux)) || '{}') as Saved;
  return {
    moves,
    untracked: moves.flatMap(([from]) => lines(git(dir, 'ls-files', '-z', '--others', '--', from))),
    edits,
    look,
    make: NEW.filter((d) => !fs.existsSync(path.join(dir, d))),
    stamp: saved.workshop?.[dir]?.v === undefined,
  };
}
export const nothing = (p: Plan) => !p.moves.length && !p.edits.length && !p.make.length && !p.stamp;

// what must be true before anything is changed; empty when all is well
export function problems(dir: string, p: Plan): string[] {
  const bad: string[] = [];
  const top = git(dir, 'rev-parse', '--show-toplevel').trim();
  if (fs.realpathSync(top) !== dir) bad.push(`${dir} is not the top of its repo (${top} is)`);
  if (path.resolve(dir, git(dir, 'rev-parse', '--git-dir').trim()) !== path.join(dir, '.git'))
    bad.push('this is a branch folder, not the main checkout');
  const on = git(dir, 'branch', '--show-current').trim();
  if (on !== 'main') bad.push(`the main checkout is on "${on}", not main`);
  const changed = git(dir, 'status', '--porcelain', '--untracked-files=no').trimEnd();
  if (changed) bad.push(`there are uncommitted changes:\n${changed}`);
  for (const [, to] of p.moves) if (fs.existsSync(path.join(dir, to))) bad.push(`${to}/ is there already`);
  return bad;
}

const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
const movedTo = (file: string) => {
  const m = MOVES.find(([from]) => file.startsWith(`${from}/`));
  return m ? m[1] + file.slice(m[0].length) : file;
};
// Puts everything back. After a commit, git takes the commit back first; this does the rest.
// What it takes away is kept beside it in after/, never deleted.
function undoScript(dir: string, lemux: string, backup: string, head: string, p: Plan, hadStore: boolean) {
  const keep = (file: string) => {
    const at = path.join(backup, 'after', file);
    return `[ ! -e ${sh(file)} ] || { mkdir -p ${sh(path.dirname(at))}; mv ${sh(file)} ${sh(at)}; }`;
  };
  const back = [...new Set([...p.untracked, ...p.edits.map((e) => e.file)])].filter((f) =>
    fs.existsSync(path.join(backup, 'files', f))
  );
  return [
    '#!/bin/bash',
    '# Undoes the move to the workshop. Quit lemux-app first.',
    'set -e',
    `cd ${sh(dir)}`,
    `if [ "$(git rev-parse HEAD)" = ${head} ]; then git reset --hard -q ${head}`,
    `elif [ -n "$(git ls-files WIP_specs)" ]; then echo "The move is committed. Revert that commit first, then run this again."; exit 1; fi`,
    ...back.map((f) => keep(movedTo(f))),
    ...back.map(
      (f) => `mkdir -p ${sh(path.dirname(f))}; cp -p ${sh(path.join(backup, 'files', f))} ${sh(f)}`
    ),
    ...p.make.map((d) => `rm -f ${sh(`${d}/.gitkeep`)}`),
    // a folder with anything left in it stays
    ...[...p.make, ...p.moves.map(([, to]) => to)].map((d) => `rmdir ${sh(d)} 2>/dev/null || true`),
    `cp -p ${sh(store(lemux))} ${sh(path.join(backup, 'app.after.json'))}`,
    hadStore ? `cp -p ${sh(path.join(backup, 'app.json'))} ${sh(store(lemux))}` : `rm -f ${sh(store(lemux))}`,
    'echo "Undone."',
    '',
  ].join('\n');
}

export function migrate(dir: string, lemux: string, p: Plan): string {
  const backup = path.join(lemux, 'before-workshop', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backup, { recursive: true });
  const was = textOf(store(lemux));
  if (was) fs.copyFileSync(store(lemux), path.join(backup, 'app.json'));
  // git has every other file; these it could not give back
  const known = new Set(lines(git(dir, 'ls-files', '-z')));
  for (const f of new Set([...p.untracked, ...p.edits.map((e) => e.file).filter((f) => !known.has(f))])) {
    const to = path.join(backup, 'files', f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(dir, f), to);
  }
  const head = git(dir, 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(backup, 'undo.sh'), undoScript(dir, lemux, backup, head, p, !!was));

  for (const [from, to] of p.moves) git(dir, 'mv', from, to);
  for (const { file } of p.edits) {
    const at = path.join(dir, movedTo(file));
    fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replace(OLD, '$1'));
  }
  for (const d of p.make) {
    fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, d, '.gitkeep'), '');
  }
  if (p.stamp) {
    // read again: the app may have saved since
    const s = JSON.parse(textOf(store(lemux)) || '{}') as Saved;
    (s.workshop ??= {})[dir] = { ...empty(), ...s.workshop[dir], v: VERSION };
    fs.writeFileSync(`${store(lemux)}.tmp`, JSON.stringify(s, null, 2) + '\n');
    fs.renameSync(`${store(lemux)}.tmp`, store(lemux));
  }
  return backup;
}

function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const [folder, ...more] = args.filter((a) => a !== '--dry-run');
  if (!folder || more.length || folder.startsWith('-')) {
    console.error('usage: npx tsx migrate.ts <folder> [--dry-run]');
    process.exit(2);
  }
  const dir = fs.realpathSync(folder); // as the app does: it is the key in app.json
  const lemux = path.resolve(LEMUX_DIR);
  const p = plan(dir, lemux);
  if (nothing(p)) return console.log('Nothing to do: this folder has been moved to the workshop already.');
  const bad = problems(dir, p);
  const say = (title: string, all: string[]) =>
    all.length && console.log(`\n${title}\n${all.map((x) => `  ${x}`).join('\n')}`);
  console.log(`${dir}\n${store(lemux)}`);
  say(
    'Folders moved',
    p.moves.map(([a, b]) => `${a}/ -> ${b}/`)
  );
  say('Specs git does not have (moved too, still not in git)', p.untracked);
  say(
    'Files whose references change',
    p.edits.map((e) => `${movedTo(e.file)} (${e.count})`)
  );
  say(
    'Folders made',
    p.make.map((d) => `${d}/.gitkeep`)
  );
  if (p.stamp) say('app.json', [`workshop version ${VERSION} for this folder`]);
  say('Look at these by hand: they name a spec folder without docs/ in front', p.look);
  const trees = git(dir, 'worktree', 'list').trim().split('\n').slice(1);
  say('Branch folders that still have the specs at the old place', trees);
  if (bad.length) {
    say('Not done, nothing changed:', bad);
    process.exit(1);
  }
  if (dry) return console.log('\nDry run: nothing changed.');
  const backup = migrate(dir, lemux, p);
  console.log(
    `\nDone. Nothing is committed.\nBackup: ${backup}\nUndo:   bash ${sh(path.join(backup, 'undo.sh'))}`
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main();
