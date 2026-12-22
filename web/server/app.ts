// lemux-app — the sessions view. Every Claude Code session of one folder in a
// list, one conversation on screen. It runs sessions with the workstation's
// runner (sessions.ts) and reads them with its transcript reader; what it adds
// is the list: names, archive, delete, branch, @references, and compacting
// with tinify-claude. Names live in the transcripts themselves, so the
// terminal's /resume list shows the same ones.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LEMUX_DIR } from './tree.js';
import {
  PROJECTS,
  munge,
  turns,
  textOf,
  toolSummary,
  clipInput,
  resumePointBefore,
  ending,
} from './transcript.js';
import { WebSocketServer, type WebSocket } from 'ws';
import * as pty from 'node-pty';
import * as S from './sessions.js';
import { PermissionReplySchema } from './schemas.js';
import { insideDir } from './paths.js';
import { artifactsOf } from './artifacts.js';

const DIR = fs.realpathSync(process.env.LEMUX_APP_DIR || process.cwd());
const HOME = path.join(PROJECTS, munge(DIR)); // where Claude Code keeps this folder's transcripts
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'app');
const FILES = path.join(DIR, '.lemux', 'files');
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
type Store = {
  archived: string[];
  replaced: Record<string, string>;
  parent: Record<string, string>;
  marks: Record<string, string>;
  cut: Record<string, string>; // gone back: the first message left behind, until the next one is sent
};
const STORE = path.join(LEMUX_DIR, 'app.json');
function load(): Store {
  let saved: Partial<Store> = {};
  try {
    saved = JSON.parse(fs.readFileSync(STORE, 'utf8')) as Partial<Store>;
  } catch {
    /* first run */
  }
  return { archived: [], replaced: {}, parent: {}, marks: {}, cut: {}, ...saved };
}
function save(change: (s: Store) => void) {
  const s = load();
  change(s);
  fs.mkdirSync(LEMUX_DIR, { recursive: true });
  fs.writeFileSync(`${STORE}.tmp`, JSON.stringify(s, null, 2) + '\n');
  fs.renameSync(`${STORE}.tmp`, STORE);
}

