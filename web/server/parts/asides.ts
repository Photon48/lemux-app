// Asides: one question about words cc wrote, answered in a card over those words. It is asked of
// a copy of the session, so the session itself is not interrupted. The copy can only read. It is
// no session of the list until the person continues in it: then it is a side quest, and the
// question and its answer are how it begins.
import fs from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import type { App, Part } from '../app.js';

const PATIENCE = 5 * 60_000;
export type Aside = {
  dir: string; // the folder it belongs to: the store is one for all of them
  parent: string; // the session whose words they are
  excerpt: string;
  before: string; // what stood around the words, to find the same ones again
  after: string;
  question: string;
  at: number;
  answer?: string;
  failed?: string;
};
type Asides = Record<string, Aside>; // by the id of the copy

// ---------- the rules ----------
export const promptFor = (excerpt: string, question: string) =>
  `Re “${excerpt}”: ${question || 'tell me more about this.'}`;
// told to the copy beside the question, so that it is not in the way when the person continues in it
export const BRIEF =
  'This one answer is shown in a small card over the words the person highlighted. Answer in a few short sentences, without headings. You can read files if you must; change nothing in this answer.';

// what `claude -p --output-format json` printed: the answer, or why there is none
export function answerOf(out: string, err: string): { answer?: string; failed?: string } {
  let said: { result?: unknown; is_error?: boolean } = {};
  try {
    const all: unknown = JSON.parse(out);
    said = (
      Array.isArray(all) ? all.filter((x: { type?: string }) => x.type === 'result').at(-1) : all
    ) as typeof said;
  } catch {
    /* it said why on stderr */
  }
  const text = typeof said?.result === 'string' ? said.result.trim() : '';
  if (text && !said.is_error) return { answer: text };
  return { failed: (text || err.trim() || 'cc gave no answer').split('\n')[0] };
}
// the session they were asked in is another one now: its tiny copy, or the one it was merged into
export function moved(all: Asides, was: string, now: string) {
  for (const a of Object.values(all)) if (a.parent === was) a.parent = now;
}

// ---------- asking ----------
const running = new Map<string, ChildProcess>();
process.on('exit', () => running.forEach((c) => c.kill()));

const told = (app: App) => app.broadcast({ type: 'asides' });
function settle(app: App, id: string, end: { answer?: string; failed?: string }) {
  running.delete(id);
  // it was deleted while cc was at it: what the copy wrote goes too
  if (!app.load().asides[id]) return app.remove(id);
  app.save((s) => void (s.asides[id] && Object.assign(s.asides[id], end)));
  told(app);
}
function ask(app: App, id: string, a: Aside) {
  const c = spawn(
    app.CLAUDE,
    [
      ...['-p', '--resume', a.parent, '--fork-session', '--session-id', id, '--output-format', 'json'],
      ...['--strict-mcp-config', ...app.TOLD, '--add-dir', app.DIR, '--tools', 'Read,Grep,Glob'],
    ],
    { cwd: app.cwdFor(a.parent), env: app.cliEnv(id), timeout: PATIENCE }
  );
  running.set(id, c);
  let [out, err] = ['', ''];
  c.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
  c.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
  c.on('error', (e) => c.pid === undefined && settle(app, id, { failed: e.message }));
  c.on('close', (_code, signal) =>
    settle(app, id, signal ? { failed: 'cc took too long to answer.' } : answerOf(out, err))
  );
  c.stdin.on('error', () => {}); // it ended without reading
  c.stdin.end(promptFor(a.excerpt, a.question));
}
function drop(app: App, id: string) {
  app.save((s) => Reflect.deleteProperty(s.asides, id));
  const c = running.get(id);
  if (c)
    c.kill(); // its file goes when it has closed
  else app.remove(id);
}

export const asides: Part = {
  get: (p, q, _req, res, app) => {
    if (p !== '/api/asides') return false;
    const mine = Object.entries(app.load().asides).filter(([, a]) => a.parent === q.get('of'));
    app.json(res, 200, { asides: mine.map(([id, a]) => ({ id, ...a })) });
    return true;
  },
  post: (p, b, _req, res, app) => {
    if (!p.startsWith('/api/workshop/aside/')) return false;
    const no = (code: number, error: string) => (app.json(res, code, { error }), true);
    const id = app.isId(b.id) ? b.id : '';
    if (!id) return no(400, 'no question named');
    if (p.endsWith('/ask')) {
      const of = app.isId(b.of) ? b.of : '';
      const excerpt = app.str(b.excerpt).trim().slice(0, 1000);
      if (!of || !fs.existsSync(app.fileOf(of))) return no(404, 'nothing has been said in this session yet');
      if (!excerpt) return no(400, 'no words were highlighted');
      if (app.load().asides[id] || fs.existsSync(app.fileOf(id))) return no(409, 'that was asked already');
      const a: Aside = {
        ...{ dir: app.DIR, parent: of, excerpt, at: Date.now() },
        ...{ before: app.str(b.before).slice(-60), after: app.str(b.after).slice(0, 60) },
        question: app.str(b.question).trim().slice(0, 4000),
      };
      app.save((s) => (s.asides[id] = a));
      app.aliasesFrom(of, id); // the short names in the conversation stand for the same things in it
      ask(app, id, a);
      told(app);
      app.json(res, 200, { ok: true });
      return true;
    }
    const a = app.load().asides[id];
    if (!a) return no(404, 'that question is gone');
    if (p.endsWith('/drop')) {
      if (a.answer) return no(409, 'an answer is kept with its words');
      drop(app, id);
      told(app);
      app.json(res, 200, { ok: true });
      return true;
    }
    if (p.endsWith('/continue')) {
      if (!a.answer || !fs.existsSync(app.fileOf(id))) return no(409, 'there is no answer to go on from');
      app.save((s) => {
        Reflect.deleteProperty(s.asides, id);
        s.parent[id] = a.parent;
        s.marks[id] = a.excerpt;
        s.around[id] = { before: a.before, after: a.after };
        s.looked[id] = Date.now();
      });
      app.rename(id, (a.question || a.excerpt).replace(/\s+/g, ' ').slice(0, 60));
      told(app);
      app.json(res, 200, { ok: true });
      return true;
    }
    return no(404, 'not found');
  },
  gone: (id, app) => {
    for (const [x, a] of Object.entries(app.load().asides)) if (a.parent === id) drop(app, x);
  },
  replaced: (was, now, app) => app.save((s) => moved(s.asides, was, now)),
  merged: (from, into, app) => app.save((s) => moved(s.asides, from, into)),
  // asked when the app was closed: nobody is answering these any more
  start: (app) => {
    const cut = Object.entries(app.load().asides).filter(
      ([, a]) => a.dir === app.DIR && !a.answer && !a.failed
    );
    if (cut.length)
      app.save((s) => {
        for (const [id] of cut)
          s.asides[id].failed = 'lemux-app was closed before the answer came. Ask again.';
      });
  },
};
