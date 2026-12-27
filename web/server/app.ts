// lemux-app — the sessions view. Every Claude Code session of one folder in a
// list, and the real claude CLI for one of them on screen. It reads sessions
// with the workstation's transcript reader; what it adds is the list: names,
// archive, delete, branch, and compacting with tinify-claude. Names live in the
// transcripts themselves, so the terminal's /resume list shows the same ones.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LEMUX_DIR } from './tree.js';
import { PROJECTS, munge, turns, textOf, ending } from './transcript.js';
import { WebSocketServer, type WebSocket } from 'ws';
import * as pty from 'node-pty';
import { CLAUDE_BIN } from './sessions.js';
import { dropsOf, insideDir, readyDrops, readyOwn } from './paths.js';
import { artifactsOf, artifactsAcross, namedIn, isSlug, idInLink } from './artifacts.js';
import * as W from './workshop.js';
import * as L from './lock.js';
import * as G from './saves.js';
import * as A from './parts/aliases.js';
import { lastEdited, type Last } from './lastedited.js';
import { shared } from './parts/shared.js';
import { closed, merge, mergeNow, draftAfter, reopened } from './parts/merge.js';
import { firstPrompt } from './parts/first-prompt.js';
import { search } from './parts/search.js';
import { widgetNames, widgetSaid, widgets, type Shelf } from './parts/widgets.js';
import { canvasSaid, hasCanvas, regionNames, sessionCanvas } from './parts/session-canvas.js';

const DIR = fs.realpathSync(process.env.LEMUX_APP_DIR || process.cwd());
const HOME = path.join(PROJECTS, munge(DIR)); // where Claude Code keeps this folder's transcripts
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'app');
const FILES = dropsOf(DIR);
// tinify-claude: the person's own install if there is one, else the copy that came with lemux-app
const BUNDLED = path.join(HERE, '..', '..', 'vendor');
const OWN_TINIFY = path.join(os.homedir(), '.claude', 'skills', 'tinify-claude', 'tinify-claude');
const TINIFY =
  process.env.TINIFY_CLAUDE ||
  (fs.existsSync(OWN_TINIFY) ? OWN_TINIFY : path.join(BUNDLED, 'tinify-claude', 'tinify-claude'));

// ---------- branches ----------
// A branch is a git branch in a folder of its own, where a spec gets built
// (git calls the folder a worktree; here it is simply the branch). The folder
// the app was started in holds the default one. A session is on the branch it
// last worked in. Where Claude Code files the transcript is no guide: it can
// move it back to the default branch when the CLI exits, and leave it there
// when the session is resumed inside a branch.
type Branch = {
  name: string;
  path: string; // its folder; none once that has been removed
  home: string; // where its sessions' transcripts are
  def?: boolean;
  gone?: boolean; // the folder was removed; the transcripts are still there
  merged?: boolean;
  ahead?: number;
  behind?: number;
  changed?: number;
};
const KEPT = `${munge(DIR)}--claude-worktrees-`;
const under = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((done, fail) =>
    execFile('git', ['-C', cwd, ...args], { timeout: 8000 }, (e, out, err) =>
      e ? fail(new Error(err.trim() || e.message)) : done(out.trim())
    )
  );
let branchesNow: Branch[] = [{ name: '', path: DIR, home: HOME, def: true }];
let branchesAt = 0;
let looking: Promise<Branch[]> | undefined;
const branches = () =>
  Date.now() - branchesAt < 3000
    ? branchesNow
    : (looking ??= look().finally(() => {
        branchesAt = Date.now();
        looking = undefined;
      }));
async function look(): Promise<Branch[]> {
  const trees = (await git(DIR, 'worktree', 'list', '--porcelain').catch(() => ''))
    .split('\n\n')
    .map((t) => ({
      path: /^worktree (.+)$/m.exec(t)?.[1] ?? '',
      name: /^branch refs\/heads\/(.+)$/m.exec(t)?.[1] ?? '',
    }))
    .filter((t) => t.path && fs.existsSync(t.path));
  const mine = trees.filter((t) => under(DIR, t.path)).sort((a, b) => b.path.length - a.path.length)[0];
  const def: Branch = { name: mine?.name ?? '', path: DIR, home: HOME, def: true };
  const base = await git(DIR, 'rev-parse', 'HEAD').catch(() => '');
  const others = await Promise.all(
    trees
      .filter((t) => t !== mine)
      .map(async (t): Promise<Branch> => {
        const [count, dirty, log] = await Promise.all([
          git(t.path, 'rev-list', '--left-right', '--count', `${base}...HEAD`).catch(() => ''),
          git(t.path, 'status', '--porcelain').catch(() => ''),
          t.name ? git(DIR, 'reflog', 'show', '--format=%gs', t.name, '--').catch(() => '') : '',
        ]);
        const [behind = 0, ahead = 0] = count.split(/\s+/).map(Number);
        const changed = dirty ? dirty.split('\n').length : 0;
        return {
          name: t.name || path.basename(t.path),
          path: t.path,
          home: path.join(PROJECTS, munge(t.path)),
          ahead,
          behind,
          changed,
          // work was committed on it once and none of it is its own any more: it went into the default branch
          merged: !ahead && !changed && log.split('\n').length > 1,
        };
      })
  );
  let kept: string[] = [];
  try {
    kept = fs.readdirSync(PROJECTS).filter((n) => n.startsWith(KEPT));
  } catch {
    /* no session was ever run on this machine */
  }
  const gone = kept
    .map((n) => path.join(PROJECTS, n))
    .filter((home) => !others.some((b) => b.home === home))
    .map((home): Branch => ({ name: path.basename(home).slice(KEPT.length), path: '', home, gone: true }));
  return (branchesNow = [def, ...others, ...gone]);
}
const fileOf = (id: string) =>
  branchesNow.map((b) => path.join(b.home, `${id}.jsonl`)).find((f) => fs.existsSync(f)) ??
  path.join(HOME, `${id}.jsonl`);
// the branch whose folder holds this one (a session at work in a branch's subfolder is on that branch)
const holding = (dir: string) =>
  branchesNow.filter((b) => b.path && under(dir, b.path)).sort((a, b) => b.path.length - a.path.length)[0];
const branchOf = (id: string) => {
  const at = meta(id)?.cwd;
  return (
    (at && holding(at)) || branchesNow.find((b) => b.home === path.dirname(fileOf(id))) || branchesNow[0]
  );
};
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// ---------- what the app itself remembers ----------
// archived: hidden from the list. replaced: a session a tiny copy took the
// place of (original → copy); the original stays on disk and is never shown.
// parent: the session a side quest was forked from.
// marks: the words a side quest was started from, by side quest.
type Aliases = Record<string, A.Alias[]>; // by session
type Store = {
  archived: string[];
  replaced: Record<string, string>;
  parent: Record<string, string>;
  marks: Record<string, string>;
  folded: Record<string, string>; // merged: a session → the one it went into; it stays on disk and is never run again
  widgets?: Record<string, Shelf>; // by session: which of its widgets are in the bar (parts/widgets.ts)
  workshop?: Record<string, unknown>; // by folder: who holds and owns what (workshop.ts)
  aliases?: Record<string, Aliases>; // by folder: the short names of what was brought into each session
};
const STORE = path.join(LEMUX_DIR, 'app.json');
function load(): Store {
  let saved: Partial<Store> = {};
  try {
    saved = JSON.parse(fs.readFileSync(STORE, 'utf8')) as Partial<Store>;
  } catch {
    /* first run */
  }
  return { archived: [], replaced: {}, parent: {}, marks: {}, folded: {}, ...saved };
}
function save(change: (s: Store) => void) {
  const s = load();
  change(s);
  fs.mkdirSync(LEMUX_DIR, { recursive: true });
  fs.writeFileSync(`${STORE}.tmp`, JSON.stringify(s, null, 2) + '\n');
  fs.renameSync(`${STORE}.tmp`, STORE);
}
// This folder's workshop: who holds which spec, who owns which artifact, what was merged.
const shop = () => W.read(load().workshop?.[DIR]);
// `because`: why a session that held a spec before the change and does not after it
// lost it. It is told so at its next turn, and does not find out from a refused edit.
function reshape(change: (w: W.Workshop) => void, because = '') {
  save((s) => {
    const w = W.read(s.workshop?.[DIR]);
    const had = Object.entries(w.specs).map(([n, x]) => [n, x.holder ?? ''] as const);
    change(w);
    if (because)
      for (const [n, was] of had) {
        const now = W.holderOf(w, n);
        if (was && was !== now)
          W.note(
            w,
            was,
            `You no longer hold ${n}: ${because}. ${now ? `"${titleOf(now)}" holds it now.` : 'No session holds it now.'}`
          );
      }
    (s.workshop ??= {})[DIR] = w;
  });
  broadcast({ type: 'workshop' });
}
const titleOf = (id: string) => meta(id)?.title || 'a session that is gone';
// the sessions a side quest came from, nearest first
function aboveOf(id: string): string[] {
  const { parent } = load();
  const out: string[] = [];
  for (let x = parent[id]; x && !out.includes(x) && x !== id; x = parent[x]) out.push(x);
  return out;
}

// What every session is told when it starts: the core guide, with this folder's
// paths in it. It goes into the system prompt, so it is still there after a
// compact. The CLI otherwise keeps the system prompt a conversation was first
// started with, so a session from before the workshop, or a side quest of one,
// would never be told: hence "snapshot off", on every launch.
const BIN = path.join(HERE, '..', 'bin'); // the `workshop` command
const GUIDE = path.join(LEMUX_DIR, 'guides', `${munge(DIR)}.md`);
function writeGuide() {
  fs.mkdirSync(path.dirname(GUIDE), { recursive: true });
  fs.writeFileSync(GUIDE, W.guideFor(fs.readFileSync(path.join(HERE, '..', 'agent-guide.md'), 'utf8'), DIR));
}
// And every CLI is handed the lock: a hook that asks the app before a tool call
// that names a spec or a shared file (lock.ts decides).
const LOCK = path.join(LEMUX_DIR, 'lock-settings.json');
function writeLock() {
  const hook = `'${path.join(BIN, 'lemux-lock').replaceAll("'", "'\\''")}'`;
  fs.writeFileSync(LOCK, JSON.stringify(L.settings(hook), null, 2) + '\n');
}
const TOLD = ['--append-system-prompt-file', GUIDE, '--system-prompt-snapshot', 'off', '--settings', LOCK];
// a session's turn ended: an override it had open closes, and it is making no widget
function endTurn(me: string) {
  const { overrides, code } = W.holdings(shop(), me);
  if (overrides.length || code) reshape((w) => void W.turnEnded(w, me));
  for (const part of PARTS) part.stopped?.(me, app);
}
// The hook of a session's CLI. A turn that ended is saved after the hook has its answer: it is
// not to wait for the network. The next turn waits a little for a save that is still going on,
// so that no file changes under it.
const HOOK_WAIT = 4500; // the hook itself gives up after 6 seconds
async function hooked(me: string, b: Record<string, unknown>): Promise<string> {
  const what = b.hook_event_name;
  if (what === 'UserPromptSubmit') {
    // a turn the person stopped ended with no Stop, and is saved now
    const saving = Promise.all([afterTurn.get(me), meta(me)?.open === false ? saveTurn(me, false) : null]);
    await Promise.race([saving, new Promise((go) => setTimeout(go, HOOK_WAIT).unref())]);
  }
  const says = lockSays(me, b);
  if (what === 'Stop') {
    const saving = new Promise((go) => setImmediate(go)).then(() => saveTurn(me, true));
    afterTurn.set(me, saving);
    void saving.finally(() => afterTurn.get(me) === saving && afterTurn.delete(me));
  }
  return says;
}
const afterTurn = new Map<string, Promise<void>>(); // by session: the save its last turn set off
// a session's CLI is about to use a tool: may it?
function lockSays(me: string, b: Record<string, unknown>): string {
  if (b.hook_event_name === 'UserPromptSubmit') {
    const says: string[] = [];
    // a turn the person stopped ends with no Stop: what it had open closes now. A prompt sent
    // while cc is at work is part of the turn that is going on, and closes nothing
    if (meta(me)?.open === false) endTurn(me);
    if (shop().notes[me]?.length) {
      // what changed for this session since its last turn
      let notes: string[] = [];
      reshape((w) => (notes = W.notesFor(w, me)));
      says.push(`From lemux-app, since your last turn:\n${notes.map((n) => `- ${n}`).join('\n')}`);
    }
    const names = aliasesSay(me, str(b.prompt));
    if (names) says.push(names);
    return says.length ? JSON.stringify(L.told(says.join('\n\n'))) : '';
  }
  if (b.hook_event_name === 'Stop') {
    endTurn(me);
    return '';
  }
  seeSpecs();
  const input = typeof b.tool_input === 'object' && b.tool_input !== null ? b.tool_input : {};
  const tool = str(b.tool_name);
  const about = tool.startsWith('mcp__') ? namedIn(tool, input as Record<string, unknown>) : [];
  const all = about.length ? artNow() : [];
  const arts = about
    // the Docs connector names much that is no artifact of this folder; the artifact tools name only artifacts
    .filter((key) => !tool.includes('Claude_Docs') || all.some((p) => p.key === key))
    .map((key) => ({ key, title: artTitle(key, all), mine: W.owns(shop(), me, key) }));
  const v = L.verdict(
    { tool, input: input as Record<string, unknown>, cwd: str(b.cwd) || DIR },
    {
      arts,
      main: DIR,
      branches: branchesNow.filter((x) => x.path && !x.def).map((x) => x.path),
      trees: branchesNow.filter((x) => x.path).map((x) => ({ path: x.path, name: x.name })),
      above: aboveOf(me),
      staged,
      shop: shop(),
      me,
      title: titleOf,
      store: STORE,
    }
  );
  const made = v.created;
  if (made) reshape((w) => W.created(w, made, me)); // the session that writes a new spec holds it
  if (v.code && !blocked.has(me)) {
    blocked.set(me, Date.now());
    broadcast({ type: 'workshop' });
  }
  return v.deny ? JSON.stringify(L.refused(v.deny)) : '';
}

