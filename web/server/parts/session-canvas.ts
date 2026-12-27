// The session canvas: one drawing for each session. The person draws on it in the page; cc reads
// it with `workshop canvas` and never changes it. Each has a folder in the main checkout: the
// drawing, the pictures dropped on it, and a picture of every region, made by the page, which is
// the only one that can draw. (canvas.ts is an older idea and has nothing to do with this.)
import fs from 'node:fs';
import path from 'node:path';
import type { App, Part } from '../app.js';
import { note } from '../workshop.js';
import * as R from './regions.js';

// ---------- a canvas's folder ----------
const rootOf = (main: string) => path.join(main, '.lemux', 'canvas');
const folderOf = (main: string, id: string) => path.join(rootOf(main), id);
const KINDS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/avif': 'avif',
};
type Kept = { id: string; mimeType: string; created?: number };
// rev: goes up with every save, so that a page that is behind is told so
export type Scene = {
  type: 'excalidraw';
  version: 2;
  source: 'lemux';
  rev: number;
  elements: R.El[];
  files: Record<string, Kept>;
};
const json = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};
function write(file: string, data: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, data);
  fs.renameSync(`${file}.tmp`, file);
}
const SCENE = 'scene.json';
export function sceneIn(dir: string): Scene {
  const v = json(path.join(dir, SCENE)) as Partial<Scene> | undefined;
  return {
    type: 'excalidraw',
    version: 2,
    source: 'lemux',
    rev: typeof v?.rev === 'number' ? v.rev : 0,
    elements: Array.isArray(v?.elements) ? v.elements : [],
    files: v?.files ?? {},
  };
}
const ID = /^[\w-]{1,100}$/;
const fileIn = (dir: string, f: Kept) => path.join(dir, 'files', `${f.id}.${KINDS[f.mimeType] ?? 'bin'}`);
const pictureOf = (scene: Scene, dir: string) => (fileId: string) => {
  const f = Object.hasOwn(scene.files, fileId) ? scene.files[fileId] : undefined;
  return f ? fileIn(dir, f) : '';
};
type Sent = { id?: unknown; mimeType?: unknown; dataURL?: unknown; created?: unknown };
// The drawing as the page has it, taken in; the pictures nothing shows any more go.
export function keep(dir: string, elements: R.El[], sent: Sent[]): Scene {
  const scene = sceneIn(dir);
  for (const f of sent) {
    const [id, mimeType] = [String(f.id), String(f.mimeType)];
    const data = /^data:[^,]*;base64,(.*)$/s.exec(typeof f.dataURL === 'string' ? f.dataURL : '')?.[1];
    if (!ID.test(id) || !Object.hasOwn(KINDS, mimeType) || !data) continue;
    const one: Kept = { id, mimeType, ...(typeof f.created === 'number' ? { created: f.created } : {}) };
    write(fileIn(dir, one), Buffer.from(data, 'base64'));
    scene.files[id] = one;
  }
  scene.elements = elements.filter((e) => typeof e.id === 'string' && ID.test(e.id) && !e.isDeleted);
  scene.rev++;
  save(dir, scene);
  return scene;
}
function save(dir: string, scene: Scene) {
  const used = new Set(scene.elements.map((e) => e.fileId));
  const drop = Object.values(scene.files).filter((f) => !used.has(f.id));
  for (const f of drop) Reflect.deleteProperty(scene.files, f.id);
  write(path.join(dir, SCENE), JSON.stringify(scene));
  for (const f of drop) fs.rmSync(fileIn(dir, f), { force: true });
  // and the pictures of regions that are gone
  const live = new Set(R.regionsIn(scene.elements).map((e) => e.id));
  const made = madeIn(dir);
  const gone = Object.keys(made).filter((k) => k !== WHOLE && !live.has(k));
  if (!gone.length) return;
  for (const k of gone) {
    Reflect.deleteProperty(made, k);
    fs.rmSync(shot(dir, k), { force: true });
  }
  write(path.join(dir, MADE), JSON.stringify(made));
}

// ---------- pictures, and what cc has seen ----------
const WHOLE = 'whole';
const MADE = 'pictures.json'; // by region: what was drawn in it when its picture was made
const READ = 'read.json'; // by region: what cc was told was in it, the last time
const shot = (dir: string, key: string) =>
  key === WHOLE ? path.join(dir, 'whole.png') : path.join(dir, 'regions', `${key}.png`);
const madeIn = (dir: string) => (json(path.join(dir, MADE)) ?? {}) as Record<string, string>;
const readIn = (dir: string) => (json(path.join(dir, READ)) ?? {}) as Record<string, R.Seen>;

