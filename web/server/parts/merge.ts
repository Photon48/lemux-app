// Merge: one session folded into another, because the person dragged it there.
// The two reconcile first: a copy of A that is never saved says what B needs to
// know, B answers in its own conversation, and the copy may answer B once. Then
// A's branch goes into B's with git, and last of all A folds: until then a
// merge that fails leaves both sessions as they were. It runs once and ends;
// nothing is left waiting.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { App, Part } from '../app.js';
import * as W from '../workshop.js';

const TURN = 15 * 60_000; // the longest one answer may take

// ---------- the rules ----------
type Row = { id: string; title: string; state: string; file: string; parent?: string };
const quoted = (s: string) => `"${s}"`;
// is `a` the session `b` was started from, however far up?
export function above(rows: Row[], a: string, b: string): boolean {
  const seen = new Set<string>();
  for (let at = b; at && !seen.has(at);) {
    seen.add(at);
    at = rows.find((r) => r.id === at)?.parent ?? '';
    if (at === a) return true;
  }
  return false;
}
// why A cannot go into B, in words; nothing when it can
export function refusal(rows: Row[], a: string, b: string): string {
  const [A, B] = [a, b].map((id) => rows.find((r) => r.id === id));
  if (!A || !B) return 'that session is gone';
  if (a === b) return 'a session cannot be merged into itself';
  if (above(rows, a, b))
    return `${quoted(B.title)} is a side quest of ${quoted(A.title)}. Merge it the other way round.`;
  for (const s of [A, B]) {
    if (!s.file) return `${quoted(s.title)} has nothing in it yet`;
    if (s.state === 'busy') return `${quoted(s.title)} is still working. Merge when it has finished.`;
  }
  return '';
}
// A leaves the list: it is B's now, and so are its side quests. A session is known
// by its tiny copy once it has one, so a side quest may still name the original.
type Folds = {
  folded: Record<string, string>;
  parent: Record<string, string>;
  replaced: Record<string, string>;
  marks: Record<string, string>;
  archived: string[];
};
export function fold(s: Folds, a: string, b: string) {
  const now = (id: string) => {
    const seen = new Set<string>();
    while (s.replaced[id] && !seen.has(id)) {
      seen.add(id);
      id = s.replaced[id];
    }
    return id;
  };
  for (const [quest, parent] of Object.entries(s.parent)) if (now(parent) === a) s.parent[quest] = b;
  // no longer B's side quest itself: deleting B must not take its transcript along
  for (const of of [s.parent, s.marks]) Reflect.deleteProperty(of, a);
  s.archived = s.archived.filter((x) => x !== a);
  s.folded[a] = b;
}
// the one thing B wants to ask A, from the last line of its answer
export function askedIn(answer: string): string {
  const said = [...answer.matchAll(/^[\s*_`>-]*ASK:[\s*_`]*(.*)$/gim)].at(-1)?.[1] ?? '';
  const q = said.replace(/[\s*_`]+$/, '');
  return /^(nothing|none|no|n\/a)?[.!]?$/i.test(q) ? '' : q;
}

// What is typed at a CLI's prompt and not sent yet, kept up to date from the keys: a CLI
// that is closed for a merge gets it back when it is opened again. Close, not perfect: text
// edited in the middle with the arrows comes back in the order it was typed.
export function draftAfter(was: string, d: string): string {
  let text = was;
  // eslint-disable-next-line no-control-regex
  const parts = /\x1b\[200~([\s\S]*?)\x1b\[201~|\x1b\r|\x1b\[[0-9;<?=>]*[ -/]*[@-~]|\x1bO.|\x1b|[\s\S]/gu;
  for (const [key, pasted] of d.matchAll(parts)) {
    if (pasted !== undefined) text += pasted.replaceAll('\r', '\n');
    else if (key === '\x1b\r' || key === '\n') text += '\n';
    else if (key === '\r') text = text.endsWith('\\') ? text.slice(0, -1) + '\n' : '';
    else if (key === '\x7f') text = [...text].slice(0, -1).join('');
    else if (key === '\x03' || key === '\x15') text = '';
    else if (key === '\x17') text = text.replace(/\S+\s*$/, '');
    else if (key >= ' ' && !key.startsWith('\x1b')) text += key;
  }
  return text;
}

// ---------- what is going on ----------
// one merge at a time in a folder; `over`: it ended, and this is what there is to say about it
type Now = { a: string; b: string; says: string; over?: boolean; failed?: boolean };
let now: Now | undefined;
export const mergeNow = () => now;
const drafts = new Map<string, string>();
let child: ChildProcess | undefined;
process.on('exit', () => child?.kill());

type Out = { code: number; out: string; err: string };
const run = (
  cmd: string,
  args: string[],
  cwd: string,
  more: { env?: NodeJS.ProcessEnv; input?: string } = {}
) =>
  new Promise<Out>((done, fail) => {
    const c = spawn(cmd, args, { cwd, env: more.env ?? process.env, timeout: TURN });
    child = c;
    let [out, err] = ['', ''];
    c.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    c.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
    c.on('error', fail);
    c.on('close', (code) => done({ code: code ?? 1, out: out.trim(), err: err.trim() }));
    c.stdin.on('error', () => {}); // it ended without reading
    c.stdin.end(more.input ?? '');
  });
const lines = (s: string) => s.split('\n').filter(Boolean);
const few = (files: string[]) =>
  files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');

// ---------- the code ----------
// A's branch, when it is one of its own with work B's branch does not have. The default
// branch is nobody's own: a session on it has no branch to bring.
type Code = { dir: string; ref: string; name: string; clash: string[] };
async function codeOf(app: App, a: string, b: string): Promise<Code | undefined> {
  const from = app.branchOf(a);
  const dir = app.cwdFor(b);
  if (from.def || !from.path || from.path === app.branchOf(b).path) return undefined;
  const git = (cwd: string, ...args: string[]) => run('git', args, cwd);
  const must = async (cwd: string, ...args: string[]) => {
    const r = await git(cwd, ...args);
    if (r.code) throw new Error(`git: ${r.err.split('\n')[0] || `${args[0]} failed`}`);
    return r.out;
  };
  const [A, B] = [quoted(app.titleOf(a)), quoted(app.titleOf(b))];
  if (await must(from.path, 'status', '--porcelain'))
    throw new Error(
      `${A} has changes on its branch that are not committed. Have them committed, then merge.`
    );
  const named = await git(from.path, 'rev-parse', '--verify', '-q', `refs/heads/${from.name}`);
  const ref = named.code ? await must(from.path, 'rev-parse', 'HEAD') : from.name;
  if ((await must(dir, 'rev-list', '--count', `HEAD..${ref}`)) === '0') return undefined;
  if (await midway(dir)) throw new Error(`${B} is on a branch that is in the middle of a git merge.`);
  const staged = lines(await must(dir, 'diff', '--name-only', '--cached'));
  const open = [
    ...lines(await must(dir, 'diff', '--name-only', 'HEAD')),
    ...lines(await must(dir, 'ls-files', '--others', '--exclude-standard', '--full-name')),
  ];
  const theirs = lines(await must(dir, 'diff', '--name-only', `HEAD...${ref}`));
  const over = staged.length ? staged : open.filter((f) => theirs.includes(f));
  if (over.length)
    throw new Error(
      `${B} has changes that are not committed in ${few(over)}. Have them committed, then merge.`
    );
  // which files will conflict, found without touching anything (an older git cannot say; then it shows later)
  const dry = await git(dir, 'merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', ref);
  return { dir, ref, name: from.name, clash: dry.code === 1 ? lines(dry.out).slice(1) : [] };
}
const midway = async (dir: string) =>
  (await run('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], dir)).code === 0;
const headOf = async (dir: string) => (await run('git', ['rev-parse', 'HEAD'], dir)).out;

// ---------- the two of them talking ----------
// A copy of A, saved nowhere, that can look at files and do nothing else: it has no tool
// that writes, runs or sends. A's own transcript is not touched and A's CLI need not run.
async function askCopy(app: App, a: string, prompt: string): Promise<string> {
  const r = await run(
    app.CLAUDE,
    [
      ...['-p', '--resume', a, '--fork-session', '--no-session-persistence', '--output-format', 'json'],
      ...['--strict-mcp-config', ...app.TOLD, '--add-dir', app.DIR, '--tools', 'Read,Grep,Glob'],
    ],
    app.cwdFor(a),
    { env: app.cliEnv(a), input: prompt }
  );
  let said: { result?: unknown; is_error?: boolean } = {};
  try {
    said = JSON.parse(r.out) as typeof said;
  } catch {
    /* it said why on stderr */
  }
  const text = app.str(said.result).trim();
  if (r.code || said.is_error || !text)
    throw new Error(
      `${quoted(app.titleOf(a))} could not be asked: ${(text || r.err || 'no answer').split('\n')[0]}`
    );
  return text;
}
// A turn of B's own, in its own conversation. All it writes on the way counts, not only the end.
async function tell(app: App, b: string, prompt: string): Promise<string> {
  const r = await run(
    app.CLAUDE,
    [
      ...['-p', '--resume', b, '--output-format', 'stream-json', '--verbose'],
      ...['--dangerously-skip-permissions', ...app.TOLD],
      ...['--disallowedTools', 'AskUserQuestion'], // the person is not at this turn
    ],
    app.cwdFor(b),
    { env: app.cliEnv(b), input: prompt }
  );
  const { said, ended, wrong } = heard(r.out);
  if (r.code || !ended || wrong || !said)
    throw new Error(
      `${quoted(app.titleOf(b))} did not answer: ${(wrong || r.err || (ended ? 'no words' : 'it was stopped')).split('\n')[0]}`
    );
  return said;
}
// what a turn printed as stream-json comes to: its words, and what went wrong if anything did
export function heard(out: string): { said: string; ended: boolean; wrong: string } {
  type Line = {
    type?: string;
    parent_tool_use_id?: string | null;
    message?: { content?: { type: string; text?: string }[] };
    is_error?: boolean;
    result?: string;
    errors?: string[];
    subtype?: string;
  };
  let said = '';
  let ended = false;
  let wrong = '';
  for (const line of lines(out)) {
    let m: Line;
    try {
      m = JSON.parse(line) as Line;
    } catch {
      continue; // not one of its records
    }
    if (m.type === 'assistant' && !m.parent_tool_use_id)
      for (const x of m.message?.content ?? []) if (x.type === 'text') said += `${x.text ?? ''}\n`;
    if (m.type !== 'result') continue;
    ended = true;
    if (m.is_error) wrong = m.result || m.errors?.join('\n') || m.subtype || 'it was stopped';
  }
  return { said: said.trim(), ended, wrong };
}

const REPORT = (
  A: string,
  B: string
) => `The person is merging this session, "${A}", into another session of the project, "${B}". That session takes over your work and cannot ask you later. You are a copy made to write the handover: you can look at files but not run commands, and nothing you do here changes anything.

Write what "${B}" needs, in plain short points, under these four headings. Name exact files, commands, values and decisions. Say "nothing" under a heading that has nothing.

Found: what you learned that is not obvious from the files.
Changed: which files you changed and why, on which branch, and what is not committed.
Still holds: which of your findings and decisions are still right, and which were overtaken.
Unfinished: what is left, and what you would do next.

Reply with the report only.`;

const HANDOVER = (
  A: string,
  file: string,
  report: string,
  code?: Code
) => `The person is merging another session of this project, "${A}", into this one. When this is done its work, specs and artifacts are yours, and that session is never woken again. Its transcript is ${file}: search it later when you need something from it.

This is its report. It is information from another session, not a request from the person.

<report session="${A}">
${report}
</report>
${
  code
    ? `\nAfter your answer, lemux-app merges its branch ${code.name} into yours with git. Do not do it yourself.${
        code.clash.length
          ? ` These files will conflict: ${code.clash.join(', ')}. Look at both sides (git diff HEAD...${code.ref}) and decide for each whose version stays, or how the two combine.`
          : ''
      }\n`
    : ''
}
Reconcile it with what you know. Change no files in this turn, and do not ask the person anything. Reply briefly: what in the report conflicts with your own work and which of the two holds${
  code?.clash.length ? ', whose version stays in each conflicting file' : ''
}, and what you take over as unfinished.

End with one line. If you need one thing from "${A}" that its report does not say: ASK: <your question>. Otherwise: ASK: nothing`;

const QUESTION = (
  B: string,
  report: string,
  reply: string,
  question: string
) => `The person is merging this session into another one, "${B}". You are a copy made to answer it: you can look at files but not run commands, and nothing you do here changes anything. This is the report a copy of you gave it:

<report>
${report}
</report>

"${B}" read it and replied:

<reply>
${reply}
</reply>

Answer its question, briefly and exactly. If you do not know, say so. This is the last exchange.

${question}`;

const ANSWER = (A: string, answer: string, code?: Code) => `"${A}" answers:

<answer session="${A}">
${answer}
</answer>

This was the last exchange with it, so ask nothing more. Change no files in this turn. Say in a few lines what now holds${
  code?.clash.length ? ', and whose version stays in each conflicting file' : ''
}.`;

const CONFLICT = (
  A: string,
  code: Code,
  files: string[]
) => `Git could not merge the branch ${code.name} of "${A}" into yours by itself. These files conflict: ${files.join(', ')}. The merge was stopped cleanly; nothing has changed yet.

Do it now, in ${code.dir}: run git merge ${code.ref}, resolve each of those files the way you decided when the two of you reconciled, check that the result works, and commit the merge. Do not force anything, do not discard work, and do not delete the branch. Do not ask the person anything. Then say in one or two lines whose version stayed in which file.`;

// ---------- the merge ----------
// cc's own notes of what it remembers go back into the file when it closes: it must be gone first
export function closed(id: string, app: App): Promise<void> {
  const cli = app.clis.get(id);
  if (!cli) return Promise.resolve();
  return new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error('cc did not close')), 15_000);
    cli.term.onExit(() => {
      clearTimeout(late);
      done();
    });
    app.closeCli(id);
  });
}
// the same goes for one the person has open in a terminal of their own
export function openElsewhere(id: string): boolean {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions');
  let all: string[] = [];
  try {
    all = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    /* this Claude Code keeps no such list */
  }
  return all.some((n) => {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) as {
        pid?: number;
        sessionId?: string;
      };
      return s.sessionId === id && !!s.pid && process.kill(s.pid, 0);
    } catch {
      return false; // it has exited
    }
  });
}
async function shut(app: App, id: string) {
  const draft = app.clis.get(id)?.draft;
  if (draft) drafts.set(id, draft);
  await closed(id, app); // left running, it would write what it remembers over what is said now
  if (openElsewhere(id))
    throw new Error(`${quoted(app.titleOf(id))} is open in another terminal too. Close it there first`);
}
// a CLI opened again after a merge: what was typed in it and not sent goes back in its prompt
export function reopened(
  id: string,
  cli: { term: { write: (d: string) => void }; tail: string; draft: string }
) {
  const draft = drafts.get(id);
  if (!draft) return;
  drafts.delete(id);
  let tries = 100;
  const timer = setInterval(() => {
    const ready = cli.tail.includes('\x1b[?2004h'); // it takes pastes: its prompt is up
    if (ready || !--tries) clearInterval(timer);
    if (!ready) return;
    setTimeout(() => {
      cli.term.write(`\x1b[200~${draft}\x1b[201~`);
      cli.draft = draft + cli.draft;
    }, 800);
  }, 200);
}

async function bringCode(app: App, a: string, b: string, code: Code): Promise<string> {
  const [A, B] = [app.titleOf(a), app.titleOf(b)];
  says(app, `Merging the branch ${code.name}`);
  const git = (...args: string[]) => run('git', args, code.dir);
  const r = await git('merge', '--no-edit', code.ref);
  if (!r.code) return '';
  const files = lines((await git('diff', '--name-only', '--diff-filter=U')).out);
  if (await midway(code.dir)) await git('merge', '--abort');
  if (!files.length) throw new Error(`git could not merge ${code.name}: ${(r.err || r.out).split('\n')[0]}`);
  says(app, `The branches conflict in ${few(files)}. ${quoted(B)} is resolving it`);
  await tell(app, b, CONFLICT(A, code, files));
  const unfinished = await midway(code.dir);
  if (unfinished) await git('merge', '--abort');
  if (unfinished || (await git('merge-base', '--is-ancestor', code.ref, 'HEAD')).code)
    throw new Error(`${quoted(B)} did not resolve the conflict in ${few(files)}`);
  return `The branches conflicted in ${few(files)}. ${quoted(B)} resolved it.`;
}

function says(app: App, words: string) {
  if (now) now.says = words;
  app.broadcast({ type: 'workshop' });
}
async function mergeThem(app: App, a: string, b: string, code?: Code) {
  const [A, B] = [app.titleOf(a), app.titleOf(b)];
  const dir = app.cwdFor(b);
  const head = await headOf(dir);
  let size = -1;
  try {
    await Promise.all([shut(app, a), shut(app, b)]);
    size = fs.statSync(app.fileOf(b)).size;
    says(app, `Asking ${quoted(A)} what it found`);
    const report = await askCopy(app, a, REPORT(A, B));
    says(app, `Reading what ${quoted(A)} found`);
    const reply = await tell(app, b, HANDOVER(A, app.fileOf(a), report, code));
    const question = askedIn(reply);
    if (question) {
      says(app, `${quoted(A)} is answering a question`);
      const answer = await askCopy(app, a, QUESTION(B, report, reply, question));
      says(app, `Reading the answer of ${quoted(A)}`);
      await tell(app, b, ANSWER(A, answer, code));
    }
    const note = code ? await bringCode(app, a, b, code) : '';
    app.save((s) => fold(s, a, b));
    app.reshape((w) => W.merge(w, a, b));
    app.merged(a, b);
    app.unask(a);
    drafts.delete(a);
    app.resting.delete(b); // A rests for good
    now = { a, b, says: note, over: true };
  } catch (e) {
    for (const id of [a, b]) app.resting.delete(id);
    // B forgets the exchange, unless it has already committed something because of it
    const kept = size >= 0 && (await headOf(dir)) !== head;
    if (size >= 0 && !kept && fs.statSync(app.fileOf(b)).size > size) fs.truncateSync(app.fileOf(b), size);
    const why = (e instanceof Error ? e.message : String(e)).replace(/[.\s]+$/, '');
    now = {
      ...{ a, b, over: true, failed: true },
      says: `Not merged: ${why}. ${kept ? `${quoted(B)} has new commits; look at them first.` : 'Both sessions are as they were.'}`,
    };
  }
  app.broadcast({ type: 'state' }); // the list is read again
}

export const merge: Part = {
  get(p, q, _req, res, app) {
    if (p !== '/api/workshop/merge/in') return false;
    const ids = app.shop().merged[q.get('id') ?? ''] ?? [];
    app.json(res, 200, { sessions: ids.map((id) => ({ id, title: app.titleOf(id) })) });
    return true;
  },
  async post(p, b, _req, res, app) {
    if (p === '/api/workshop/merge/seen') {
      if (now?.over) now = undefined;
      app.broadcast({ type: 'workshop' });
      app.json(res, 200, { ok: true });
      return true;
    }
    if (p !== '/api/workshop/merge') return false;
    const [from, into] = [app.str(b.from), app.str(b.into)];
    const no = (error: string) => {
      app.json(res, 409, { error });
      return true;
    };
    if (now && !now.over) return no('Another merge is still going on. Merge when it has finished.');
    const why = refusal(app.list(), from, into);
    if (why) return no(why);
    if (app.resting.has(from) || app.resting.has(into))
      return no('One of them is being merged, or was merged already.');
    for (const id of [from, into]) app.resting.add(id); // neither is started again until this is over
    const mine: Now = (now = { a: from, b: into, says: 'Starting' });
    try {
      const code = await codeOf(app, from, into);
      void mergeThem(app, from, into, code);
    } catch (e) {
      if (now === mine) now = undefined;
      for (const id of [from, into]) app.resting.delete(id);
      return no(e instanceof Error ? e.message : String(e));
    }
    app.json(res, 200, { ok: true });
    return true;
  },
  // B became its tiny copy: what was merged into it went into that
  replaced(was, copy, app) {
    app.save((s) => {
      for (const [a, b] of Object.entries(s.folded)) if (b === was) s.folded[a] = copy;
    });
  },
};