// ---------- the short names of what is brought in ----------
const aliasesOf = (id: string) => load().aliases?.[DIR]?.[id] ?? [];
const nameThings = (change: (all: Aliases) => void) => save((s) => change(((s.aliases ??= {})[DIR] ??= {})));
// they go with the session when a copy takes its place
const aliasesTo = (was: string, now: string) =>
  nameThings((all) => {
    if (all[was]) all[now] = all[was];
    Reflect.deleteProperty(all, was);
  });
// A side quest has its parent's conversation, so it has the names in it too, and its own copy
// of the snapshots they stand for: the parent's go when the parent is compacted.
function aliasesFrom(parent: string, quest: string) {
  const had = aliasesOf(parent);
  if (!had.length) return;
  nameThings((all) => (all[quest] = had));
  if (fs.existsSync(snapsOf(parent))) fs.cpSync(snapsOf(parent), snapsOf(quest), { recursive: true });
}
// what the page says was brought into a session; nothing when it is not there
function thingFor(into: string, t: Record<string, unknown>): A.Thing | undefined {
  if (t.path) return A.fileThing(L.real(str(t.path)), L.real(FILES));
  if (t.spec) {
    const s = W.specsIn(DIR).find((x) => x.name === t.spec);
    return s && { kind: 'spec', what: s.name, name: s.name };
  }
  if (t.widget) {
    const w = widgetNames(DIR, into).find((x) => x.what === t.widget);
    return w && { kind: 'widget', what: w.what, name: w.title };
  }
  if (t.region) {
    const r = regionNames(DIR, into).find((x) => x.what === t.region);
    return r && { kind: 'region', ...r };
  }
  if (t.canvas) return { kind: 'canvas', what: 'canvas', name: 'canvas' };
  if (isId(t.session))
    return fs.existsSync(snapOf(into, t.session))
      ? { kind: 'session', what: t.session, name: titleOf(t.session) }
      : undefined;
  const a = artNow().find((x) => x.key === t.artifact && x.url);
  return a && { kind: 'artifact', what: a.key, name: a.title };
}
// Where the thing is now, looked up as the message is sent: a spec by its name, because its
// folder changes with its status.
function whereIs(me: string, { kind, what }: A.Alias): string {
  if (kind === 'spec') return W.specsIn(DIR).find((s) => s.name === what)?.file ?? '';
  if (kind === 'artifact') return artNow().find((a) => a.key === what)?.url ?? '';
  // a side quest has the names of its parent's widgets too, and its own come first
  if (kind === 'widget')
    return [me, ...aboveOf(me)].map((id) => widgetSaid(DIR, id, what)).find(Boolean) ?? '';
  if (kind === 'region') return canvasSaid(DIR, me, aboveOf(me), what);
  if (kind === 'canvas') return canvasSaid(DIR, me, []);
  const file = kind === 'session' ? snapOf(me, what) : what;
  return fs.existsSync(file) ? file : '';
}
// what cc is told about the names in the message being sent
function aliasesSay(me: string, message: string): string {
  if (resting.has(me)) return ''; // a merge's own prompt: the names in it are another session's
  // cc writes a widget's whole title, which the person may have copied: that is its name as well
  const whole = widgetNames(DIR, me).map(({ alias, what }) => ({ alias, what, kind: 'widget' as const }));
  // a region's name as it is now is its name too, and the canvas is there to be named once it is drawn on
  const regions = regionNames(DIR, me).map((r) => ({
    alias: `[region: ${r.name}]`,
    what: r.what,
    kind: 'region' as const,
  }));
  const canvas = hasCanvas(DIR, me) ? [{ alias: A.CANVAS, what: 'canvas', kind: 'canvas' as const }] : [];
  const { known, broken } = A.aliasesIn(message, [...aliasesOf(me), ...whole, ...regions, ...canvas]);
  if (broken.length) broadcast({ type: 'broken', session: me, names: broken });
  return A.explained(known, broken, (a) => whereIs(me, a));
}

// the sessions that were refused a change to the project's code, and when: said on the page for a while
const blocked = new Map<string, number>();
const BLOCKED_FOR = 10 * 60_000;
// the files a commit made in that folder now would take
function staged(cwd: string): string[] {
  try {
    const top = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      timeout: 4000,
    }).trim();
    return execFileSync('git', ['-C', cwd, 'diff', '--cached', '--name-only', '-z'], {
      encoding: 'utf8',
      timeout: 4000,
    })
      .split('\0')
      .filter(Boolean)
      .map((f) => L.real(path.join(top, f)));
  } catch {
    return [];
  }
}

// Who is calling. The page holds a word no session was given: a gesture that
// changes the workshop must come with it, so a session cannot make the
// person's gesture for them. Each CLI gets a word of its own, which says only
// which session it is.
const PAGE = crypto.randomUUID();
// The word reaches the page only through a link the app itself opens in the
// person's browser, good once. Fetching the page any other way gets no word,
// so a session cannot fetch it and then answer for the person.
const onceKeys = new Set<string>();
function keyed(): string {
  const k = crypto.randomUUID();
  onceKeys.add(k);
  return k;
}
const tokens = new Map<string, string>(); // a CLI's word → its session
let listeningOn = 0; // the port, once the server is up
function known(id: string): string {
  for (const [t, x] of tokens) if (x === id) return t;
  const t = crypto.randomUUID();
  tokens.set(t, id);
  return t;
}
const sessionEnv = (id: string) => ({
  LEMUX_SESSION: id,
  LEMUX_TOKEN: known(id),
  LEMUX_URL: `http://127.0.0.1:${listeningOn}`,
});

// A session asked to be given something. Nothing changes until the person
// answers in the app; the session's `workshop` command waits for that.
type Ask = {
  id: string;
  by: string;
  kind: 'spec' | 'artifact';
  what: string;
  at: number;
  waiting: Set<(yes: boolean) => void>;
};
const asks: Ask[] = [];
function settle(askId: string, yes: boolean): boolean {
  const i = asks.findIndex((a) => a.id === askId);
  if (i < 0) return false;
  const [a] = asks.splice(i, 1);
  // the spec may have moved or gone since it was asked for: finished text is given to nobody
  if (a.kind === 'spec' && !W.specsIn(DIR).some((s) => s.name === a.what && s.group.held)) yes = false;
  if (yes)
    reshape(
      (w) => (a.kind === 'spec' ? W.handed(w, a.what, a.by, W.PERSON) : W.give(w, a.what, a.by)),
      'the person passed it on'
    );
  else broadcast({ type: 'workshop' });
  for (const tell of a.waiting) tell(yes);
  return true;
}
// the question as the person reads it
function asked(a: Ask) {
  const w = shop();
  const by = `"${titleOf(a.by)}"`;
  const holder = W.holderOf(w, a.what);
  return {
    id: a.id,
    by: a.by,
    kind: a.kind,
    what: a.what,
    at: a.at,
    question:
      a.kind === 'artifact'
        ? `Add ${by} as an owner of ${artTitle(a.what)}? It will be able to view and edit it.`
        : holder
          ? `Pass ${a.what} from "${titleOf(holder)}" to ${by}? ${by} will be the only session that can edit it.`
          : `Give ${a.what} to ${by}? ${by} will be the only session that can edit it.`,
  };
}
const ASK_WAIT = Number(process.env.LEMUX_ASK_WAIT) || 100_000;
function raise(
  by: string,
  kind: Ask['kind'],
  what: string,
  req: http.IncomingMessage
): Promise<boolean | null> {
  let a = asks.find((x) => x.by === by && x.kind === kind && x.what === what);
  if (!a) {
    a = { id: crypto.randomUUID(), by, kind, what, at: Date.now(), waiting: new Set() };
    asks.push(a);
    broadcast({ type: 'workshop' });
  }
  const { waiting } = a;
  return new Promise((done) => {
    const tell = (yes: boolean | null) => {
      clearTimeout(timer);
      waiting.delete(tell);
      done(yes);
    };
    const timer = setTimeout(() => tell(null), ASK_WAIT);
    waiting.add(tell);
    req.on('close', () => tell(null)); // the command was stopped; the question stays up for the person
  });
}