// the regions and the whole, each with what is in it now
function now(dir: string, scene = sceneIn(dir)) {
  const all = scene.elements;
  const pictures = pictureOf(scene, dir);
  return [
    ...R.regionsIn(all).map((e) => ({ key: e.id, name: R.nameOf(e)!, region: e })),
    { key: WHOLE, name: '', region: undefined },
  ].map((x) => ({
    ...x,
    seen: R.look(all, x.region, pictures),
    ids: R.inside(all, x.region).map((e) => e.id),
    // what its picture shows: on the whole canvas's, the regions and their names as well
    look: x.region ? R.digest(R.inside(all, x.region)) : R.digest(all),
  }));
}
// what the page needs to know after a save: which pictures to make, and which regions cc is behind on
export function stateOf(dir: string, scene = sceneIn(dir)) {
  const made = madeIn(dir);
  const read = readIn(dir);
  const all = now(dir, scene);
  return {
    rev: scene.rev,
    // pictures the drawing shows and there is no file of: the page has them, and sends them again
    lost: scene.elements.flatMap((e) =>
      e.type === 'image' && e.fileId && !Object.hasOwn(scene.files, e.fileId) ? [e.fileId] : []
    ),
    draw: all
      .filter((x) => x.ids.length && made[x.key] !== x.look)
      .map((x) => ({ key: x.key, digest: x.look, ids: x.ids })),
    changed: all
      .filter((x) => Object.hasOwn(read, x.key) && read[x.key].digest !== x.seen.digest)
      .map((x) => x.key),
  };
}
export function picture(dir: string, key: string, digest: string, data: Buffer): boolean {
  if (!ID.test(key) || !now(dir).some((x) => x.key === key)) return false;
  write(shot(dir, key), data);
  write(path.join(dir, MADE), JSON.stringify({ ...madeIn(dir), [key]: digest }));
  return true;
}
const isPng = (b: Buffer) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';

// ---------- what cc is told ----------
export const regionNames = (main: string, id: string) =>
  R.regionsIn(sceneIn(folderOf(main, id)).elements).map((e) => ({ what: e.id, name: R.nameOf(e)! }));
export const hasCanvas = (main: string, id: string) => fs.existsSync(path.join(folderOf(main, id), SCENE));

// Whose canvas a region is on: the session's own, or one it is a side quest of, whose names it has.
function find(main: string, ids: string[], key: string) {
  for (const id of ids) {
    const x = now(folderOf(main, id)).find((y) => y.key === key);
    if (x) return { ...x, id };
  }
  return undefined;
}
const behind = (main: string, me: string, key: string, digest: string) => {
  const read = readIn(folderOf(main, me));
  return !Object.hasOwn(read, key)
    ? ''
    : read[key].digest === digest
      ? ' Nothing in it changed since you last read it.'
      : ' It changed since you last read it.';
};
// a region, or the whole canvas, named in a message being sent
export function canvasSaid(main: string, me: string, above: string[], key?: string): string {
  const x = key ? find(main, [me, ...above], key) : find(main, [me], WHOLE);
  if (!x) return '';
  const what = key
    ? `a region of the person's canvas. To see what is inside it now, run: workshop canvas ${JSON.stringify(x.name)}.`
    : `the person's canvas for this session. To see it as it is now, run: workshop canvas.`;
  return what + behind(main, me, x.key, x.seen.digest);
}

const WAIT = 6000;
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
async function reads(app: App, me: string, said: string): Promise<string> {
  const above = app.aboveOf(me);
  const own = now(folderOf(app.DIR, me));
  const regions = own.filter((x) => x.region);
  const names = regions.map((x) => JSON.stringify(x.name)).join(', ');
  const plain = said.replace(/^\[region:\s*(.*)\]$/, '$1').trim();
  const same = (a: string) => a.toLowerCase() === plain.toLowerCase();
  // by its name now; else by a short name it was brought in under, its own or its parent's
  const alias = app
    .aliasesOf(me)
    .find((a) => a.kind === 'region' && same(a.alias.replace(/^\[region: (.*)\]$/, '$1')));
  const key = !plain ? WHOLE : (regions.find((x) => same(x.name))?.key ?? alias?.what);
  const x = key && find(app.DIR, key === WHOLE ? [me] : [me, ...above], key);
  if (!x)
    return `No region is called ${JSON.stringify(plain)}. ${names ? `The regions on this canvas: ${names}.` : 'This canvas has no regions.'}`;
  const dir = folderOf(app.DIR, x.id);
  const rows = Object.values(x.seen.things);
  const which = x.name ? `The region ${JSON.stringify(x.name)}` : 'The canvas of this session';
  // the page draws the picture; asked, it draws one that is missing or behind
  const right = () => madeIn(dir)[x.key] === x.look;
  if (rows.length && !right()) {
    app.broadcast({ type: 'canvas-pictures', id: x.id });
    for (let ms = 0; ms < WAIT && !right(); ms += 150) await wait(150);
  }
  const file = shot(dir, x.key);
  const drawn = right()
    ? `Picture: ${file}`
    : fs.existsSync(file)
      ? `Picture, older than the list below: ${file}`
      : 'There is no picture of it: lemux is not open in a browser to draw one.';
  const mine = folderOf(app.DIR, me);
  const news = R.changes(readIn(mine)[x.key], x.seen);
  write(path.join(mine, READ), JSON.stringify({ ...readIn(mine), [x.key]: x.seen }));
  app.broadcast({ type: 'canvas', id: x.id });
  return [
    rows.length ? `${which}, as it is now. The person drew it.` : `${which} is empty now.`,
    ...(rows.length
      ? [drawn, `${x.region ? 'Inside it' : 'On it'}:\n${rows.map((r) => `- ${r}`).join('\n')}`]
      : []),
    ...(x.key === WHOLE && names
      ? [`Its regions: ${names}. To read one, run: workshop canvas "<name>"`]
      : []),
    ...(news ? [news] : []),
  ].join('\n');
}

