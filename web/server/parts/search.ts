// The search bar: one agent that points and never acts. It is one long
// conversation per folder, run a turn at a time and only when the person asks.
// It has tools to read with and none to write with. Its conversation is kept
// small by the rules in search-context.ts: compacted after every turn, its
// oldest turns dropped when it grows.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import type { App, Part } from '../app.js';
import * as W from '../workshop.js';
import { PROJECTS, munge } from '../transcript.js';
import { sharedIn } from './shared.js';
import * as C from './search-context.js';

// the latest Sonnet: it only has to find and point, and the person is waiting at the bar
const MODEL = process.env.LEMUX_SEARCH_MODEL || 'sonnet';
const PATIENCE = 5 * 60_000;
const LONG = 1500; // a question longer than this is a paste: it goes to a file
const PASTES = 20; // files of pasted text kept
const READING = ['Read', 'Grep', 'Glob'];

// ---------- the answer ----------
export type Answer = {
  sessions: string[];
  specs: string[];
  artifacts: string[];
  files: string[];
  line: string;
};
// what there is to point at: what the page calls each thing → its name
export type There = Record<'sessions' | 'specs' | 'artifacts' | 'files', Map<string, string>>;
const KINDS = ['sessions', 'specs', 'artifacts', 'files'] as const;