// What the `workshop` command gets back, in words the session reads.
async function workshopSays(me: string, req: http.IncomingMessage, q: URLSearchParams): Promise<string> {
  const todo = q.get('do') || 'status';
  const said = (q.get('what') || '').trim();
  for (const part of PARTS) {
    const theirs = await part.says?.(me, todo, said, app);
    if (theirs !== undefined) return theirs;
  }
  seeSpecs();
  const w = shop();
  const specs = W.specsIn(DIR);
  const quoted = (id: string) => `"${titleOf(id)}"`;
  const pct = (name: string) => (w.specs[name]?.progress === undefined ? '' : `, ${w.specs[name].progress}%`);
  // the last checkpoint: where a session that takes the spec over goes on from
  const kept = (name: string) => {
    const c = w.specs[name]?.checkpoints?.at(-1);
    const at = c && new Date(c.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    return c
      ? `\n    last checkpoint: ${c.percent}%${c.note ? `, "${c.note}"` : ''}, ${at}, commit ${c.commit.slice(0, 9)}`
      : '';
  };
  const spec = (name: string) => {
    const s = specs.find((x) => x.name === name);
    return s ? `${name} (${s.group.name}${pct(name)})` : `${name} (its file is gone)`;
  };
  // where the command was run: the branch a spec started there is built on
  const here = holding(L.real(q.get('cwd') || '')) ?? branchOf(me);
  if (todo === 'status') {
    const arts = artNow();
    const art = (key: string) => {
      const a = arts.find((p) => p.key === key);
      return a ? `${a.title}${a.url ? ` ${a.url}` : ''} (${key})` : key;
    };
    const mine = W.holdings(shop(), me);
    const list = (names: string[], show: (n: string) => string) =>
      names.map((n) => `  ${show(n)}`).join('\n');
    return [
      `You are ${quoted(me)}.`,
      mine.holds.length ? `You hold:\n${list(mine.holds, (n) => spec(n) + kept(n))}` : 'You hold no spec.',
      ...(mine.overrides.length
        ? [`Open for you to change the text of, under an override:\n${list(mine.overrides, spec)}`]
        : []),
      codeSays(me, here),
      ...(mine.reads.length
        ? [
            `You can read, not write:\n${list(mine.reads, (n) => {
              const h = W.holderOf(w, n);
              return `${spec(n)}, ${h ? `held by ${quoted(h)}` : 'held by nobody'}`;
            })}`,
          ]
        : []),
      'Every session can read the specs in To do and Completed.',
      ...asks
        .filter((a) => a.by === me)
        .map((a) => `Asked for, and the person has not answered yet: ${a.what}`),
      mine.owns.length ? `You own these artifacts:\n${list(mine.owns, art)}` : 'You own no artifact.',
      ...(mine.shared.length ? [`Shared with every session:\n${list(mine.shared, art)}`] : []),
      ...(mine.merged.length
        ? [
            `Merged into you (search their transcripts, never wake them):\n${list(
              mine.merged,
              (id) => `${quoted(id)} ${fileOf(id)}`
            )}`,
          ]
        : []),
      `Specs are in ${DIR}: ${W.GROUPS.map((g) => `${g.folder}/`).join(' ')}`,
    ].join('\n');
  }
  if (!said)
    return `workshop: say what. For example: workshop ${todo} ${todo === 'own' ? '<artifact>' : '<spec>'}`;
  if (todo === 'own') {
    const { all, hits, key } = artCalled(said);
    if (hits.length > 1)
      return `Refused. More than one artifact is called ${said}: ${hits.map((p) => p.key).join(', ')}. Name one by its id.`;
    if (!key)
      return `Refused. No artifact of this project is called ${said}. The artifacts: ${all.map((p) => `${p.title} (${p.key})`).join(', ') || 'none yet'}`;
    const name = artTitle(key, all);
    if (W.owns(shop(), me, key)) return `You already own ${name}.`;
    const yes = await raise(me, 'artifact', key, req);
    return yes === null
      ? `No answer yet. Nothing changed. The question is still showing in the app; run "workshop" later to see whether you own ${name}.`
      : yes
        ? `The person agreed. You now own ${name}.`
        : `Declined. You were not added as an owner of ${name}.`;
  }
  // `code` is never a spec's name here: a spec called code.md is named with its .md
  if (todo === 'override' && said === 'code') return codeOverride(me, here, (q.get('more') || '').trim());
  const found = W.specsCalled(specs, said);
  if (todo === 'who') {
    const a = found.length ? undefined : artCalled(said).hits[0];
    if (a)
      return a.shared
        ? `${a.title} is shared with every session.`
        : `${a.title} is owned by ${a.owners.map(quoted).join(', ') || 'nobody'}.`;
    if (!found.length)
      return `No spec or artifact is called ${said}. The specs: ${specs.map((s) => s.name).join(', ') || 'none yet'}`;
    return found
      .map((s) => {
        const h = W.holderOf(w, s.name);
        const readers = w.specs[s.name]?.readers ?? [];
        return [
          `${s.file} (${s.group.name}): `,
          !s.group.held ? 'no session holds it' : h ? `held by ${quoted(h)}` : 'held by nobody',
          h === me ? ' (that is you)' : '',
          s.group.open
            ? '; every session can read it'
            : readers.length
              ? `; ${readers.map(quoted).join(', ')} can read it`
              : '',
          pct(s.name),
          w.specs[s.name]?.branch && s.group.key !== 'done'
            ? `; built on the branch ${w.specs[s.name].branch}`
            : '',
        ].join('');
      })
      .join('\n');
  }
  if (!['take', 'move', 'progress', 'back', 'override', 'branch'].includes(todo))
    return `workshop: no such request: ${todo}. Run "workshop help".`;
  if (!found.length)
    return `Refused. No spec is called ${said}. The specs: ${specs.map((s) => s.name).join(', ') || 'none yet'}`;
  if (found.length > 1)
    return `Refused. More than one spec fits ${said}: ${found.map((s) => s.file).join(', ')}. Name one.`;
  const [s] = found;
  const more = (q.get('more') || '').trim();
  const extra = (q.get('note') || '').trim(); // a checkpoint's note, or the spec's one line on main
  if (todo === 'move') {
    const to = W.groupCalled(more);
    if (!to)
      return `workshop: say which status. For example: workshop move ${s.name} ${W.WORD.todo}. The statuses: ${Object.values(W.WORD).join(', ')}`;
    const { no, says } = await moveSpec(s, to, me, { branch: here, subject: extra });
    if (no) return no;
    const now = W.specsIn(DIR).find((x) => x.name === s.name);
    const mine = W.holderOf(shop(), s.name) === me;
    return [
      `Moved. ${s.name} is ${to.name} now, at ${now?.file ?? path.join(DIR, to.folder, s.name)}.`,
      to.key === 'wip' && mine ? 'You hold it and can edit it freely.' : '',
      to.key === 'todo' ? `Its text is agreed: to change it, run: workshop override ${s.name} "<why>"` : '',
      to.key === 'staging' ? 'It is ready for the person, who reads it and merges it.' : '',
      says,
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (todo === 'progress' || todo === 'back') {
    const n = /^\d{1,3}%?$/.test(more) ? Number(more.replace('%', '')) : NaN;
    const no = W.mayProgress(w, me, s, n, titleOf);
    if (no) return no;
    try {
      return todo === 'back' ? await goBack(s.name, n, me) : await checkpoint(s.name, n, extra);
    } catch (e) {
      if (e instanceof G.No) return `Refused. ${e.message}`;
      throw e;
    }
  }
  if (todo === 'override') {
    if (more === 'done')
      return closeOverride(s.name, me)
        ? `Closed. ${s.name} is no longer open for you to change.`
        : `You had no override open on ${s.name}.`;
    const no = W.mayOverride(w, me, s, more);
    if (no) return no;
    const h = W.holderOf(w, s.name);
    reshape((x) => {
      W.override(x, s.name, me, more);
      if (h && h !== me)
        W.note(
          x,
          h,
          `"${titleOf(me)}" is changing the text of ${s.name}, which you hold, under an override: ${more}. Read it again before you build on.`
        );
    });
    return `Open. You can change the text of ${s.file} until this turn ends, or until you run: workshop override ${s.name} done. An override is for the spec's text only: it moves nothing, sets no percent and unlocks no code.${s.group.key === 'doing' && h === me ? ' If what is to be built changed, set the percent again.' : ''}`;
  }
  if (todo === 'branch') {
    if (W.holderOf(w, s.name) !== me)
      return (
        W.mayMoveBy(w, s.name, me, titleOf) ||
        `Refused. You do not hold ${s.name}. To hold it, run: workshop take ${s.name}`
      );
    if (s.group.key !== 'doing')
      return `Refused. ${s.name} is ${s.group.name}. A spec is built on a branch while it is In progress.`;
    if (here.def && w.specs[s.name]?.branch !== here.name && (await repo()))
      return `Refused. ${s.name} has a branch of its own, and this is the main folder.`;
    reshape((x) => W.builtOn(x, s.name, here.name));
    return `${s.name} is built on the branch ${here.name} now, in ${here.path}. You can change code there.`;
  }
  if (W.holderOf(w, s.name) === me) return `You already hold ${s.name}.`;
  if (!s.group.held) return W.refusal(w, me, s, 'write', titleOf);
  if (!W.holderOf(w, s.name)) {
    // nobody holds it: it is taken from no one, so nobody is asked
    reshape((x) => W.handed(x, s.name, me, me));
    return `You now hold ${s.name}, at ${s.file}. Nobody held it.`;
  }
  const yes = await raise(me, 'spec', s.name, req);
  if (yes === null)
    return `No answer yet. Nothing changed. The question is still showing in the app; run "workshop" later to see whether you hold ${s.name}.`;
  const holder = W.holderOf(shop(), s.name);
  return yes
    ? `The person agreed. You now hold ${s.name}, at ${s.file}.`
    : `Declined. You were not given ${s.name}. It stays with ${holder ? quoted(holder) : 'nobody'}.`;
}
// `workshop override code "<why>"`, and `done`: a change outside a spec, on the branch it is run on.
function codeOverride(me: string, here: Branch, why: string): string {
  if (why === 'done') {
    let had = false;
    reshape((w) => (had = W.codeDone(w, me)));
    return had ? 'Closed. Code is no longer open for you.' : 'You had no code override open.';
  }
  const no = W.mayOverrideCode(shop(), me, here.name, why, aboveOf(me), W.specsIn(DIR), titleOf);
  if (no) return no;
  blocked.delete(me);
  reshape((w) => W.overrideCode(w, me, here.name, why));
  return `Open. You can change code on the branch ${here.name}, in ${here.path}, until this turn ends, or until you run: workshop override code done. It is never a way to build. Your reason is kept and shown to the person.`;
}
// What the page shows of the workshop.
// A spec nobody holds says which session last edited it: a hint for the person
// who is about to hand it to one, and no more than that. Read from every
// transcript of the folder, so it is kept for a minute.
let lasts: Record<string, Last> = {};
let lastsAt = 0;
function lastEditor(name: string): string {
  if (Date.now() - lastsAt > 60_000) {
    lasts = lastEdited(DIR, load().replaced);
    lastsAt = Date.now();
  }
  return lasts[name]?.session ?? '';
}
const whoSays = (by: W.Who) =>
  by === W.PERSON ? 'You' : by === W.OUTSIDE ? 'Outside the app' : by === 'app' ? 'The app' : titleOf(by);
function specRow(s: W.SpecFile, w = shop(), all = W.specsIn(DIR)) {
  const holder = s.group.held ? W.holderOf(w, s.name) : '';
  const r = w.specs[s.name];
  const stray = W.strayed(w, s);
  const last = r?.history?.at(-1);
  const lines = unsaidIn(s.file);
  return {
    name: s.name,
    group: s.group.key,
    file: s.file,
    ...(r?.progress === undefined || s.group.key === 'wip' ? {} : { progress: r.progress }),
    holder,
    readers: s.group.held && !s.group.open ? (r?.readers ?? []) : [],
    ...(s.group.held && !holder && lastEditor(s.name) ? { last: lastEditor(s.name) } : {}),
    ...(r?.branch && s.group.key !== 'done' && s.group.key !== 'wip' ? { branch: r.branch } : {}),
    // the sessions changing its text under an override, and why
    ...(r?.overrides?.length ? { overrides: r.overrides.map((o) => ({ by: o.by, why: o.why })) } : {}),
    // every status it may go to from here, and why not for the others
    moves: Object.fromEntries(
      W.GROUPS.filter((g) => g.key !== s.group.key).map((g) => [
        g.key,
        mayGo(s, g, w).replace(/^Refused\. /, ''),
      ])
    ),
    // a session moved it last: the person is told, and can move it back
    ...(last?.what === 'move' && W.isSession(last.by) && last.to === s.group.key
      ? { moved: { by: last.by, from: last.from, at: last.at } }
      : {}),
    // what is wrong with it, for the person to see
    ...(stray ? { stray } : {}),
    ...(lines ? { says: lines } : {}),
    ...(all.filter((x) => x.name === s.name).length > 1 ? { twin: true } : {}),
    // what the app's git did last for it: said while it has a branch, and gone once it is merged
    ...(s.group.held && s.group.key !== 'wip'
      ? { saved: r?.saved, unsent: r?.unsent, collision: r?.collision, pr: r?.pr }
      : {}),
  };
}
// a status or percent line that got into a spec's text past the lock
const unsaidAt = new Map<string, { m: number; says: string }>();
function unsaidIn(file: string): string {
  try {
    const m = fs.statSync(file).mtimeMs;
    const had = unsaidAt.get(file);
    if (had?.m === m) return had.says;
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(2000);
    const n = fs.readSync(fd, buf, 0, 2000, 0);
    fs.closeSync(fd);
    const says = W.saysStatus(buf.toString('utf8', 0, n));
    unsaidAt.set(file, { m, says });
    return says;
  } catch {
    return '';
  }
}
// The app looks at where every spec is: one moved outside it is taken as moved where the
// table allows that, and marked where it does not.
function see(w: W.Workshop, specs: W.SpecFile[]) {
  W.seen(w, specs);
  // a spec started before the app remembered branches is built where its session works
  for (const s of specs) {
    const r = w.specs[s.name];
    if (s.group.key === 'doing' && r?.holder && r.branch === undefined) r.branch = branchOf(r.holder).name;
  }
}
function seeSpecs() {
  const specs = W.specsIn(DIR);
  const w = shop();
  const before = JSON.stringify(w.specs);
  see(w, specs);
  if (JSON.stringify(w.specs) === before) return;
  save((s) => {
    const now = W.read(s.workshop?.[DIR]);
    see(now, specs);
    (s.workshop ??= {})[DIR] = now;
  });
}
function workshopNow() {
  seeSpecs();
  const w = shop();
  const specs = W.specsIn(DIR);
  return {
    groups: W.GROUPS,
    specs: specs.map((s) => specRow(s, w, specs)),
    artifacts: artNow(),
    merged: w.merged,
    merging: mergeNow(),
    asks: asks.map(asked),
    blocked: [...blocked]
      .filter(([id, at]) => Date.now() - at < BLOCKED_FOR && !codeOf(id, w, specs))
      .map(([id]) => id),
    // each session: may it change code now, and under which spec
    code: Object.fromEntries(list().map((x) => [x.id, codeOf(x.id, w, specs)])),
    // and the code overrides it opened lately, newest first
    coded: Object.fromEntries(
      [...new Set(w.code.map((o) => o.by))].map((id) => [
        id,
        W.codeLately(w, id).map(({ branch, why, at }) => ({ branch, why, at })),
      ])
    ),
  };
}
// the spec a session is building, if it may change code now; or its code override, and why
function codeOf(
  id: string,
  w = shop(),
  specs = W.specsIn(DIR)
): { spec: string; branch: string; why?: string } | null {
  const o = W.codeOpen(w, id);
  if (o) return { spec: '', branch: o.branch, why: o.why };
  const builders = [id, ...aboveOf(id)];
  const s = specs.find((x) => x.group.key === 'doing' && builders.includes(W.holderOf(w, x.name)));
  return s ? { spec: s.name, branch: w.specs[s.name]?.branch ?? '' } : null;
}
function codeSays(me: string, here: Branch): string {
  const w = shop();
  const no = W.mayBuild(w, me, here.name, aboveOf(me), W.specsIn(DIR), titleOf);
  const o = W.codeOpen(w, me);
  const under = o && `under an override: ${o.why}`;
  if (!no)
    return o?.branch === here.name
      ? `You can change code on the branch ${here.name}, ${under}`
      : `You can change code on the branch ${here.name}, under ${codeOf(me, { ...w, code: [] })?.spec}.${o ? ` Code is open for you on the branch ${o.branch} too, ${under}` : ''}`;
  return `You cannot change code here. ${no.replace(/^Refused\. /, '')}${o && o.branch !== here.name ? `\nCode is open for you on the branch ${o.branch}, ${under}` : ''}`;
}

// ---------- the one move ----------
// Every change of a spec's status goes through here: the person's drag, the
// Status list, starting a spec with a session, and a session's own command.
// What the table needs is looked up at this moment; nothing watches.
function mayGo(
  s: W.SpecFile,
  to: W.Group,
  w = shop(),
  more: { holder?: string; branch?: Branch; pr?: W.Facts['pr']; hint?: boolean } = {}
) {
  const r = w.specs[s.name];
  const branch =
    more.branch ??
    branchesNow.find((b) => b.name === r?.branch && b.path) ??
    (r?.holder ? branchOf(r.holder) : undefined);
  return W.mayMove(
    s.name,
    s.group,
    to,
    {
      progress: r?.progress,
      holder: more.holder ?? r?.holder,
      branch: branch?.path ? branch.name : undefined,
      pr: more.pr ?? 'none',
    },
    more.hint ?? false
  );
}
// The project's repository, looked up when it is needed: nothing when the folder is not one.
const repo = () => G.repoOf(DIR);
const refusal = (no: string) => ({ no, says: '' });
type Moved = { no: string; says: string }; // `no`: why it did not move; `says`: what else there is to know
const moving = new Set<string>(); // the specs being moved now: the git of a move takes seconds
// `by`: the person, or the session that asks. `holder`: the session the person
// starts it with. `branch`: where a session ran the command. `subject`: its one line on main.
type How = { holder?: string; branch?: Branch; subject?: string };
async function moveSpec(s: W.SpecFile, to: W.Group, by: W.Who, more: How = {}): Promise<Moved> {
  if (moving.has(s.name)) return refusal(`Refused. ${s.name} is being moved now.`);
  moving.add(s.name);
  try {
    return await moveNow(s, to, by, more);
  } catch (e) {
    if (e instanceof G.No) return refusal(`Refused. ${e.message}`);
    throw e;
  } finally {
    moving.delete(s.name);
  }
}
async function moveNow(s: W.SpecFile, to: W.Group, by: W.Who, more: How): Promise<Moved> {
  const w = shop();
  const asks = W.isSession(by);
  const mine = asks ? W.mayMoveBy(w, s.name, by, titleOf) : '';
  if (mine) return refusal(mine);
  const r: Partial<W.SpecRec> = w.specs[s.name] ?? {};
  const g = await repo();
  // who would build it: the session named, the one that has it, or the session asking
  const holder = more.holder ?? (W.holderOf(w, s.name) || (asks ? by : ''));
  const works = more.branch ?? (holder ? branchOf(holder) : undefined);
  const needs = W.rule(s.group.key, to.key);
  const merging = 'merged' in needs && !!needs.merged;
  // the branch of its own that it is built on. One built in the main folder has nothing to merge
  const own = g && r.branch && r.branch !== g.main ? r.branch : '';
  const where = merging && own ? await G.whereIs(g!, own, r.pr) : 'none';
  // the person's move is the merge, so an open pull request does not stop it
  const pr = where === 'open' && !asks ? 'merged' : where;
  // one with no folder to work in yet is given one
  const site = to.key === 'doing' ? { branch: works?.path || !g ? works : branchesNow[0] } : {};
  const no = mayGo(s, to, w, { holder, pr, hint: asks, ...site });
  if (no) return refusal(no);
  const there = path.join(DIR, to.folder, s.name);
  if (fs.existsSync(there)) return refusal(`Refused. ${to.name} already has a spec called ${s.name}.`);

  // the git the move implies. What it cannot do it throws, and then nothing has moved
  let branch = to.key === 'doing' ? works?.name : undefined;
  let subject = r.subject;
  let number = r.pr;
  let says = '';
  if (g && to.key === 'doing' && s.group.key === 'todo') {
    const free =
      works && !works.def && works.path && !W.branchTaken(w, works.name, s.name) ? works : undefined;
    const had = free ?? branchesNow.find((b) => b.name === own && b.path);
    const at = await G.start(g, s.name, W.ONE_COPY, {
      ...(had ? { folder: { branch: had.name, path: had.path } } : {}),
      branch: own,
      pr: had && had.name !== own ? undefined : r.pr,
    });
    branch = at.branch;
    number = at.pr;
    says = `It is built on the branch ${at.branch}, in the folder ${at.path}. Work there: you can change code in that folder now. The app saves it, so you commit and push nothing.`;
  } else if (g && to.key === 'doing') {
    branch = r.branch;
    if (own && g.hub && number) await g.hub.draft(number, true);
  } else if (g && own && s.group.key === 'doing' && !merging) {
    // out of In progress: what was done so far is kept
    const at = folderOf(own);
    if (to.key === 'staging') {
      if (more.subject) {
        const bad = G.badSubject(more.subject);
        if (bad) return refusal(`Refused. That is not a line for the project's history. ${bad}`);
        subject = more.subject;
      }
      if (!subject && asks)
        return refusal(
          `Refused. Say in one line what was built. It is the pull request's title and the spec's one commit on ${g.main}. For example: workshop move ${s.name} staging "feat(ui): add dark mode"`
        );
      subject ??= G.fallbackSubject(s.name);
      number = (await toStaging(g, s.name, at, subject)) ?? number;
      says = g.hub ? `Its pull request, number ${number}, is ready to be read.` : '';
    } else if (at)
      await inFolder(at.path, async () => noted(s.name, at, g, await G.save(g, at, saying(s.name), false)));
  } else if (g && own && merging && where === 'open') {
    subject ??= G.fallbackSubject(s.name);
    // straight from In progress: it goes through what Staging would have done
    if (s.group.key === 'doing') number = (await toStaging(g, s.name, folderOf(own), subject)) ?? number;
    await G.squash(g, own, subject, W.ONE_COPY, number);
  }
  const behind = g && merging && own ? await G.bringUp(g) : '';

  fs.mkdirSync(path.dirname(there), { recursive: true });
  fs.renameSync(s.file, there);
  try {
    reshape(
      (x) => {
        W.move(x, s.name, s.group.key, to.key, by, {
          ...(more.holder ? { holder: more.holder } : {}),
          ...(branch !== undefined ? { branch } : {}),
        });
        const now = x.specs[s.name];
        if (number && own + (branch ?? '')) now.pr = number;
        if (subject) now.subject = subject;
        if (merging && own && where !== 'none') now.tidy = true;
        // started by the person: the session was not there to be told where
        if (!asks && says && to.key === 'doing' && holder)
          W.note(x, holder, `The person started ${s.name} with you. ${says}`);
      },
      to.key === 'done'
        ? 'it is Completed'
        : `${asks ? `"${titleOf(by)}"` : 'the person'} started it with another session`
    );
  } catch (e) {
    fs.renameSync(there, s.file); // all of the move, or none of it
    throw e;
  }
  branchesAt = 0;
  if (g && merging && own) {
    // it is merged and Completed whatever comes of the rest, which is said and not undone
    const filed = await G.fileSpec(
      g,
      s.name,
      to.folder,
      W.GROUPS.map((x) => x.folder)
    ).catch((e: Error) => `The spec could not be committed on ${g.main}: ${e.message}.`);
    says = [behind && `The main folder could not be brought up to date: ${behind}.`, filed]
      .filter(Boolean)
      .join(' ');
    void tidyUp().catch((e: Error) => console.error(e.message));
  }
  return { no: '', says };
}

// ---------- what the app saves ----------
// A save commits a spec's folder and sends it: when its percent is set, when a turn of a session
// that builds it ends, and when it moves. One at a time in a folder.
const folderOf = (branch: string): G.Folder | undefined => {
  const b = branchesNow.find((x) => x.name === branch && x.path && !x.def);
  return b && { branch: b.name, path: b.path };
};
const saving = new Map<string, Promise<unknown>>(); // by folder: the last save asked for
function inFolder<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const next = (saving.get(folder) ?? Promise.resolve()).catch(() => undefined).then(work);
  saving.set(folder, next);
  const done = () => saving.get(folder) === next && saving.delete(folder);
  next.then(done, done);
  return next;
}
const saying = (name: string, percent?: number, note = '') =>
  `chore: save ${G.wordsOf(name)}${percent === undefined ? '' : ` at ${percent}%`}${note ? `, ${note}` : ''}`;
// what came of a save goes on the record; what its session is to be told of it is returned
function noted(name: string, at: G.Folder, g: G.Repo, x: G.Saved): string[] {
  let tell: string[] = [];
  const now = shop().specs[name];
  const same =
    !x.made &&
    !x.open &&
    now?.saved &&
    (now.unsent ?? '') === x.unsent &&
    (now.skipped ?? []).join() === x.skipped.join() &&
    (!x.collision || x.collision.join() === (now.collision ?? []).join());
  if (!same)
    reshape((w) => {
      tell = W.saved(w, name, x, { folder: at.path, main: g.main, merge: G.mergeLine(g) });
    });
  return tell;
}
// the spec's own folder, for a spec that is built in one
async function building(name: string): Promise<{ g: G.Repo; at: G.Folder } | undefined> {
  await branches();
  const g = await repo();
  const at = folderOf(shop().specs[name]?.branch ?? '');
  return g && at && at.branch !== g.main ? { g, at } : undefined;
}
const UNSETTLED = (files: string[]) =>
  `The merge in its folder is not finished: ${files.join(', ')} still have both sides in them. Settle them first.`;
// the percent, and the code it stands for
async function checkpoint(name: string, percent: number, note: string): Promise<string> {
  const b = await building(name);
  let tell: string[] = [];
  let saved = '';
  if (!b) reshape((w) => W.setProgress(w, name, percent));
  else
    await inFolder(b.at.path, async () => {
      const x = await G.save(b.g, b.at, saying(name, percent, note), false);
      if (x.open) throw new G.No(UNSETTLED(x.open));
      tell = noted(name, b.at, b.g, x);
      reshape((w) =>
        W.checkpoint(w, name, { percent, commit: x.commit, at: Date.now(), ...(note ? { note } : {}) })
      );
      saved = x.unsent ? ' It is saved here, and is sent with the next save.' : ' It is saved.';
    });
  const next = percent === 100 ? ` Next: workshop move ${name} staging "<what was built, in one line>"` : '';
  return [`${name} is at ${percent}%.${saved}${next}`, ...tell].join('\n');
}
async function goBack(name: string, percent: number, me: string): Promise<string> {
  const c = W.checkpointAt(shop(), name, percent);
  if (!c) {
    const all = [...new Set((shop().specs[name]?.checkpoints ?? []).map((x) => `${x.percent}%`))];
    return `Refused. ${name} has no checkpoint at ${percent}%. ${all.length ? `It has: ${all.join(', ')}.` : 'It has none yet.'}`;
  }
  const b = await building(name);
  if (!b) return `Refused. ${name} has no folder of its own to go back in.`;
  return inFolder(b.at.path, async () => {
    const x = await G.save(b.g, b.at, saying(name), false);
    if (x.open) throw new G.No(UNSETTLED(x.open));
    noted(name, b.at, b.g, x);
    const commit = await G.back(b.g, b.at, c.commit, `chore: go back to ${G.wordsOf(name)} at ${percent}%`);
    reshape((w) => W.wentBack(w, name, { ...c, commit, at: Date.now() }, me));
    return `${name} is back at ${percent}%, in ${b.at.path}. What it was before is kept, as the commit ${x.commit.slice(0, 9)}. Read the files again before you change them.`;
  });
}
// all saved, main in it, its pull request ready: the pull request's number, or why not
async function toStaging(
  g: G.Repo,
  name: string,
  at: G.Folder | undefined,
  subject: string
): Promise<number | undefined> {
  if (!at) throw new G.No(`The folder ${name} is built in is gone.`);
  return inFolder(at.path, async () => {
    const { saved: x, pr } = await G.stage(g, at, name, subject, shop().specs[name]?.pr);
    if (x.open) throw new G.No(UNSETTLED(x.open));
    const tell = noted(name, at, g, x);
    if (x.collision?.length)
      throw new G.No(
        tell[0] ??
          `${g.main} and ${name} changed the same lines: ${x.collision.join(', ')}. In ${at.path} run: ${G.mergeLine(g)}. Settle them first.`
      );
    if (x.unsent) throw new G.No(`Its work could not be sent: ${x.unsent}. It is saved on this machine.`);
    reshape((w) => W.checkpoint(w, name, { percent: 100, commit: x.commit, at: Date.now() }));
    return pr;
  });
}
// A session's turn ended: the spec it builds is saved. `catchUp`: main is merged in too, if it
// moved, but not under another session that is at work in the folder.
async function saveTurn(me: string, catchUp: boolean): Promise<void> {
  try {
    const name = [me, ...aboveOf(me)]
      .flatMap((id) =>
        W.specsIn(DIR).filter((s) => s.group.key === 'doing' && W.holderOf(shop(), s.name) === id)
      )
      .at(0)?.name;
    const b = name && !moving.has(name) ? await building(name) : undefined;
    if (name && b)
      await inFolder(b.at.path, async () => {
        const busy = list().some(
          (x) => x.id !== me && x.live && x.state === 'busy' && x.branch === b.at.branch
        );
        const x = await G.save(b.g, b.at, saying(name), catchUp && !busy);
        const tell = noted(name, b.at, b.g, x);
        const holder = W.holderOf(shop(), name);
        if (tell.length && holder) reshape((w) => tell.forEach((t) => W.note(w, holder, t)));
      });
    if (catchUp) await tidyUp(me);
  } catch (e) {
    // nothing is lost: the work is in its folder, and the next save takes it
    console.error(`a save did not work: ${e instanceof Error ? e.message : String(e)}`);
  }
}
// The folders and branches of merged specs go, once no session is at work in them. `ended`: the
// session whose turn just ended, which its transcript may not say yet.
let tidying = Promise.resolve();
const tidyUp = (ended = '') => (tidying = tidying.catch(() => undefined).then(() => tidyNow(ended)));
async function tidyNow(ended: string): Promise<void> {
  const due = Object.entries(shop().specs).filter(([, r]) => r.tidy && r.branch);
  if (!due.length) return;
  const g = await repo();
  if (!g) return;
  await branches();
  for (const [name, r] of due) {
    const branch = r.branch!;
    const b = branchesNow.find((x) => x.name === branch && x.path && !x.def);
    const shared = Object.entries(shop().specs).some(
      ([n, x]) => n !== name && x.branch === branch && x.seen !== 'done'
    );
    const inIt = b
      ? list().filter((x) => x.branch === branch || under(clis.get(x.id)?.cwd ?? '', b.path))
      : [];
    if (shared || inIt.some((x) => (x.state === 'busy' && x.id !== ended) || clis.get(x.id)?.draft)) continue;
    // a CLI cannot go on in a folder that is gone: it is started again in the main one
    const open = inIt.filter((x) => clis.has(x.id));
    if (b && (await G.dirty(b.path))) continue; // files that were never saved: the person's to look at
    if (ended && open.length) await new Promise((go) => setTimeout(go, 1500)); // its last words are being written
    open.forEach((x) => closeCli(x.id));
    for (let n = 0; n < 40 && open.some((x) => clis.has(x.id)); n++)
      await new Promise((go) => setTimeout(go, 100));
    const no = await G.tidy(g, { branch, ...(b ? { path: b.path } : {}) }, r.pr).catch(
      (e: Error) => e.message
    );
    if (no) {
      console.error(`the branch ${branch} was not removed: ${no}`);
      continue;
    }
    if (b) bringHome(b.home);
    reshape((w) => void (w.specs[name] && Reflect.deleteProperty(w.specs[name], 'tidy')));
    branchesAt = 0;
    broadcast({ type: 'state' });
  }
}
// The transcripts of the sessions of a folder that is gone, put where the CLI looks for them when
// it is started in the main folder.
function bringHome(from: string) {
  if (from === HOME || !fs.existsSync(from)) return;
  fs.mkdirSync(HOME, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    if (!isId(f.replace(/\.jsonl$/, '')) || fs.existsSync(path.join(HOME, f))) continue;
    fs.renameSync(path.join(from, f), path.join(HOME, f));
  }
}
function closeOverride(name: string, session: string): boolean {
  let had = false;
  reshape((w) => (had = W.overrideDone(w, name, session)));
  return had;
}
// Once, when the app starts: the percent an older spec carries in its text is read into the
// app's records and taken out of the file. A Draft has none.
function migrateProgress() {
  for (const s of W.specsIn(DIR)) {
    const text = fs.readFileSync(s.file, 'utf8');
    const percent = W.progressOf(text);
    if (percent === undefined) continue;
    reshape((w) => W.migrated(w, s.name, s.group.key, percent));
    fs.writeFileSync(s.file, W.withoutProgress(text));
  }
}

// ---------- the list ----------
function firstSaid(f: string): string {
  const said = textOf(turns(f, true).find((t) => t.role === 'user')?.blocks ?? [])[0] ?? '';
  // compacted: what comes first now is the CLI's own summary, and the person's words are above it
  return said.startsWith('This session is being continued from a previous conversation')
    ? firstPrompt(f) || said
    : said;
}
type Meta = {
  id: string;
  title: string;
  mtime: number; // the file's
  size: number;
  at: number; // when something was last said, which is what the list goes by
  open: boolean; // the last thing said is not the end of a turn: cc was, or is, at work
  born: string; // the folder the session started in
  cwd: string; // the folder it last worked in
  long: boolean; // its conversation has grown to where it is worth shortening
};
const metas = new Map<string, Meta>();
// How full the conversation was at its last request, as the transcript records it. Past LONG
// the page reminds the person that it can be compacted. (A compacted copy starts at nought.)
const LONG = 100_000;
function fullness(text: string): number {
  const at = text.lastIndexOf('"cache_read_input_tokens"');
  if (at < 0) return 0;
  const near = text.slice(Math.max(0, at - 150), at + 60);
  const n = (k: string) => Number(new RegExp(`"${k}":(\\d+)`).exec(near)?.[1] ?? 0);
  return n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens');
}

// A session's name: the one the person gave it, else the one Claude Code gave
// it, else the opening of its first prompt. Null when nothing was ever said.
function meta(id: string): Meta | null {
  const f = fileOf(id);
  let st: fs.Stats;
  try {
    st = fs.statSync(f);
  } catch {
    return null;
  }
  const hit = metas.get(id);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  const text = fs.readFileSync(f, 'utf8');
  let custom = '';
  let ai = '';
  for (const m of text.matchAll(/^.*"type":"(?:custom|ai)-title".*$/gm)) {
    try {
      const r = JSON.parse(m[0]) as { customTitle?: string; aiTitle?: string };
      custom = r.customTitle || custom;
      ai = r.aiTitle || ai;
    } catch {
      /* half-written line */
    }
  }
  const title = custom || ai || firstSaid(f).replace(/\s+/g, ' ').slice(0, 60);
  if (!title) return null;
  const end = ending(text);
  const cwds = [...text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)];
  const unquote = (m?: RegExpMatchArray) => {
    try {
      return JSON.parse(`"${m?.[1] ?? ''}"`) as string;
    } catch {
      return ''; // an odd path: where the file is will do
    }
  };
  const [born, cwd] = [unquote(cwds[0]), unquote(cwds.at(-1))];
  const m = {
    id,
    title,
    mtime: st.mtimeMs,
    size: st.size,
    at: end.at || st.mtimeMs,
    open: end.open,
    born,
    cwd,
    long: fullness(text) > LONG,
  };
  metas.set(id, m);
  return m;
}
// The folder a session is run in: its branch's, which is where Claude Code
// looks for it. A new one starts where its parent is, or on the branch asked for.
function cwdFor(id: string, fork?: unknown, branch?: unknown): string {
  const b = fs.existsSync(fileOf(id))
    ? branchOf(id)
    : isId(fork)
      ? branchOf(fork)
      : branchesNow.find((x) => x.name === branch);
  return b?.path && fs.existsSync(b.path) ? b.path : DIR;
}
// cc is at work: its turn is unfinished and it last said or did something in the last few
// minutes (an old unfinished turn in a file that was merely reopened is not work)
const atWork = (m: Meta) => m.open && Date.now() - m.at < 10 * 60_000;

function list() {
  const st = load();
  const ids = new Set(
    branchesNow.flatMap((b) => {
      try {
        return fs
          .readdirSync(b.home)
          .filter((n) => n.endsWith('.jsonl'))
          .map((n) => n.slice(0, -6));
      } catch {
        return []; // no session was ever run here
      }
    })
  );
  const now = (id: string) => {
    while (st.replaced[id] && ids.has(st.replaced[id])) id = st.replaced[id];
    return id;
  };
  const rows = [...ids]
    .filter((id) => !st.folded[id]) // merged into another
    .filter((id) => now(id) === id) // an original is out of sight for as long as its tiny copy exists
    .flatMap((id) => {
      const m = meta(id);
      if (!m) return [];
      const parent = st.parent[id] ? now(st.parent[id]) : '';
      const on = branchOf(id);
      // it started on one branch and moved to another: the first keeps a way to it
      const from = holding(m.born);
      return [
        {
          id,
          title: m.title,
          mtime: m.at,
          state: atWork(m) ? 'busy' : 'idle',
          archived: st.archived.includes(id),
          ...(m.long ? { long: true } : {}),
          live: clis.has(id), // its CLI is open here
          file: fileOf(id),
          branch: on.name,
          ...(from && from !== on ? { from: from.name } : {}),
          ...(parent && parent !== id ? { parent, excerpt: st.marks[id] } : {}),
        },
      ];
    });
  // a CLI opened on a new session has no transcript until something is said, and
  // then one with no name until something is said that can be its name
  const named = new Set(rows.map((r) => r.id));
  for (const [id, cli] of clis)
    if (!named.has(id) && now(id) === id && !st.folded[id])
      rows.push({
        id,
        title: 'new session',
        mtime: Date.now(),
        state: 'idle',
        archived: false,
        live: true,
        file: ids.has(id) ? fileOf(id) : '',
        branch: (ids.has(id) ? branchOf(id) : (branchesNow.find((b) => b.path === cli.cwd) ?? branchesNow[0]))
          .name,
      });
  return rows.sort((a, b) => b.mtime - a.mtime);
}

// The artifacts a session made, changed, opened or linked to, and those of the
// sessions it is a side quest of (it started out knowing what they knew) or a
// tiny copy of (compacting drops the tool calls that showed them).
function artifacts(id: string) {
  const { parent, replaced } = load();
  const original = Object.fromEntries(Object.entries(replaced).map(([o, copy]) => [copy, o]));
  const mine: string[] = [];
  for (const todo = [id, ...(shop().merged[id] ?? [])]; todo.length;) {
    const at = todo.pop()!;
    if (mine.includes(fileOf(at))) continue;
    mine.push(fileOf(at));
    todo.push(...[parent[at], original[at]].filter((x): x is string => !!x));
  }
  const folder = branchesNow.flatMap((b) => {
    try {
      return fs
        .readdirSync(b.home)
        .filter((n) => n.endsWith('.jsonl'))
        .map((n) => path.join(b.home, n));
    } catch {
      return [];
    }
  });
  return artifactsOf(mine, folder);
}
// Every artifact of the folder, whichever session is open, with its owners. One
// met for the first time belongs to the sessions that made or changed it; a
// session that only opened or linked it does not own it.
function artNow() {
  const { replaced } = load();
  const sessions: Record<string, string[]> = {};
  for (const r of list()) {
    const mine = [r.id, ...(shop().merged[r.id] ?? [])]; // what was merged into it was made by it now
    for (let more = true; more;) {
      more = false;
      for (const [old, copy] of Object.entries(replaced))
        if (mine.includes(copy) && !mine.includes(old)) more = !!mine.push(old);
    }
    sessions[r.id] = mine.map(fileOf);
  }
  const folder = branchesNow.flatMap((b) => {
    try {
      return fs
        .readdirSync(b.home)
        .filter((n) => n.endsWith('.jsonl'))
        .map((n) => path.join(b.home, n));
    } catch {
      return [];
    }
  });
  const all = artifactsAcross(sessions, folder);
  const makers = (by: Record<string, string>) =>
    Object.entries(by)
      .filter(([, did]) => did === 'made' || did === 'edited')
      .map(([id]) => id);
  if (all.some((p) => !shop().artifacts[p.key]))
    reshape((w) => all.forEach((p) => W.firstSeen(w, p.key, makers(p.by))));
  const w = shop();
  return all.map((p) => ({
    key: p.key,
    slug: p.slug,
    url: p.url,
    title: p.title || 'Untitled artifact',
    kind: p.kind,
    at: p.at,
    owners: w.artifacts[p.key]?.owners ?? [],
    shared: w.artifacts[p.key]?.shared === true,
  }));
}
// the artifact a session or the page means by a slug, a link or a title
function artCalled(said: string) {
  const all = artNow();
  const want = idInLink(said) ?? said;
  const hits = all.filter(
    (p) => p.key === want || p.slug === want || p.title.toLowerCase() === said.toLowerCase()
  );
  return { all, hits, key: hits.length === 1 ? hits[0].key : !hits.length && isSlug(want) ? want : '' };
}
const artTitle = (key: string, all = artNow()) =>
  all.find((p) => p.key === key)?.title ?? `the artifact ${key}`;

// ---------- actions ----------
// A session dragged onto another is brought in as a snapshot: a tiny copy
// made by tinify-claude, kept in temp for the session it was dropped on only.
// The dragged session is not changed and the copy never joins the list (it is
// made under a stand-in Claude Code folder, so it is not filed beside the
// original); deleting the session it was dropped on deletes its snapshots.
const SNAPS = path.join(os.tmpdir(), 'lemux-app-snapshots');
const snapsOf = (into: string) => path.join(SNAPS, into);
const snapOf = (into: string, id: string) => path.join(snapsOf(into), `${id}.jsonl`);
async function snapshot(into: string, id: string): Promise<string> {
  if (!fs.existsSync(TINIFY))
    throw new Error('tinify-claude is missing: run the lemux-app install line again');
  if (!fs.existsSync(fileOf(id))) throw new Error('that session has nothing in it yet');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-app-snap-'));
  try {
    const home = path.join(stage, 'projects', 'p');
    fs.mkdirSync(home, { recursive: true });
    fs.symlinkSync(fileOf(id), path.join(home, `${id}.jsonl`));
    const made = path.join(stage, 'made');
    await new Promise<void>((done, fail) =>
      execFile(
        TINIFY,
        ['--session', id, '--no-open', '--no-animation', '--relaunch', made],
        {
          timeout: 60000,
          env: {
            ...process.env,
            CLAUDE_CONFIG_DIR: stage,
            TMPDIR: stage,
            PATH: `${process.env.PATH}:${BUNDLED}`,
          },
        },
        (e, _out, err) => (e ? fail(new Error(err.trim().split('\n').pop() || e.message)) : done())
      )
    );
    const copy = fs.readFileSync(made, 'utf8').trim();
    if (!isId(copy)) throw new Error('tinify-claude made no copy');
    fs.mkdirSync(snapsOf(into), { recursive: true, mode: 0o700 });
    fs.renameSync(path.join(home, `${copy}.jsonl`), snapOf(into, id));
    return snapOf(into, id);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// The name goes into the transcript, the way /rename writes it.
function rename(id: string, name: string) {
  fs.appendFileSync(
    fileOf(id),
    JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: id }) + '\n'
  );
  broadcast({ type: 'state' });
}

// Gone from the list, recoverable from the Trash where there is one.
function remove(id: string) {
  const trash = path.join(os.homedir(), '.Trash');
  for (const p of [fileOf(id), fileOf(id).slice(0, -6)]) {
    if (!fs.existsSync(p)) continue;
    if (fs.existsSync(trash)) fs.renameSync(p, path.join(trash, `${Date.now()}-${path.basename(p)}`));
    else fs.rmSync(p, { recursive: true });
  }
  metas.delete(id);
}

// A tiny copy made by tinify-claude takes the original's place in the list.
function replace(id: string, copy: string) {
  save((s) => {
    s.replaced[id] = copy;
    if (s.parent[id]) s.parent[copy] = s.parent[id];
    if (s.marks[id]) s.marks[copy] = s.marks[id];
    if (s.archived.includes(id)) s.archived.push(copy);
  });
  reshape((w) => W.replaced(w, id, copy)); // what it held, read and owned is the copy's
  for (const part of PARTS) part.replaced?.(id, copy, app);
  for (const a of asks) if (a.by === id) a.by = copy; // and so is what it was asking for
  if (fs.existsSync(snapsOf(id))) fs.renameSync(snapsOf(id), snapsOf(copy));
  aliasesTo(id, copy);
}

// A file or folder dropped on the page arrives without its path (browsers
// keep that back), so it is found again by name: in this folder first, then
// anywhere through Spotlight. It is recognised by its size and time, a
// folder by what it holds.
type Dropped = { name?: unknown; dir?: unknown; size?: unknown; mtime?: unknown; kids?: unknown };
function isIt(p: string, d: Dropped): boolean {
  try {
    const st = fs.statSync(p);
    const kids = Array.isArray(d.kids) ? d.kids.map(str) : [];
    if (d.dir) return st.isDirectory() && kids.every((k) => fs.existsSync(path.join(p, path.basename(k))));
    return st.isFile() && st.size === d.size && Math.abs(st.mtimeMs - Number(d.mtime)) < 2000;
  } catch {
    return false;
  }
}
function named(dir: string, name: string, left = { n: 30000 }): string[] {
  let all: fs.Dirent[] = [];
  try {
    all = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    /* not ours to read */
  }
  return all.flatMap((e) =>
    left.n-- <= 0
      ? []
      : [
          ...(e.name === name ? [path.join(dir, e.name)] : []),
          ...(e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git'
            ? named(path.join(dir, e.name), name, left)
            : []),
        ]
  );
}
async function locate(d: Dropped): Promise<string> {
  const name = path.basename(str(d.name));
  if (!name) return '';
  const here = named(DIR, name).find((p) => isIt(p, d));
  if (here) return here;
  const spotlight = await new Promise<string[]>((done) =>
    execFile('mdfind', ['-name', name], { timeout: 4000 }, (_e, out) => done(out.split('\n')))
  );
  return spotlight.find((p) => path.basename(p) === name && isIt(p, d)) ?? '';
}

// ---------- http ----------
function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
function readBody(req: http.IncomingMessage, max = 30_000_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => {
      s += c;
      if (s.length > max) reject(new Error('too large'));
    });
    req.on('end', () => {
      try {
        const v: unknown = s ? JSON.parse(s) : {};
        resolve(typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
      } catch {
        reject(new Error('not JSON'));
      }
    });
    req.on('error', reject);
  });
}

