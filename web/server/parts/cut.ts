// Cut: a session ended at a turn, the rest becoming a session of its own. A's
// file is swapped for one that ends at the cut; part 2 is a tiny copy of that
// with the later turns, whole, on the end of it.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { App, Part } from '../app.js';
import { chain, head, keyOf, place, read, said, tail, turns, type Rec, type Said } from './cut-transcript.js';

// ---------- finding the turn ----------
type Turn = Said & { key: string };
let lately = { file: '', mtime: 0, size: 0, turns: [] as Turn[] }; // one highlight follows another in the same session
function turnsOf(file: string): Turn[] {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st) return [];
  if (lately.file !== file || lately.mtime !== st.mtimeMs || lately.size !== st.size)
    lately = {
      file,
      mtime: st.mtimeMs,
      size: st.size,
      turns: turns(read(file)).map((t) => ({ ...said(t), key: keyOf(t) })),
    };
  return lately.turns;
}
// rows: the conversation as the terminal shows it now. The highlight ends on
// one of them, or its turn is known already and the screen was scrolled since.
// from: the first row that would leave, if any is on screen.
export function found(all: Turn[], rows: string[], at: { row?: number; turn?: string }) {
  const nothing = { turn: '', from: -1 };
  const on = place(all, rows);
  if (!on) return nothing;
  const n = at.turn ? all.findIndex((t) => t.key === at.turn) : (on[at.row ?? -1] ?? -1);
  if (n < 0 || n >= all.length - 1) return nothing; // the last turn has nothing below it
  return { turn: all[n].key, from: on.findIndex((t) => t > n) };
}

