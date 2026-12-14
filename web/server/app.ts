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
import { PROJECTS, munge, turns, textOf, toolSummary, clipInput, resumePointBefore } from './transcript.js';
import { WebSocketServer, type WebSocket } from 'ws';
import * as pty from 'node-pty';
import * as S from './sessions.js';
import { PermissionReplySchema } from './schemas.js';
import { insideDir } from './paths.js';

const DIR = fs.realpathSync(process.env.LEMUX_APP_DIR || process.cwd());
const HOME = path.join(PROJECTS, munge(DIR)); // where Claude Code keeps this folder's transcripts
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'app');
const FILES = path.join(DIR, '.lemux', 'files');
const TINIFY =
  process.env.TINIFY_CLAUDE || path.join(os.homedir(), '.claude', 'skills', 'tinify-claude', 'tinify-claude');

// A session that moves into one of this folder's git worktrees takes its
// transcript along, into the worktree's own folder: those count as ours too.
const WORKTREES = `${munge(DIR)}--claude-worktrees-`;
let homesAt = 0;
let homesNow = [HOME];
function homes(): string[] {
  if (Date.now() - homesAt < 2000) return homesNow;
  homesAt = Date.now();
  try {
    const trees = fs.readdirSync(PROJECTS).filter((n) => n.startsWith(WORKTREES));
    homesNow = [HOME, ...trees.map((n) => path.join(PROJECTS, n))];
  } catch {
    homesNow = [HOME];
  }
  return homesNow;
}
const fileOf = (id: string) =>
  homes()
    .map((h) => path.join(h, `${id}.jsonl`))
    .find((f) => fs.existsSync(f)) ?? path.join(HOME, `${id}.jsonl`);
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
  cwd: string; // where the session was last working
};
const metas = new Map<string, Meta>();

// Where things stand at the end of a transcript: when the conversation last
// moved, and whether it stopped mid-turn. Bookkeeping records do not count.
function ending(text: string): { at: number; open: boolean } {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0 && i > lines.length - 400; i--) {
    const l = lines[i];
    if (!/^\{"(parentUuid|type)"/.test(l) || !/"type":"(user|assistant|system)"/.test(l)) continue;
    try {
      const r = JSON.parse(l) as {
        type?: string;
        subtype?: string;
        isSidechain?: boolean;
        timestamp?: string;
        message?: { stop_reason?: string | null; content?: unknown };
      };
      if (r.isSidechain || (r.type === 'system' && r.subtype !== 'local_command')) continue;
      const said = JSON.stringify(r.message?.content ?? '').slice(0, 200);
      const open =
        r.type === 'assistant'
          ? r.message?.stop_reason !== 'end_turn'
          : r.type === 'user' && !/Request interrupted by user|<command-name>|<local-command-/.test(said);
      return { at: Date.parse(r.timestamp || '') || 0, open };
    } catch {
      /* half-written line */
    }
  }
  return { at: 0, open: false };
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
  let cwd = '';
  try {
    cwd = JSON.parse(`"${[...text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)].pop()?.[1] ?? ''}"`) as string;
  } catch {
    /* an odd path: the folder itself will do */
  }
  const m = { id, title, mtime: st.mtimeMs, size: st.size, at: end.at || st.mtimeMs, open: end.open, cwd };
  metas.set(id, m);
  return m;
}
// the folder a session's CLI must be started in to find it again
const cwdOf = (id: string) => {
  const cwd = meta(id)?.cwd;
  return cwd && fs.existsSync(cwd) ? cwd : DIR;
};
// cc is at work: its turn is unfinished and it last said or did something in the last few
// minutes (an old unfinished turn in a file that was merely reopened is not work)
const atWork = (m: Meta) => m.open && Date.now() - m.at < 10 * 60_000;