const clients = new Set<http.ServerResponse>();
function broadcast(msg: unknown) {
  for (const c of clients) c.write(`data: ${JSON.stringify(msg)}\n\n`);
}
async function api(req: http.IncomingMessage, res: http.ServerResponse, p: string): Promise<void> {
  await branches();
  if (req.method === 'GET') {
    if (p === '/api/workshop') return json(res, 200, workshopNow());
    for (const part of PARTS)
      if (await part.get?.(p, new URL(req.url || '/', 'http://localhost').searchParams, req, res, app))
        return;
    if (p === '/api/workshop/spec') {
      const name = new URL(req.url || '/', 'http://localhost').searchParams.get('name');
      const s = W.specsIn(DIR).find((x) => x.name === name);
      if (!s) return json(res, 404, { error: 'that spec is gone' });
      return json(res, 200, {
        ...specRow(s),
        text: fs.readFileSync(s.file, 'utf8'),
        history: (shop().specs[s.name]?.history ?? []).map((e) => ({
          ...e,
          who: whoSays(e.by),
          ...(e.from ? { fromName: W.groupOf(e.from)?.name } : {}),
          ...(e.to ? { toName: W.groupOf(e.to)?.name } : {}),
          ...(e.session ? { to_who: titleOf(e.session) } : {}),
        })),
      });
    }
    if (p === '/api/workshop/session') {
      // a session's own command: it says who it is with the word its CLI was started with
      const me = tokens.get(str(req.headers['x-lemux-token']));
      const q = new URL(req.url || '/', 'http://localhost').searchParams;
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return void res.end(
        me
          ? await workshopSays(me, req, q)
          : 'workshop: lemux-app does not know this session. Nothing changed.'
      );
    }
    if (p === '/api/sessions')
      return json(res, 200, {
        dir: DIR,
        sessions: list(),
        branches: branchesNow.map((b) => ({ ...b, home: undefined })),
      });
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    const id = p.split('/')[3];
    if (p.startsWith('/api/artifacts/') && isId(id)) return json(res, 200, { artifacts: artifacts(id) });
    if (p.startsWith('/api/session/') && isId(id)) return json(res, 200, { turns: turns(fileOf(id), true) });
    return json(res, 404, { error: 'not found' });
  }
  const b = await readBody(req);
  const id = isId(b.id) ? b.id : '';
  if (p === '/api/show') {
    show(listeningOn); // in the person's browser, never back to whoever asked
    return json(res, 200, { ok: true });
  }
  if (p === '/api/workshop/lock') {
    // the hook of a CLI we started, saying who it is with the word it was given
    const me = tokens.get(str(req.headers['x-lemux-token']));
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return void res.end(
      me ? await hooked(me, b) : JSON.stringify(L.refused('Refused. lemux-app does not know this session.'))
    );
  }
  if (p.startsWith('/api/workshop/')) {
    // the workshop changes by the person's hand only
    if (req.headers['x-lemux-page'] !== PAGE)
      return json(res, 403, { error: 'only the person can do this, in the app' });
    for (const part of PARTS) if (await part.post?.(p, b, req, res, app)) return;
    if (p === '/api/workshop/answer') {
      const a = asks.find((x) => x.id === str(b.ask));
      if (!a || !settle(a.id, b.yes === true)) return json(res, 404, { error: 'that was already answered' });
      const given = a.kind === 'spec' ? W.holderOf(shop(), a.what) === a.by : W.owns(shop(), a.by, a.what);
      return b.yes === true && !given
        ? json(res, 409, { error: `${a.what} is no longer something a session can be given` })
        : json(res, 200, { ok: true });
    }
    if (p === '/api/workshop/alias') {
      // brought into a session: the names that are typed into its prompt for them
      if (!id) return json(res, 400, { error: 'no session named' });
      const said = (Array.isArray(b.things) ? b.things : []) as Record<string, unknown>[];
      const things = said.flatMap((t) => thingFor(id, t) ?? []);
      if (things.length < said.length) return json(res, 404, { error: 'that is not there any more' });
      const { replaced } = load();
      const now = (x: string) => {
        for (const seen = new Set<string>(); replaced[x] && !seen.has(x); x = replaced[x]) seen.add(x);
        return x;
      };
      let aliases: string[] = [];
      nameThings((all) => {
        const mine = (all[id] ??= []);
        // a session that was compacted since is still the same one
        aliases = things.map((t) => A.aliasFor(mine, t, (x, y) => now(x) === now(y)));
      });
      return json(res, 200, { aliases });
    }
    if (/^\/api\/workshop\/(give|share)$/.test(p)) {
      // an artifact's owners: one more, or every session
      const key = str(b.artifact);
      if (!key) return json(res, 400, { error: 'no artifact named' });
      const to = isId(b.session) ? b.session : '';
      if (!p.endsWith('share') && !to) return json(res, 400, { error: 'no session named' });
      reshape((w) => (p.endsWith('share') ? W.share(w, key, b.on !== false) : W.give(w, key, to)));
      return json(res, 200, { ok: true });
    }
    const spec = W.specsIn(DIR).find((s) => s.name === str(b.spec));
    if (!spec) return json(res, 404, { error: 'that spec is gone' });
    const refused = (no: string) => json(res, 409, { error: no.replace(/^Refused\. /, '') });
    if (p === '/api/workshop/move') {
      const to = W.groupOf(str(b.group));
      if (!to) return json(res, 400, { error: 'no such status' });
      const { no, says } = await moveSpec(spec, to, W.PERSON);
      return no ? refused(no) : json(res, 200, { ok: true, says });
    }
    if (p === '/api/workshop/back') {
      // moved outside the app to where the table does not let it go: back where the app last saw it
      const stray = W.strayed(shop(), spec);
      const from = stray && W.groupOf(stray.from);
      if (!from) return json(res, 409, { error: 'it is where it may be' });
      const there = path.join(DIR, from.folder, spec.name);
      if (fs.existsSync(there)) return refused(`${from.name} already has a spec called ${spec.name}.`);
      fs.mkdirSync(path.dirname(there), { recursive: true });
      fs.renameSync(spec.file, there);
      reshape((w) => W.putBack(w, spec.name));
      return json(res, 200, { ok: true });
    }
    if (p === '/api/workshop/rename') {
      // by the app, so that it keeps its session, its percent and its history
      const base = str(b.to).trim().replace(/\.md$/i, '');
      if (!/^[\w][\w .-]{0,80}$/.test(base))
        return json(res, 400, { error: 'a spec is named with letters, numbers, dots, dashes and spaces' });
      const name = path.posix.join(path.posix.dirname(spec.name), `${base}.md`);
      if (name === spec.name) return json(res, 200, { ok: true });
      if (W.specsIn(DIR).some((x) => x.name === name))
        return refused(`There is a spec called ${name} already.`);
      fs.renameSync(spec.file, path.join(DIR, spec.group.folder, name));
      reshape((w) => W.renamed(w, spec.name, name));
      nameThings((all) => {
        for (const a of Object.values(all).flat())
          if (a.kind === 'spec' && a.what === spec.name) a.what = name;
      });
      return json(res, 200, { ok: true, name });
    }
    const who = isId(b.session) ? b.session : '';
    if (!who) return json(res, 400, { error: 'no session named' });
    if (p === '/api/workshop/pass') {
      // a spec waiting to be built starts with this: it becomes In progress, built by this session
      if (spec.group.key === 'done') return json(res, 409, { error: 'a Completed spec stays as it is' });
      if (spec.group.key === 'todo') {
        const { no } = await moveSpec(spec, W.groupOf('doing')!, W.PERSON, { holder: who });
        return no ? refused(no) : json(res, 200, { ok: true });
      }
      reshape((w) => W.handed(w, spec.name, who, W.PERSON), 'the person passed it on');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/workshop/read') {
      if (spec.group.open) return json(res, 409, { error: 'every session can read it already' });
      reshape((w) => (b.on === false ? W.stopReading(w, spec.name, who) : W.letRead(w, spec.name, who)));
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'not found' });
  }
  if (p === '/api/snapshot') {
    if (!id || !isId(b.of) || b.of === id) return json(res, 400, { error: 'nothing to bring in' });
    return json(res, 200, { file: await snapshot(id, b.of) });
  }
  if (p === '/api/locate') {
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20) as Dropped[];
    return json(res, 200, { paths: await Promise.all(items.map(locate)) });
  }
  if (p === '/api/upload') {
    const name = (str(b.name) || 'file').replace(/[^\w.-]+/g, '_').slice(0, 80);
    const data = Buffer.from(str(b.data), 'base64');
    const had = A.sentBefore(FILES, name, data);
    if (had) return json(res, 200, { path: had });
    readyDrops(DIR);
    const file = path.join(FILES, `${Date.now()}-${name}`);
    fs.writeFileSync(file, data);
    return json(res, 200, { path: file });
  }
  if (p === '/api/archive') {
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter(isId);
    save((s) => {
      s.archived = s.archived.filter((x) => !ids.includes(x));
      if (b.on) s.archived.push(...ids);
    });
    return json(res, 200, { ok: true });
  }
  if (p === '/api/branch') {
    // a new branch: a git branch in a folder of its own, where Claude Code puts them too
    const name = str(b.name).trim().replace(/\s+/g, '-');
    if (!name) return json(res, 400, { error: 'a branch needs a name' });
    await git(DIR, 'check-ref-format', '--branch', name);
    const dir = path.join(DIR, '.claude', 'worktrees', name.replace(/[^\w.-]+/g, '-'));
    // made without the spec folders and the shared files: there is one copy of those, here
    await git(DIR, 'worktree', 'add', '--no-checkout', '-b', name, dir);
    await git(dir, 'sparse-checkout', 'set', '--no-cone', '/*', ...W.ONE_COPY.map((f) => `!/${f}/`));
    await git(dir, 'checkout', name);
    await G.passOver(DIR, dir);
    branchesAt = 0;
    return json(res, 200, { ok: true, name });
  }
  if (p === '/api/branch/delete') {
    // Only one with nothing left to lose: merged, or its folder already gone.
    // Its sessions are archived, not deleted.
    const br = branchesNow.find((x) => x.name === b.name && !x.def && (x.merged || x.gone));
    if (!br) return json(res, 409, { error: 'that branch is not merged yet' });
    const ids = list()
      .filter((s) => s.branch === br.name)
      .map((s) => s.id);
    ids.forEach(closeCli);
    if (!br.gone) await git(DIR, 'worktree', 'remove', br.path); // git refuses one with changes not committed
    save((s) => (s.archived = [...new Set([...s.archived, ...ids])]));
    branchesAt = 0;
    if (!br.gone) await git(DIR, 'branch', '-d', br.name); // and refuses a branch that is not merged
    return json(res, 200, { ok: true });
  }
  if (p === '/api/term/close') {
    closeCli(id);
    return json(res, 200, { ok: true });
  }
  if (!id || !fs.existsSync(fileOf(id))) return json(res, 404, { error: 'unknown session' });
  if (p === '/api/rename') {
    const name = str(b.name).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) return json(res, 400, { error: 'a name needs letters' });
    rename(id, name);
    return json(res, 200, { ok: true });
  }
  if (resting.has(id)) return json(res, 409, { error: 'this session is still working' });
  if (p === '/api/uncompact') {
    // Compacting taken back: the tiny copy goes to the Trash and the session it took the place
    // of is in the list again, with what the copy held, read and owned.
    const was = Object.entries(load().replaced).find(([, copy]) => copy === id)?.[0];
    if (!was || !fs.existsSync(fileOf(was))) return json(res, 404, { error: 'the original is gone' });
    await closed(id, app); // or its cli would write the copy's file back
    save((s) => {
      Reflect.deleteProperty(s.replaced, was);
      Reflect.deleteProperty(s.parent, id);
      Reflect.deleteProperty(s.marks, id);
      s.archived = s.archived.filter((x) => x !== id);
    });
    reshape((w) => W.replaced(w, id, was));
    for (const part of PARTS) part.replaced?.(id, was, app);
    for (const a of asks) if (a.by === id) a.by = was;
    if (fs.existsSync(snapsOf(id))) fs.renameSync(snapsOf(id), snapsOf(was));
    aliasesTo(id, was);
    remove(id);
    return json(res, 200, { id: was });
  }
  if (p === '/api/delete') {
    // A session goes together with its side quests, and theirs; a tiny copy
    // goes together with the originals it stands for.
    const st = load();
    const all = [id];
    for (let more = true; more;) {
      more = false;
      for (const [old, copy] of Object.entries(st.replaced))
        if (all.includes(copy) && !all.includes(old)) more = !!all.push(old);
      for (const [child, parent] of Object.entries(st.parent))
        if (all.includes(parent) && !all.includes(child)) more = !!all.push(child);
    }
    if (all.some((x) => resting.has(x)))
      return json(res, 409, { error: 'one of its side quests is still working' });
    all.forEach(closeCli);
    all.forEach(remove);
    for (const x of all) fs.rmSync(snapsOf(x), { recursive: true, force: true });
    save((s) => {
      s.archived = s.archived.filter((x) => !all.includes(x));
      for (const x of all) {
        delete s.replaced[x];
        delete s.parent[x];
        delete s.marks[x];
      }
    });
    nameThings((names) => all.forEach((x) => Reflect.deleteProperty(names, x)));
    // its specs are left unheld, and what it was asking for is no longer asked
    for (const a of asks.filter((a) => all.includes(a.by))) settle(a.id, false);
    reshape((w) => all.forEach((x) => W.gone(w, x)));
    for (const part of PARTS) all.forEach((x) => part.gone?.(x, app));
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'not found' });
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', // the canvas's
};
// The canvas is a page of its own in a frame: it draws, and reaches nothing. What it shows and
// what it saves goes through the page around it.
const CANVAS = '/excalidraw/frame.html';
const SEALED = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  'img-src data: blob:',
  "frame-ancestors 'self'",
].join('; ');
const VENDOR: Record<string, string | undefined> = {
  '/vendor/marked.js': 'marked/lib/marked.esm.js',
  '/vendor/xterm.mjs': '@xterm/xterm/lib/xterm.mjs',
  '/vendor/xterm.css': '@xterm/xterm/css/xterm.css',
  '/vendor/addon-fit.mjs': '@xterm/addon-fit/lib/addon-fit.mjs',
};
function serveStatic(res: http.ServerResponse, pathname: string, host: string, key = false) {
  const lib = VENDOR[pathname];
  const file = lib
    ? path.join(HERE, '..', 'node_modules', lib)
    : path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
  if (!lib && !insideDir(file, PUBLIC)) return void res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return void res.writeHead(404).end('not found');
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache', // a reload always gets the page as it is on disk
      // a widget's frame holds what the page wrote in it, and can be sent nowhere else; the one
      // page that is shown in a frame is the canvas
      'content-security-policy': pathname === CANVAS ? SEALED : `frame-src http://${host}${CANVAS}`,
    });
    // opened by the app's own link: the page is handed the word that marks a request as the person's
    res.end(
      key && !lib && path.basename(file) === 'index.html'
        ? data.toString().replace('</head>', `<meta name="lemux-page" content="${PAGE}" /></head>`)
        : data
    );
  });
}