// ---------- cutting ----------
// Written beside the target and renamed over it, so a reader never sees half a file.
function put(file: string, text: string) {
  const tmp = `${file}.cut-tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const lines = (recs: Rec[]) => recs.map((r) => JSON.stringify(r) + '\n').join('');

// "A" goes on in "A · part 2"; that one, or A once more, in "A · part 3".
export function nextPart(name: string, taken: string[]): string {
  const base = name.replace(/ · part \d+$/, '');
  for (let n = 2; ; n++) if (!taken.includes(`${base} · part ${n}`)) return `${base} · part ${n}`;
}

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

// The records of a tiny copy of these. It is made under a stand-in Claude Code
// folder, so neither what it is made from nor its report is left anywhere.
async function tiny(recs: Rec[], cwd: string, app: App): Promise<{ id: string; recs: Rec[] }> {
  if (!fs.existsSync(app.TINIFY))
    throw new Error('tinify-claude is missing: run the lemux-app install line again');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-app-cut-'));
  try {
    const home = path.join(stage, 'projects', 'p');
    fs.mkdirSync(home, { recursive: true });
    const from = randomUUID();
    put(
      path.join(home, `${from}.jsonl`),
      lines(recs.map((r) => (r.sessionId ? { ...r, sessionId: from } : r)))
    );
    const vendor = path.join(app.BIN, '..', '..', 'vendor'); // jq may be in there
    const env = {
      ...process.env,
      CLAUDE_CONFIG_DIR: stage,
      TMPDIR: stage,
      PATH: `${process.env.PATH}:${vendor}`,
    };
    await new Promise<void>((done, fail) =>
      execFile(
        app.TINIFY,
        ['--session', from, '--no-open', '--no-animation'],
        { cwd, env, timeout: 60_000 },
        (e, _out, err) => (e ? fail(new Error(err.trim().split('\n').pop() || e.message)) : done())
      )
    );
    const copy = fs.readdirSync(home).find((n) => n.endsWith('.jsonl') && !n.startsWith(from));
    if (!copy) throw new Error('tinify-claude made no copy');
    return { id: copy.slice(0, -6), recs: read(path.join(home, copy)).filter((r) => r.uuid) };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// Cut `id` after the turn `key`. Its CLI has exited. Gives back part 2's id;
// when anything goes wrong the session is as it was.
export async function cutAfter(id: string, key: string, app: App): Promise<string> {
  const file = app.fileOf(id);
  const backups = path.join(app.LEMUX_DIR, 'cut-backups');
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const backup = path.join(backups, `${id}.${Date.now()}.jsonl`);
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  let part2 = '';
  try {
    const recs = read(file);
    const all = turns(recs);
    const keep = all.findIndex((t) => keyOf(t) === key) + 1;
    if (!keep) throw new Error('that turn is no longer in the session');
    if (keep === all.length) throw new Error('nothing comes after that turn');
    const short = head(recs, keep);
    const name = nextPart(
      app.titleOf(id),
      app.list().map((s) => s.title)
    );
    const copy = await tiny(short, app.cwdFor(id), app);
    const later = tail(recs, keep, copy.id, copy.recs.at(-1)!.uuid!);
    const whole = [...copy.recs, ...later];
    // both must read as one unbroken conversation, or cc would forget what is above the break
    if (turns(short).length !== keep || chain(whole)[0] !== copy.recs[0])
      throw new Error('its transcript does not come apart cleanly there');
    part2 = path.join(path.dirname(file), `${copy.id}.jsonl`);
    put(part2, lines([...whole, { type: 'custom-title', customTitle: name, sessionId: copy.id }]));
    put(file, lines(short));
    app.save((s) => {
      s.continues[id] = copy.id;
      if (s.parent[id]) s.parent[copy.id] = s.parent[id]; // the same level as A
    });
    return copy.id;
  } catch (e) {
    fs.copyFileSync(backup, `${file}.cut-tmp`);
    fs.renameSync(`${file}.cut-tmp`, file);
    if (part2) fs.rmSync(part2, { force: true });
    throw e;
  }
}

const BASE = '/api/workshop/cut';
export const cut: Part = {
  async post(p, b, _req, res, app) {
    if (p !== BASE && p !== `${BASE}/find`) return false;
    const id = app.isId(b.id) ? b.id : '';
    const no = (status: number, error: string) => (app.json(res, status, { error }), true);
    if (!id || !fs.existsSync(app.fileOf(id))) return no(404, 'nothing was said in this session yet');
    if (p === `${BASE}/find`) {
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 400).map(app.str);
      const row = typeof b.row === 'number' ? b.row : -1;
      app.json(res, 200, found(turnsOf(app.fileOf(id)), rows, { row, turn: app.str(b.turn) }));
      return true;
    }
    if (app.resting.has(id)) return no(409, 'it is being cut already');
    if (app.list().find((s) => s.id === id)?.state === 'busy')
      return no(409, 'cc is still working. Cut it once it is done.');
    app.resting.add(id); // no CLI is started on it until its file is whole again
    try {
      await closed(id, app);
      if (openElsewhere(id)) return no(409, 'It is open in another terminal too. Close it there first.');
      app.json(res, 200, { id: await cutAfter(id, app.str(b.turn), app) });
    } catch (e) {
      return no(500, `Not cut, and nothing changed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      app.resting.delete(id);
      app.broadcast({ type: 'state' }); // the list has changed
    }
    return true;
  },
  // part 2 deleted: A goes on in what part 2 went on in, if anything
  gone(id, app) {
    app.save((s) => {
      const next = s.continues[id];
      Reflect.deleteProperty(s.continues, id);
      for (const [a, to] of Object.entries(s.continues))
        if (to !== id) continue;
        else if (next) s.continues[a] = next;
        else Reflect.deleteProperty(s.continues, a);
    });
  },
  // a tiny copy took the place of either
  replaced(was, now, app) {
    app.save((s) => {
      if (s.continues[was]) s.continues[now] = s.continues[was];
      Reflect.deleteProperty(s.continues, was);
      for (const [a, to] of Object.entries(s.continues)) if (to === was) s.continues[a] = now;
    });
  },
};
