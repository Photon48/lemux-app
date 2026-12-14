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
import { WebSocketServer } from 'ws';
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

const fileOf = (id: string) => path.join(HOME, `${id}.jsonl`);
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// ---------- what the app itself remembers ----------
// archived: hidden from the list. replaced: a session a tiny copy took the
// place of (original → copy); the original stays on disk and is never shown.
// parent: the session a branch was forked from.
// marks: the words a branch was started from, by branch.
type Store = {
  archived: string[];
  replaced: Record<string, string>;
  parent: Record<string, string>;
  marks: Record<string, string>;
};
const STORE = path.join(LEMUX_DIR, 'app.json');
function load(): Store {
  let saved: Partial<Store> = {};
  try {
    saved = JSON.parse(fs.readFileSync(STORE, 'utf8')) as Partial<Store>;
  } catch {
    /* first run */
  }
  return { archived: [], replaced: {}, parent: {}, marks: {}, ...saved };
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
type Meta = { id: string; title: string; mtime: number; size: number };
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
  let custom = '';
  let ai = '';
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/^.*"type":"(?:custom|ai)-title".*$/gm)) {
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
  const m = { id, title, mtime: st.mtimeMs, size: st.size };
  metas.set(id, m);
  return m;
}

function list() {
  const st = load();
  let names: string[] = [];
  try {
    names = fs.readdirSync(HOME);
  } catch {
    /* no session was ever run here */
  }
  const ids = names.filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -6));
  const now = (id: string) => {
    while (st.replaced[id]) id = st.replaced[id];
    return id;
  };
  return ids
    .filter((id) => !st.replaced[id])
    .flatMap((id) => {
      const m = meta(id);
      if (!m) return [];
      const parent = st.parent[id] ? now(st.parent[id]) : '';
      return [
        {
          id,
          title: m.title,
          mtime: m.mtime,
          state: S.stateOf(id) ?? 'idle',
          archived: st.archived.includes(id),
          ...(parent && parent !== id ? { parent, excerpt: st.marks[id] } : {}),
        },
      ];
    })
    .sort((a, b) => b.mtime - a.mtime);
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
  for (const p of [fileOf(id), path.join(HOME, id)]) {
    if (!fs.existsSync(p)) continue;
    if (fs.existsSync(trash)) fs.renameSync(p, path.join(trash, `${Date.now()}-${path.basename(p)}`));
    else fs.rmSync(p, { recursive: true });
  }
  metas.delete(id);
}

const reports = new Map<string, string>(); // tiny copy → its savings page