// ---------- merged ----------
export function pasteInto(from: string, into: string, title: string): string[] {
  const theirs = sceneIn(from);
  if (!theirs.elements.length) return [];
  const scene = sceneIn(into);
  const { elements, names, ids } = R.paste(theirs.elements, scene.elements, title);
  for (const f of Object.values(theirs.files)) {
    if (Object.hasOwn(scene.files, f.id) || !fs.existsSync(fileIn(from, f))) continue;
    write(fileIn(into, f), fs.readFileSync(fileIn(from, f)));
    scene.files[f.id] = f;
  }
  // its regions' pictures come along, until the page draws them again
  for (const e of R.regionsIn(theirs.elements))
    if (fs.existsSync(shot(from, e.id)))
      write(shot(into, ids[e.id] ?? e.id), fs.readFileSync(shot(from, e.id)));
  scene.elements = elements;
  scene.rev++;
  save(into, scene);
  return names;
}

const BASE = '/api/workshop/canvas';
export const sessionCanvas: Part = {
  get(p, q, _req, res, app) {
    if (p !== '/api/canvas') return false;
    const id = q.get('id') ?? '';
    if (!app.isId(id)) return (app.json(res, 400, { error: 'no such session' }), true);
    const dir = folderOf(app.DIR, id);
    const scene = sceneIn(dir);
    app.json(res, 200, {
      ...stateOf(dir, scene),
      ...(q.has('state')
        ? {}
        : {
            elements: scene.elements,
            files: Object.values(scene.files).flatMap((f) => {
              const file = fileIn(dir, f);
              return fs.existsSync(file)
                ? [{ ...f, dataURL: `data:${f.mimeType};base64,${fs.readFileSync(file, 'base64')}` }]
                : [];
            }),
          }),
    });
    return true;
  },
  post(p, b, _req, res, app) {
    if (p !== BASE && p !== `${BASE}/picture`) return false;
    const no = (status: number, error: string) => (app.json(res, status, { error }), true);
    const id = app.str(b.id);
    if (!app.isId(id)) return no(400, 'no such session');
    const dir = folderOf(app.DIR, id);
    if (p === BASE) {
      if (!Array.isArray(b.elements)) return no(400, 'no drawing');
      // drawn on in another window, or merged into, since this page read it
      if (b.rev !== sceneIn(dir).rev) return (app.json(res, 200, { behind: true }), true);
      app.ownFolder('canvas');
      const scene = keep(dir, b.elements as R.El[], (Array.isArray(b.files) ? b.files : []) as Sent[]);
      app.json(res, 200, stateOf(dir, scene));
      app.broadcast({ type: 'canvas', id });
      return true;
    }
    const data = Buffer.from(app.str(b.data), 'base64');
    if (!isPng(data)) return no(400, 'not a picture');
    if (!picture(dir, app.str(b.key), app.str(b.digest), data)) return no(404, 'that region is gone');
    app.json(res, 200, { ok: true });
    return true;
  },
  says: (me, todo, said, app) => (todo === 'canvas' ? reads(app, me, said) : undefined),
  gone(id, app) {
    fs.rmSync(folderOf(app.DIR, id), { recursive: true, force: true });
  },
  // compacted, or taken back: the same session under another id
  replaced(was, to, app) {
    const [a, b] = [was, to].map((id) => folderOf(app.DIR, id));
    if (fs.existsSync(a) && !fs.existsSync(b)) fs.renameSync(a, b);
  },
  merged(from, into, app) {
    const names = pasteInto(folderOf(app.DIR, from), folderOf(app.DIR, into), app.titleOf(from));
    const drew = hasCanvas(app.DIR, from) && sceneIn(folderOf(app.DIR, from)).elements.length > 0;
    if (!drew) return;
    const which = names.length
      ? ` Its regions: ${names.map((n) => `[region: ${n}]`).join(', ')}.`
      : ' It has no regions.';
    app.reshape((w) =>
      note(w, into, `The canvas of "${app.titleOf(from)}" was pasted onto this session's canvas.${which}`)
    );
    app.broadcast({ type: 'canvas', id: into });
  },
};