// ---------- the list ----------
const firstSaid = (f: string) => textOf(turns(f, true).find((t) => t.role === 'user')?.blocks ?? [])[0] ?? '';
type Meta = {
  id: string;
  title: string;
  mtime: number; // the file's
  size: number;
  at: number; // when something was last said, which is what the list goes by
  open: boolean; // the last thing said is not the end of a turn: cc was, or is, at work
  born: string; // the folder the session started in
  cwd: string; // the folder it last worked in
};
const metas = new Map<string, Meta>();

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
    .filter((id) => now(id) === id) // an original is out of sight for as long as its tiny copy exists
    .flatMap((id) => {
      const m = meta(id);
      if (!m) return [];
      const parent = st.parent[id] ? now(st.parent[id]) : '';
      const on = branchOf(id);
      // it started on one branch and moved to another: the first keeps a way to it
      const from = holding(m.born);
      const ours = S.stateOf(id);
      return [
        {
          id,
          title: m.title,
          mtime: m.at,
          state: ours && ours !== 'idle' ? ours : atWork(m) ? 'busy' : 'idle',
          archived: st.archived.includes(id),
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
    if (!named.has(id) && now(id) === id)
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
  for (const todo = [id]; todo.length;) {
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

// ---------- actions ----------
// @name: the session is told where the other one's transcript is, not handed a copy of it.
// A session dragged onto this one is pointed at its snapshot instead, if it has one.
function reference(id: string, into = ''): string {
  const m = meta(id);
  if (!m) return '';
  const name = m.title.replace(/"/g, "'");
  const snap = into && snapOf(into, id);
  if (fs.existsSync(snap))
    return `<lemux-context session="${name}" scope="ref">\n@${name} is another Claude Code session the person is pointing you at. A tiny copy of it, taken when they brought it in, is the file ${snap} (JSONL, one record per line; the prompts and written replies word for word, tool calls and results left out; what was said is in .message.content). Read it when you need what was said there.\n</lemux-context>`;
  return `<lemux-context session="${name}" scope="ref">\n@${name} is another Claude Code session the person is pointing you at. Its transcript is the file ${fileOf(id)} (JSONL, one record per line; what was said is in .message.content). Read it when you need what was said or done there.\n</lemux-context>`;
}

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
  broadcast({ type: 'state', sid: id, state: S.stateOf(id) ?? 'idle' });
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
    if (s.cut[id]) s.cut[copy] = s.cut[id];
    if (s.archived.includes(id)) s.archived.push(copy);
  });
  if (fs.existsSync(snapsOf(id))) fs.renameSync(snapsOf(id), snapsOf(copy));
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
S.onEvent((e) =>
  broadcast(
    e.type !== 'assistant'
      ? e
      : {
          ...e,
          blocks: e.blocks.map((b) => {
            if (b.type === 'text') return { kind: 'text', text: b.text };
            const input = b.input as Record<string, unknown> | undefined;
            return {
              kind: 'tool',
              id: b.id,
              name: b.name,
              summary: toolSummary(b.name, input),
              input: clipInput(input),
            };
          }),
        }
  )
);

// asked once, when the person first types "/"
let commands:
  | Promise<
      { name: string; about: string; hint: string; aliases: unknown[]; builtin: boolean; screen: boolean }[]
    >
  | undefined;
const slashCommands = () =>
  (commands ??= S.supportedCommands(DIR)
    .then((all) =>
      all
        .filter((c) => !c.name.startsWith('_'))
        .map((c) => ({
          name: c.name,
          about: c.description.replace(/\s+/g, ' ').slice(0, 110),
          hint: c.argumentHint,
          aliases: 'aliases' in c && Array.isArray(c.aliases) ? c.aliases : [],
          builtin: 'builtin' in c && c.builtin === true,
          screen: c.screen,
        }))
    )
    .catch(() => {
      commands = undefined;
      return [];
    }));

async function api(req: http.IncomingMessage, res: http.ServerResponse, p: string): Promise<void> {
  await branches();
  if (req.method === 'GET') {
    if (p === '/api/commands') return json(res, 200, await slashCommands());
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
    if (p.startsWith('/api/session/') && isId(id)) {
      S.acknowledge(id);
      // gone back to an earlier point: what came after it is kept out of sight
      const all = turns(fileOf(id), true);
      const cut = all.findIndex((t) => t.uuid === load().cut[id]);
      return json(res, 200, {
        turns: cut < 0 ? all : all.slice(0, cut),
        behind: cut < 0 ? 0 : all.length - cut,
        state: S.stateOf(id) ?? 'idle',
        asking: S.pendingPermissions(id),
      });
    }
    return json(res, 404, { error: 'not found' });
  }
  const b = await readBody(req);
  const id = isId(b.id) ? b.id : '';
  if (p === '/api/send') {
    const text = str(b.text).trim();
    if (!id || !text) return json(res, 400, { error: 'nothing to send' });
    closeCli(id); // sent from the web view: the session leaves its terminal
    if (S.isLive(id)) return json(res, 409, { error: 'this session is still working' });
    // A rewritten message, or a session that was taken back to an earlier
    // point: carry on from just before that message; the rest stays behind in the file.
    const cut = load().cut[id];
    const from = isId(b.at) ? b.at : cut;
    const at = from ? resumePointBefore(fileOf(id), new Set([from])) : undefined;
    // taken back past its first message (stopped before cc answered): the session starts over
    if (at === null && from === cut) remove(id);
    else if (at === null) return json(res, 400, { error: 'that message is where the session starts' });
    if (cut) save((s) => delete s.cut[id]);
    const fresh = !fs.existsSync(fileOf(id));
    const fork = fresh && isId(b.fork) && fs.existsSync(fileOf(b.fork)) ? b.fork : '';
    const refs = (Array.isArray(b.refs) ? b.refs : [])
      .filter(isId)
      .map((r) => reference(r, id))
      .filter(Boolean);
    const excerpt = str(b.excerpt).slice(0, 1000);
    if (fork)
      save((s) => {
        s.parent[id] = fork;
        if (excerpt) s.marks[id] = excerpt;
      });
    void S.run({
      sid: id,
      dir: cwdFor(id, b.fork, b.branch),
      prompt: [...refs, text].join('\n\n'),
      display: text,
      plain: true,
      ...(at ? { resumeAt: at } : {}),
      ...(fork ? { fork: { parent: fork } } : fresh ? { fresh: true } : {}),
    })
      // a side quest starts as a copy, name included: name it for what it was asked
      .then(() => fork && rename(id, (str(b.name) || text).replace(/\s+/g, ' ').slice(0, 60)))
      .catch((e: unknown) => broadcast({ type: 'error', sid: id, message: String(e) }));
    return json(res, 200, { ok: true });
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
    fs.mkdirSync(FILES, { recursive: true });
    const file = path.join(FILES, `${Date.now()}-${name}`);
    fs.writeFileSync(file, Buffer.from(str(b.data), 'base64'));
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
    await git(DIR, 'worktree', 'add', '-b', name, dir);
    // its folder is not one of the default branch's own changes
    if (!(await git(DIR, 'check-ignore', dir).catch(() => ''))) {
      const info = path.resolve(DIR, await git(DIR, 'rev-parse', '--git-common-dir'), 'info');
      fs.mkdirSync(info, { recursive: true });
      fs.appendFileSync(path.join(info, 'exclude'), '\n.claude/worktrees/\n');
    }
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
    if (ids.some((x) => S.isLive(x))) return json(res, 409, { error: 'a session on it is still working' });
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
  if (p === '/api/interrupt') return json(res, 200, { ok: await S.interrupt(id) });
  if (p === '/api/rewind') {
    // at: the first message to leave behind; none brings everything back
    save((s) => (isId(b.at) ? (s.cut[id] = b.at) : delete s.cut[id]));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/permission') {
    const reply = PermissionReplySchema.parse(b.reply);
    return json(res, 200, { ok: S.answerPermission(id, str(b.reqId), reply) });
  }
  if (p === '/api/rename') {
    const name = str(b.name).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) return json(res, 400, { error: 'a name needs letters' });
    rename(id, name);
    return json(res, 200, { ok: true });
  }
  if (S.isLive(id)) return json(res, 409, { error: 'this session is still working' });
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
    if (all.some((x) => S.isLive(x)))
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
        delete s.cut[x];
      }
    });
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'not found' });
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const VENDOR: Record<string, string | undefined> = {
  '/vendor/marked.js': 'marked/lib/marked.esm.js',
  '/vendor/xterm.mjs': '@xterm/xterm/lib/xterm.mjs',
  '/vendor/xterm.css': '@xterm/xterm/css/xterm.css',
  '/vendor/addon-fit.mjs': '@xterm/addon-fit/lib/addon-fit.mjs',
};
function serveStatic(res: http.ServerResponse, pathname: string) {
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
    });
    res.end(data);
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
  if (!pathname.startsWith('/api/')) return serveStatic(res, pathname);
  api(req, res, pathname).catch((e: unknown) =>
    json(res, 500, { error: e instanceof Error ? e.message : String(e) })
  );
});