// tinify-claude makes the copy; the copy takes the original's place in the list.
function compact(id: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(TINIFY))
      return reject(new Error('tinify-claude is not installed (github.com/Photon48/tinify-claude)'));
    execFile(
      TINIFY,
      ['--session', id, '--no-open', '--no-animation'],
      { cwd: DIR },
      (err, stdout, stderr) => {
        const copy = /\/resume ([0-9a-f-]{36})/.exec(stdout)?.[1];
        if (err || !copy) return reject(new Error(stderr.trim() || stdout.trim() || 'tinify-claude failed'));
        const report = /^\s*report\s+(.+)$/m.exec(stdout)?.[1];
        if (report) reports.set(copy, report);
        save((s) => {
          s.replaced[id] = copy;
          if (s.parent[id]) s.parent[copy] = s.parent[id];
          if (s.marks[id]) s.marks[copy] = s.marks[id];
          if (s.archived.includes(id)) s.archived.push(copy);
        });
        resolve(copy);
      }
    );
  });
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
  Promise<{ name: string; about: string; hint: string; aliases: unknown[]; builtin: boolean }[]> | undefined;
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
      return json(res, 200, {
        turns: turns(fileOf(id), true),
        state: S.stateOf(id) ?? 'idle',
        asking: S.pendingPermissions(id),
      });
    }
    if (p.startsWith('/api/report/') && reports.has(id)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return void res.end(fs.readFileSync(reports.get(id)!));
    }
    return json(res, 404, { error: 'not found' });
  }
  const b = await readBody(req);
  const id = isId(b.id) ? b.id : '';
  if (p === '/api/send') {
    const text = str(b.text).trim();
    if (!id || !text) return json(res, 400, { error: 'nothing to send' });
    if (S.isLive(id)) return json(res, 409, { error: 'this session is still working' });
    const fresh = !fs.existsSync(fileOf(id));
    const fork = fresh && isId(b.fork) && fs.existsSync(fileOf(b.fork)) ? b.fork : '';
    // a rewritten message: carry on from just before the old one, which stays behind in the file
    const at = !fresh && isId(b.at) ? resumePointBefore(fileOf(id), new Set([b.at])) : undefined;
    if (at === null) return json(res, 400, { error: 'that message is where the session starts' });
    const refs = (Array.isArray(b.refs) ? b.refs : []).filter(isId).map(reference).filter(Boolean);
    const excerpt = str(b.excerpt).slice(0, 1000);
    if (fork)
      save((s) => {
        s.parent[id] = fork;
        if (excerpt) s.marks[id] = excerpt;
      });
    void S.run({
      sid: id,
      dir: DIR,
      prompt: [...refs, text].join('\n\n'),
      display: text,
      plain: true,
      ...(at ? { resumeAt: at } : {}),
      ...(fork ? { fork: { parent: fork } } : fresh ? { fresh: true } : {}),
    })
      // a branch starts as a copy, name included: name it for what it was asked
      .then(() => fork && rename(id, (str(b.name) || text).replace(/\s+/g, ' ').slice(0, 60)))
      .catch((e: unknown) => broadcast({ type: 'error', sid: id, message: String(e) }));
    return json(res, 200, { ok: true });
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
  if (!id || !fs.existsSync(fileOf(id))) return json(res, 404, { error: 'unknown session' });
  if (p === '/api/interrupt') return json(res, 200, { ok: await S.interrupt(id) });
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
  if (p === '/api/compact') return json(res, 200, { id: await compact(id) });
  if (p === '/api/delete') {
    // a tiny copy goes together with the originals it stands for
    const st = load();
    const all = [id];
    for (let more = true; more;) {
      more = false;
      for (const [old, copy] of Object.entries(st.replaced))
        if (all.includes(copy) && !all.includes(old)) more = !!all.push(old);
    }
    all.forEach(remove);
    save((s) => {
      s.archived = s.archived.filter((x) => !all.includes(x));
      for (const x of all) {
        delete s.replaced[x];
        delete s.parent[x];
        delete s.marks[x];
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
// Some commands (/plugin, /mcp, the pickers) exist only as terminal screens.
// For those the page gets the real thing: claude itself in a pty, on the same
// session, started the way `cc` starts it. Closing the sheet ends it.
const wss = new WebSocketServer({ noServer: true });
const HELPER = path.join(
  HERE,
  '../node_modules/node-pty/prebuilds',
  `${process.platform}-${process.arch}`,
  'spawn-helper'
);
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const id = url.searchParams.get('id');
  const ask = url.searchParams.get('cmd');
  if (!trusted(req) || url.pathname !== '/api/term' || !isId(id) || S.isLive(id)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    try {
      fs.chmodSync(HELPER, 0o755); // node-pty ships it without the execute bit
    } catch {
      /* built from source: no prebuilt helper */
    }
    const term = pty.spawn(
      S.CLAUDE_BIN,
      [
        '--dangerously-skip-permissions',
        fs.existsSync(fileOf(id)) ? '--resume' : '--session-id',
        id,
        ...(ask ? [ask] : []),
      ],
      {
        name: 'xterm-256color',
        cols: Number(url.searchParams.get('cols')) || 100,
        rows: Number(url.searchParams.get('rows')) || 30,
        cwd: DIR,
        env: process.env,
      }
    );
    term.onData((d) => ws.send(d));
    term.onExit(() => ws.close());
    ws.on('close', () => term.kill());
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : '') as {
          d?: string;
          r?: [number, number];
        };
        if (m.d) term.write(m.d);
        if (m.r) term.resize(m.r[0], m.r[1]);
      } catch {
        /* not ours */
      }
    });
  });
});

// One server per folder: if this folder's is already up, just show it.
function show(port: number) {
  const url = `http://localhost:${port}`;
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