// The page can start sessions that run without permission prompts, so only
// the page itself may call: no other site's script, no other host name.
const ours = (host: string | undefined) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');
function trusted(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  return ours(req.headers.host) && (!origin || ours(origin.replace(/^https?:\/\//, '')));
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url || '/', 'http://localhost');
  if (!trusted(req)) return void res.writeHead(403).end();
  if (!pathname.startsWith('/api/'))
    return serveStatic(
      res,
      pathname,
      req.headers.host ?? '',
      onceKeys.delete(new URL(req.url || '/', 'http://localhost').searchParams.get('k') ?? '')
    );
  api(req, res, pathname).catch((e: unknown) =>
    json(res, 500, { error: e instanceof Error ? e.message : String(e) })
  );
});

// ---------- the terminal ----------
// The working area is claude itself: the real CLI in a pty, started the way
// `cc` starts it, one per session. It keeps running when the page looks at
// another session or goes away, and the page comes back to it as it left it.
// typed: someone wrote in it, so it is theirs to come back to even with nothing said yet
type Cli = {
  term: pty.IPty;
  tail: string;
  sockets: Set<WebSocket>;
  cwd: string;
  typed: boolean;
  draft: string; // what is typed and not sent, as near as the keys tell
};
const clis = new Map<string, Cli>();
// their files are being rewritten, or they were merged into another: nothing may be started on them
const resting = new Set<string>(Object.keys(load().folded));
const wss = new WebSocketServer({ noServer: true });
const HELPER = path.join(
  HERE,
  '../node_modules/node-pty/prebuilds',
  `${process.platform}-${process.arch}`,
  'spawn-helper'
);
type Size = { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv };

// Highlighting something must not touch the person's clipboard, but the CLI
// copies every highlight, and has no setting for one session only. So it gets
// clipboard programs of our own, first on its PATH, that drop what claude hands
// them while the mouse was the last thing used (its "held" file is there). Any
// other copy goes through to the real one: /copy, or a command cc runs.
const CLIP = path.join(LEMUX_DIR, 'clip');
const heldFile = (pid: number) => path.join(CLIP, `held-${pid}`);
const letGo = (pid: number) => fs.rmSync(heldFile(pid), { force: true });
function clipPrograms() {
  fs.mkdirSync(CLIP, { recursive: true });
  const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
  for (const name of ['pbcopy', 'wl-copy', 'xclip', 'xsel']) {
    const real = (process.env.PATH ?? '')
      .split(path.delimiter)
      .filter((dir) => dir !== CLIP) // started from a CLI that has ours already
      .map((dir) => path.join(dir, name))
      .find((f) => fs.existsSync(f));
    if (!real) continue;
    const script = `#!/bin/sh\n[ -e ${quoted(CLIP)}/held-$PPID ] && exec cat >/dev/null\nexec ${quoted(real)} "$@"\n`;
    fs.writeFileSync(path.join(CLIP, name), script, { mode: 0o755 });
  }
}
// a mouse button going down holds copies back; a key lets them through again.
// The mouse moving, focus and the terminal's own replies say nothing either way.
function hold(pid: number, typed: string) {
  const code = typed.startsWith('\x1b[') ? typed.slice(2) : '';
  if (/^<\d;/.test(code)) fs.writeFileSync(heldFile(pid), '');
  else if (!/^[<IO?>]/.test(code)) letGo(pid);
}
// The CLI's terminal is the page, not the tmux pane the server may have been
// started from: told of that pane, claude copies through it and writes to it.
function cliEnv(id: string): NodeJS.ProcessEnv {
  const env = {
    ...process.env,
    ...sessionEnv(id),
    PATH: [CLIP, BIN, process.env.PATH ?? ''].join(path.delimiter),
  };
  for (const k of ['TMUX', 'TMUX_PANE', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'])
    Reflect.deleteProperty(env, k);
  return env;
}

function cliFor(id: string, size: Size, q: URLSearchParams): Cli {
  const ask = q.get('cmd') || '';
  const had = clis.get(id);
  if (had) return had;
  // a side quest: the parent's whole conversation under a new id, named for its first question
  const fork = isId(q.get('fork')) && fs.existsSync(fileOf(q.get('fork')!)) ? q.get('fork')! : '';
  const how = fs.existsSync(fileOf(id))
    ? ['--resume', id]
    : fork
      ? ['--resume', fork, '--fork-session', '--session-id', id]
      : ['--session-id', id];
  if (fork && how.length > 2) {
    const excerpt = (q.get('excerpt') || '').slice(0, 1000);
    const name = (q.get('name') || '').replace(/\s+/g, ' ').slice(0, 60);
    save((s) => {
      s.parent[id] = fork;
      if (excerpt) s.marks[id] = excerpt;
    });
    aliasesFrom(fork, id);
    let tries = 60; // the name can only be written once claude has made the file
    const naming = setInterval(() => {
      if (fs.existsSync(fileOf(id)) && name) rename(id, name);
      if (fs.existsSync(fileOf(id)) || !--tries) clearInterval(naming);
    }, 1500);
  }
  const term = pty.spawn(
    CLAUDE_BIN,
    ['--dangerously-skip-permissions', ...TOLD, ...how, ...(ask ? [ask] : [])],
    size
  );
  const cli: Cli = { term, tail: '', sockets: new Set(), cwd: size.cwd, typed: false, draft: '' };
  term.onData((d) => {
    cli.tail = (cli.tail + d).slice(-300_000);
    for (const ws of cli.sockets) ws.send(d);
  });
  term.onExit(() => {
    clis.delete(id);
    tokens.delete(known(id));
    letGo(term.pid);
    for (const ws of cli.sockets) ws.close();
  });
  clis.set(id, cli);
  reopened(id, cli);
  return cli;
}
const closeCli = (id: string) => {
  const term = clis.get(id)?.term;
  if (!term) return;
  letGo(term.pid);
  term.kill();
};
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    for (const id of clis.keys()) closeCli(id);
    process.exit(0);
  });

// Compacting is tinify-claude itself, animation and all, as /tinify-claude
// shows it in the CLI; it leaves the copy's id in a file.
function compactIn(ws: WebSocket, id: string, size: Size) {
  const made = path.join(os.tmpdir(), `lemux-app-${id}.copy`);
  if (!fs.existsSync(TINIFY))
    return ws.send('tinify-claude is missing: run the lemux-app install line again\r\n');
  closeCli(id);
  const term = pty.spawn(TINIFY, ['--session', id, '--no-open', '--relaunch', made], {
    ...size,
    env: { ...process.env, PATH: `${process.env.PATH}:${BUNDLED}` }, // jq may be in there
  });
  term.onData((d) => ws.send(d));
  ws.on('close', () => term.kill());
  ws.on('message', (raw) => term.write(keys(raw).d ?? ''));
  term.onExit(() => {
    let copy = '';
    try {
      copy = fs.readFileSync(made, 'utf8').trim();
      fs.unlinkSync(made);
    } catch {
      /* no copy was made */
    }
    if (!isId(copy)) return ws.close();
    replace(id, copy);
    ws.close(1000, copy);
  });
}
// keys that write something, or a paste; not the mouse, focus, arrows or the terminal's own replies
const typing = (d: string) => !d.startsWith('\x1b') || d.startsWith('\x1b[200~');
// what the page sends: keys typed, or the size the terminal now has
function keys(raw: unknown): { d?: string; r?: [number, number] } {
  try {
    return JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : '') as { d?: string; r?: [number, number] };
  } catch {
    return {};
  }
}

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const q = url.searchParams;
  const id = q.get('id');
  if (!trusted(req) || url.pathname !== '/api/term' || !isId(id) || resting.has(id)) return socket.destroy();
  const attach = (ws: WebSocket) => {
    try {
      fs.chmodSync(HELPER, 0o755); // node-pty ships it without the execute bit
    } catch {
      /* built from source: no prebuilt helper */
    }
    const size = {
      name: 'xterm-256color',
      cols: Number(q.get('cols')) || 100,
      rows: Number(q.get('rows')) || 30,
      cwd: cwdFor(id, q.get('fork'), q.get('branch')),
      env: cliEnv(id),
    };
    if (q.get('run') === 'compact') return compactIn(ws, id, size);
    const again = clis.has(id);
    const cli = cliFor(id, size, q);
    cli.sockets.add(ws);
    ws.on('close', () => {
      cli.sockets.delete(ws);
      // nobody is looking, nothing was ever said in it and nothing was typed: not worth keeping
      // running. A draft is kept: the person went to look at another session and is coming back.
      if (!cli.sockets.size && !cli.typed && !fs.existsSync(fileOf(id))) closeCli(id);
    });
    ws.on('message', (raw) => {
      const m = keys(raw);
      if (m.d) {
        hold(cli.term.pid, m.d);
        cli.typed ||= typing(m.d);
        cli.draft = draftAfter(cli.draft, m.d);
        cli.term.write(m.d);
      }
      if (m.r) cli.term.resize(m.r[0], m.r[1]);
    });
    if (!again) return;
    // come back to a running one: what it has printed, then a nudge so it redraws at this size
    ws.send(cli.tail);
    cli.term.resize(size.cols, size.rows + 1);
    cli.term.resize(size.cols, size.rows);
  };
  void Promise.resolve(branches()).then(() => wss.handleUpgrade(req, socket, head, attach));
});