function list() {
  const st = load();
  const ids = new Set(
    homes().flatMap((h) => {
      try {
        return fs
          .readdirSync(h)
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
      const where = path.basename(path.dirname(fileOf(id)));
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
          ...(where.startsWith(WORKTREES) ? { where: where.slice(WORKTREES.length) } : {}),
          ...(parent && parent !== id ? { parent, excerpt: st.marks[id] } : {}),
        },
      ];
    });
  // a CLI opened on a new session has no transcript until something is said
  for (const id of clis.keys())
    if (!ids.has(id))
      rows.push({
        id,
        title: 'new session',
        mtime: Date.now(),
        state: 'idle',
        archived: false,
        live: true,
        file: '',
      });
  return rows.sort((a, b) => b.mtime - a.mtime);
}

// ---------- actions ----------
// @name: the session is told where the other one's transcript is, not handed a copy of it.
function reference(id: string): string {
  const m = meta(id);
  if (!m) return '';
  const name = m.title.replace(/"/g, "'");
  return `<lemux-context session="${name}" scope="ref">\n@${name} is another Claude Code session the person is pointing you at. Its transcript is the file ${fileOf(id)} (JSONL, one record per line; what was said is in .message.content). Read it when you need what was said or done there.\n</lemux-context>`;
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
  if (req.method === 'GET') {
    if (p === '/api/commands') return json(res, 200, await slashCommands());
    if (p === '/api/sessions') return json(res, 200, { dir: DIR, sessions: list() });
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    const id = p.split('/')[3];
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
    const refs = (Array.isArray(b.refs) ? b.refs : []).filter(isId).map(reference).filter(Boolean);
    const excerpt = str(b.excerpt).slice(0, 1000);
    if (fork)
      save((s) => {
        s.parent[id] = fork;
        if (excerpt) s.marks[id] = excerpt;
      });
    void S.run({
      sid: id,
      dir: cwdOf(id),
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
type Cli = { term: pty.IPty; tail: string; sockets: Set<WebSocket> };
const clis = new Map<string, Cli>();
const wss = new WebSocketServer({ noServer: true });
const HELPER = path.join(
  HERE,
  '../node_modules/node-pty/prebuilds',
  `${process.platform}-${process.arch}`,
  'spawn-helper'
);
type Size = { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv };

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
  const cli: Cli = { term, tail: '', sockets: new Set() };
  term.onData((d) => {
    cli.tail = (cli.tail + d).slice(-300_000);
    for (const ws of cli.sockets) ws.send(d);
  });
  term.onExit(() => {
    clis.delete(id);
    for (const ws of cli.sockets) ws.close();
  });
  clis.set(id, cli);
  return cli;
}
const closeCli = (id: string) => clis.get(id)?.term.kill();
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
    return ws.send('tinify-claude is not installed (github.com/Photon48/tinify-claude)\r\n');
  closeCli(id);
  const term = pty.spawn(TINIFY, ['--session', id, '--no-open', '--relaunch', made], size);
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
  wss.handleUpgrade(req, socket, head, (ws) => {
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
      cwd: cwdOf(id),
      env: process.env,
    };
    if (q.get('run') === 'compact') return compactIn(ws, id, size);
    const again = clis.has(id);
    const cli = cliFor(id, size, q);
    cli.sockets.add(ws);
    ws.on('close', () => {
      cli.sockets.delete(ws);
      // nobody is looking and nothing was ever said in it: not worth keeping running
      if (!cli.sockets.size && !fs.existsSync(fileOf(id))) closeCli(id);
    });
    ws.on('message', (raw) => {
      const m = keys(raw);
      if (m.d) cli.term.write(m.d);
      if (m.r) cli.term.resize(m.r[0], m.r[1]);
    });
    if (!again) return;
    // come back to a running one: what it has printed, then a nudge so it redraws at this size
    ws.send(cli.tail);
    cli.term.resize(size.cols, size.rows + 1);
    cli.term.resize(size.cols, size.rows);
  });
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
  server.once('error', (e: NodeJS.ErrnoException) => {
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
  server.listen(port, '127.0.0.1', () => show(port));
}
listen(Number(process.env.PORT || 4400));