// the last whole JSON object in a text that says one of the things an answer says
function objectIn(text: string): Record<string, unknown> | undefined {
  for (let end = text.lastIndexOf('}'); end >= 0; end = text.lastIndexOf('}', end - 1)) {
    for (let at = text.lastIndexOf('{', end); at >= 0; at = at ? text.lastIndexOf('{', at - 1) : -1) {
      try {
        const j = JSON.parse(text.slice(at, end + 1)) as Record<string, unknown>;
        if ('line' in j || KINDS.some((k) => k in j)) return j;
      } catch {
        /* it starts further back */
      }
    }
  }
  return undefined;
}
// The agent's reply as something the page can light. Only things that are
// there are kept, whatever it wrote; one it called by name, or by the start of
// its id, is still found. Pointing at nothing is an answer too.
export function answerIn(reply: string, there: There, now: (id: string) => string = (id) => id): Answer {
  const j = objectIn(reply.slice(-20_000)) ?? {};
  const find = (kind: (typeof KINDS)[number], said: unknown): string[] => {
    if (typeof said !== 'string' || !said.trim()) return [];
    const all = there[kind];
    const want = kind === 'sessions' ? now(said.trim()) : said.trim();
    if (all.has(want)) return [want];
    const low = want.toLowerCase();
    const hits = [...all].filter(
      ([key, name]) => name.toLowerCase() === low || (want.length >= 8 && key.startsWith(want))
    );
    return hits.length === 1 ? [hits[0][0]] : [];
  };
  const list = (kind: (typeof KINDS)[number]) => {
    const said = j[kind];
    return [...new Set((Array.isArray(said) ? said : [said]).flatMap((x) => find(kind, x)))];
  };
  const out = {
    sessions: list('sessions'),
    specs: list('specs'),
    artifacts: list('artifacts'),
    files: list('files'),
  };
  // no JSON at all: what it wrote is the line
  let line = typeof j.line === 'string' ? j.line : Object.keys(j).length ? '' : reply;
  for (const [id, name] of there.sessions) line = line.replaceAll(id, name); // ids are never shown
  line = line
    .replace(/[`*]|^#+ /gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (line.length > 240) line = `${line.slice(0, 239)}…`;
  const any = KINDS.some((k) => out[k].length);
  return { ...out, line: line || (any ? '' : 'Nothing found.') };
}

// ---------- the facts ----------
// This folder as it is now, one thing on a line, so that it can be read in
// parts and searched. Written before every turn; the agent opens it with a tool.
function facts(app: App) {
  const w = app.shop();
  const rows = app.list();
  const into = new Map(Object.entries(w.merged).flatMap(([b, all]) => all.map((a) => [a, b])));
  const { replaced } = app.load();
  // the session an id stands for today: its tiny copy, or the one it was merged into
  const now = (id: string) => {
    for (let n = 0; n < 50; n++) {
      const next = into.get(id) ?? (rows.some((r) => r.id === id) ? undefined : replaced[id]);
      if (!next) break;
      id = next;
    }
    return id;
  };
  const sessions = rows.filter((r) => !into.has(r.id));
  const specs = W.specsIn(app.DIR);
  const arts = app.artNow();
  const files = sharedIn(app.DIR);
  const there: There = {
    sessions: new Map(sessions.map((s) => [s.id, s.title])),
    specs: new Map(specs.map((s) => [s.name, s.name])),
    artifacts: new Map(arts.map((a) => [a.key, a.title])),
    files: new Map(files.map((f) => [f.name, f.name])),
  };
  const when = (t: number) => new Date(t).toISOString().slice(0, 16);
  const lines = [
    { project: app.DIR, now: when(Date.now()) },
    ...sessions.map((s) => ({
      session: s.id,
      name: s.title,
      state: s.state === 'busy' ? 'working' : s.state,
      ...(s.archived ? { archived: true } : {}),
      ...(s.branch ? { branch: s.branch } : {}),
      last: when(s.mtime),
      ...('parent' in s && s.parent ? { parent: now(s.parent) } : {}),
      transcript: s.file || 'nothing said yet',
      ...(w.merged[s.id]?.length
        ? { merged: w.merged[s.id].map((id) => ({ name: app.titleOf(id), transcript: app.fileOf(id) })) }
        : {}),
    })),
    ...specs.map((s) => ({
      spec: s.name,
      status: s.group.name,
      ...(s.group.held
        ? { holder: W.holderOf(w, s.name) || 'nobody', readers: w.specs[s.name]?.readers ?? [] }
        : {}),
      ...(w.specs[s.name]?.progress === undefined || s.group.key === 'wip'
        ? {}
        : { percent: w.specs[s.name].progress }),
      file: s.file,
    })),
    ...arts.map((a) => ({
      artifact: a.key,
      title: a.title,
      kind: a.kind,
      ...(a.url ? { url: a.url } : {}),
      ...(a.shared ? { shared: true } : { owners: a.owners }),
    })),
    ...files.map((f) => ({ file: f.name, path: f.file })),
  ];
  return { text: lines.map((l) => JSON.stringify(l)).join('\n') + '\n', there, now };
}

// ---------- the conversation ----------
type Saved = {
  id: string; // the one live transcript; none before the first question
  size: number; // how long it was when the last turn was over: more than that is a turn cut short
  at: number;
  memory: C.Memory;
};
const EMPTY: Saved = { id: '', size: 0, at: 0, memory: C.nothing() };
// It runs in a folder of its own, so that its transcript is not among the project's sessions.
const homeOf = (app: App) => path.join(app.LEMUX_DIR, 'search', munge(app.DIR));
const stateFile = (app: App) => path.join(homeOf(app), 'state.json');
function recall(app: App): Saved {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(stateFile(app), 'utf8')) as Partial<Saved>) };
  } catch {
    return EMPTY;
  }
}
function keep(app: App, s: Saved) {
  fs.writeFileSync(`${stateFile(app)}.tmp`, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(`${stateFile(app)}.tmp`, stateFile(app));
}
// Claude Code names the folder it keeps a transcript in; it is found by its id, as tinify does
function transcript(id: string): string {
  if (!id) return '';
  try {
    return (
      fs
        .readdirSync(PROJECTS)
        .map((d) => path.join(PROJECTS, d, `${id}.jsonl`))
        .find((f) => fs.existsSync(f)) ?? ''
    );
  } catch {
    return '';
  }
}
const sizeOf = (file: string) => (file ? fs.statSync(file).size : 0);
function forget(file: string) {
  if (!file) return;
  fs.rmSync(file, { force: true });
  fs.rmSync(file.slice(0, -6), { recursive: true, force: true }); // long tool answers are kept beside it
}
// what is not to stop the search bar, but should be findable afterwards
function note(app: App, what: Record<string, unknown>) {
  const line = JSON.stringify({ at: new Date().toISOString(), folder: app.DIR, ...what });
  fs.appendFileSync(path.join(app.LEMUX_DIR, 'search.log'), line + '\n', { mode: 0o600 });
}

type Reply = { id: string; text: string };
function ask(app: App, prompt: string, id: string, fresh: boolean, gone: AbortSignal): Promise<Reply> {
  return new Promise((done, fail) => {
    const args = [
      // the prompt first: --tools and --allowedTools take everything that follows them
      ...['-p', prompt, '--model', MODEL, '--output-format', 'json'],
      ...['--system-prompt-file', path.join(app.BIN, '..', 'search-guide.md')],
      ...['--safe-mode', '--strict-mcp-config', '--disable-slash-commands'],
      ...(fresh ? ['--session-id', id] : ['--resume', id]),
      ...['--tools', ...READING, '--allowedTools', ...READING],
    ];
    const child = spawn(app.CLAUDE, args, {
      cwd: homeOf(app),
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: gone,
      timeout: PATIENCE,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    let failed: Error | undefined;
    child.on('error', (e) => {
      failed = e;
      if (child.pid === undefined) fail(e); // it never ran, so it will not close either
    });
    // only once it is gone, so that nothing more is written to its transcript
    child.on('close', (_code, signal) => {
      if (failed) return fail(failed);
      if (signal) return fail(new Error('cc took too long to find that'));
      try {
        const all: unknown = JSON.parse(out);
        const r = (
          Array.isArray(all) ? all.filter((x: { type?: string }) => x.type === 'result').at(-1) : all
        ) as {
          is_error?: boolean;
          result?: string;
          session_id?: string;
        };
        if (!r.is_error && r.session_id) return done({ id: r.session_id, text: r.result ?? '' });
        fail(new Error(r.result || err.trim() || 'cc could not answer that'));
      } catch {
        fail(new Error(err.trim().split('\n').pop() || 'cc could not answer that'));
      }
    });
  });
}

// Compacted by tinify-claude: the id of the copy it says it made. Its report is
// written to a folder that is thrown away with it.
async function tinify(app: App, id: string): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-app-search-'));
  const jq = path.join(app.BIN, '..', '..', 'vendor'); // it may be there
  try {
    const said = await new Promise<string>((done, fail) =>
      execFile(
        app.TINIFY,
        ['--session', id, '--no-open', '--no-animation'],
        { timeout: 60_000, env: { ...process.env, TMPDIR: tmp, PATH: `${process.env.PATH}:${jq}` } },
        (e, out, err) => (e ? fail(new Error(err.trim().split('\n').pop() || e.message)) : done(out))
      )
    );
    const copy = /--resume ([0-9a-f-]{36})/.exec(said)?.[1] ?? '';
    if (!transcript(copy)) throw new Error('tinify-claude made no copy');
    return copy;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
// the same conversation with only its last turns, as a new transcript
function cutTo(file: string, turns: number): string {
  const id = crypto.randomUUID();
  const all = C.lastTurns(C.records(fs.readFileSync(file, 'utf8')), turns, id);
  const text = all.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(path.join(path.dirname(file), `${id}.jsonl`), text, { mode: 0o600 });
  return id;
}
// The conversation moved to another transcript: that is remembered before the old one goes.
function move(app: App, s: Saved, id: string, memory = s.memory): Saved {
  const old = transcript(s.id);
  const next = { ...s, id, size: sizeOf(transcript(id)), memory };
  keep(app, next);
  if (id !== s.id) forget(old);
  return next;
}

// After a turn: measure it, compact it, drop old turns if it is over the line.
async function tidy(app: App, s: Saved, asked: string, reply: Reply, line: string): Promise<string> {
  const file = transcript(reply.id);
  const from = reply.id === s.id ? s.size : 0;
  const added = C.records(fs.readFileSync(file).subarray(from).toString('utf8'));
  let next: Saved = { ...s, id: reply.id, size: sizeOf(file), at: Date.now() };
  const m = C.startOf(added);
  const after = m && C.afterTurn(s.memory, m.start, asked, reply.text, line);
  if (after) next.memory = after.memory;
  keep(app, next);
  try {
    next = move(app, next, await tinify(app, next.id));
  } catch (e) {
    note(app, { turn: next.memory.n, failed: `compacting: ${(e as Error).message}` });
  }
  if (!m || !after) {
    note(app, { turn: next.memory.n, failed: 'this turn could not be measured' });
    return '';
  }
  if (after.drop) move(app, next, cutTo(transcript(next.id), next.memory.turns.length));
  note(app, {
    turn: after.memory.n,
    start: m.start,
    cached: m.cached,
    growth: after.memory.turns.at(-1)?.growth,
    idle: s.at ? Math.round((Date.now() - s.at) / 1000) : 0, // seconds, for measuring how long the cache lasts
    ...(after.drop ? { dropped: after.drop } : {}),
    ...(after.alarms.length ? { alarms: after.alarms } : {}),
  });
  return C.inWords(after.alarms);
}

// a long text is not said to the agent, which would carry it for good: it is told where it is
function pasted(app: App, text: string): string {
  if (text.length <= LONG) return text;
  const dir = path.join(homeOf(app), 'pastes');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${Date.now()}.txt`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  for (const old of fs.readdirSync(dir).sort().slice(0, -PASTES)) fs.rmSync(path.join(dir, old));
  const bit = (s: string) => s.replace(/\s+/g, ' ').trim();
  return `${bit(text.slice(0, 200))} … ${bit(text.slice(-200))}\n\n(This is the start and the end of a long text the person pasted. All of it is in ${file}: read it there.)`;
}

async function turn(app: App, question: string, gone: AbortSignal) {
  fs.mkdirSync(homeOf(app), { recursive: true, mode: 0o700 });
  let s = recall(app);
  const file = transcript(s.id);
  if (!file)
    s = EMPTY; // the first question, or Claude Code has cleared the transcript away
  // a turn that was stopped, or that the app did not live to see the end of, is not part of it
  else if (sizeOf(file) > s.size) fs.truncateSync(file, s.size);
  if (C.CACHE_LIFE && s.id && Date.now() - s.at > C.CACHE_LIFE && s.memory.level > C.LOW) {
    const { memory, drop } = C.trimmed(s.memory);
    if (drop) s = move(app, s, cutTo(file, memory.turns.length), memory);
  }
  const { text, there, now } = facts(app);
  const about = path.join(homeOf(app), 'facts.jsonl');
  fs.writeFileSync(about, text, { mode: 0o600 });
  const prompt = `${pasted(app, question)}\n\nFacts file, just written: ${about}`;
  const id = s.id || crypto.randomUUID();
  const reply = await ask(app, prompt, id, !s.id, gone).catch((e: unknown) => {
    if (!s.id) forget(transcript(id)); // the conversation never began
    throw e;
  });
  const answer = answerIn(reply.text, there, now);
  return { answer, after: () => tidy(app, s, prompt, reply, answer.line) };
}

// ---------- one question at a time ----------
let last: Promise<unknown> = Promise.resolve(); // the turn before, compacting included
let notice: Promise<string> = Promise.resolve('');
function put(app: App, question: string, gone: AbortSignal): Promise<Answer> {
  const run = last.then(() => {
    gone.throwIfAborted(); // the person let it go before its turn came
    return turn(app, question, gone);
  });
  // the answer does not wait for the compacting; the next question does
  notice = run.then(
    ({ after }) =>
      after().catch((e: unknown) => {
        note(app, { failed: String(e) });
        return '';
      }),
    () => ''
  );
  last = notice;
  return run.then(({ answer }) => answer);
}

export const search: Part = {
  // what the last turn did to the conversation, once that is known; mostly nothing
  get: async (p, _q, _req, res, app) => {
    if (p !== '/api/workshop/search/notice') return false;
    app.json(res, 200, { notice: await notice });
    return true;
  },
  post: async (p, b, _req, res, app) => {
    if (p !== '/api/workshop/search/ask') return false;
    const question = app.str(b.text).trim();
    if (!question) {
      app.json(res, 400, { error: 'nothing was asked' });
      return true;
    }
    const gone = new AbortController();
    res.on('close', () => gone.abort()); // × or another question: the page is no longer waiting
    try {
      app.json(res, 200, await put(app, question, gone.signal));
    } catch (e) {
      if (!gone.signal.aborted) throw e;
    }
    return true;
  },
};