// One server per folder: if this folder's is already up, just show it.
function show(port: number) {
  const plain = `http://localhost:${port}/`;
  const url = `${plain}?k=${keyed()}`;
  // not opening a browser (a test, a remote machine): the link is said here instead, for whoever started it
  console.log(`lemux-app · ${DIR} → ${process.env.LEMUX_APP_NO_OPEN ? url : plain}`);
  if (process.env.LEMUX_APP_NO_OPEN) return;
  spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}
function listen(port: number) {
  const up = () => show((listeningOn = port));
  server.once('error', (e: NodeJS.ErrnoException) => {
    server.off('listening', up); // or it would also fire, with this port, when the next one is taken
    if (e.code !== 'EADDRINUSE') throw e;
    fetch(`http://127.0.0.1:${port}/api/sessions`)
      .then((r) => r.json() as Promise<{ dir?: string }>)
      .catch(() => ({ dir: undefined }))
      .then((there) => {
        if (there.dir !== DIR) return listen(port + 1);
        // it is up already: it opens its page itself, with a link only it can make
        return fetch(`http://127.0.0.1:${port}/api/show`, { method: 'POST', body: '{}' }).then(() =>
          process.exit(0)
        );
      })
      .catch(() => process.exit(1));
  });
  server.once('listening', up).listen(port, '127.0.0.1');
}
// ---------- the bigger pieces ----------
// Shared, Merge and the search bar are files of their own in parts/. Each
// is handed what it needs of the app, and answers the requests that are its.
const app = {
  DIR,
  HOME,
  LEMUX_DIR,
  STORE,
  TINIFY,
  BIN,
  CLAUDE: CLAUDE_BIN,
  TOLD, // what every CLI is started with: the guide and the lock
  load,
  save,
  shop,
  reshape,
  list,
  meta,
  fileOf,
  titleOf,
  aboveOf,
  branchOf,
  cwdFor,
  branches: () => branchesNow,
  git,
  clis,
  resting,
  closeCli,
  cliEnv,
  broadcast,
  json,
  isId,
  str,
  remove,
  rename,
  replace,
  artNow,
  ownFolder: (name: string) => readyOwn(DIR, name),
  aliasesOf,
  merged(from: string, into: string): void {
    for (const part of PARTS) part.merged?.(from, into, app);
  },
  // what a session was asking for is no longer asked
  unask: (id: string) => asks.filter((a) => a.by === id).forEach((a) => settle(a.id, false)),
};
export type App = typeof app;
type Req = http.IncomingMessage;
type Res = http.ServerResponse;
export type Part = {
  // a GET it answers (true: answered)
  get?: (p: string, q: URLSearchParams, req: Req, res: Res, app: App) => boolean | Promise<boolean>;
  // one of the person's gestures, under /api/workshop/: the page's word has been checked already
  post?: (p: string, b: Record<string, unknown>, req: Req, res: Res, app: App) => boolean | Promise<boolean>;
  // a word of the session's `workshop` command it answers (undefined: not its word)
  says?: (
    me: string,
    todo: string,
    said: string,
    app: App
  ) => string | undefined | Promise<string | undefined>;
  // told when a session is deleted or replaced by its tiny copy
  gone?: (id: string, app: App) => void;
  replaced?: (was: string, now: string, app: App) => void;
  merged?: (from: string, into: string, app: App) => void; // one session went into another
  stopped?: (id: string, app: App) => void; // its turn ended
  start?: (app: App) => void; // the app is starting
};
const PARTS: Part[] = [shared, widgets, sessionCanvas, merge, search];

clipPrograms();
writeGuide();
writeLock();
migrateProgress();
void tidyUp().catch((e: Error) => console.error(e.message));
for (const part of PARTS) part.start?.(app);
if (fs.existsSync(FILES)) readyDrops(DIR); // made before git was told to pass over it
listen(Number(process.env.PORT || 4400));