// ---------- the terminal ----------
// The working area is claude itself: the real CLI in a pty, started the way
// `cc` starts it, one per session. It keeps running when the page looks at
// another session or goes away, and the page comes back to it as it left it.
// typed: someone wrote in it, so it is theirs to come back to even with nothing said yet
type Cli = { term: pty.IPty; tail: string; sockets: Set<WebSocket>; cwd: string; typed: boolean };
const clis = new Map<string, Cli>();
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
function cliEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env, PATH: CLIP + path.delimiter + (process.env.PATH ?? '') };
  for (const k of ['TMUX', 'TMUX_PANE', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'])
    Reflect.deleteProperty(env, k);
  return env;
}

function cliFor(id: string, size: Size, q: URLSearchParams): Cli {
  const ask = q.get('cmd') || '';
  const had = clis.get(id);
  if (had) {
    if (ask) had.term.write(ask + '\r');
    return had;
  }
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
    let tries = 60; // the name can only be written once claude has made the file
    const naming = setInterval(() => {
      if (fs.existsSync(fileOf(id)) && name) rename(id, name);
      if (fs.existsSync(fileOf(id)) || !--tries) clearInterval(naming);
    }, 1500);
  }
  const term = pty.spawn(
    S.CLAUDE_BIN,
    ['--dangerously-skip-permissions', ...how, ...(ask ? [ask] : [])],
    size
  );
  const cli: Cli = { term, tail: '', sockets: new Set(), cwd: size.cwd, typed: false };
  term.onData((d) => {
    cli.tail = (cli.tail + d).slice(-300_000);
    for (const ws of cli.sockets) ws.send(d);
  });
  term.onExit(() => {
    clis.delete(id);
    letGo(term.pid);
    for (const ws of cli.sockets) ws.close();
  });
  clis.set(id, cli);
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
  if (!trusted(req) || url.pathname !== '/api/term' || !isId(id) || S.isLive(id)) return socket.destroy();
  const attach = (ws: WebSocket) => {
    try {
      fs.chmodSync(HELPER, 0o755); // node-pty ships it without the execute bit
    } catch {
      /* built from source: no prebuilt helper */
    }
    save((s) => delete s.cut[id]); // the CLI carries on from the real end of the session
    const size = {
      name: 'xterm-256color',
      cols: Number(q.get('cols')) || 100,
      rows: Number(q.get('rows')) || 30,
      cwd: cwdFor(id, q.get('fork'), q.get('branch')),
      env: cliEnv(),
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
  // lemux-app --web: the page opens on the web view instead of the terminal
  const url = `http://localhost:${port}${process.env.LEMUX_APP_VIEW === 'web' ? '/?view=web' : ''}`;
  console.log(`lemux-app · ${DIR} → ${url}`);
  if (process.env.LEMUX_APP_NO_OPEN) return;
  spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}
function listen(port: number) {
  const up = () => show(port);
  server.once('error', (e: NodeJS.ErrnoException) => {
    server.off('listening', up); // or it would also fire, with this port, when the next one is taken
    if (e.code !== 'EADDRINUSE') throw e;
    fetch(`http://127.0.0.1:${port}/api/sessions`)
      .then((r) => r.json() as Promise<{ dir?: string }>)
      .catch(() => ({ dir: undefined }))
      .then((there) => {
        if (there.dir !== DIR) return listen(port + 1);
        show(port);
        process.exit(0);
      })
      .catch(() => process.exit(1));
  });
  server.once('listening', up).listen(port, '127.0.0.1');
}
clipPrograms();
listen(Number(process.env.PORT || 4400));
