import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  changes,
  free,
  inside,
  line,
  look,
  nameOf,
  paste,
  regionsIn,
  type El,
} from '../server/parts/regions.js';
import {
  canvasSaid,
  hasCanvas,
  keep,
  pasteInto,
  picture,
  regionNames,
  sceneIn,
  stateOf,
} from '../server/parts/session-canvas.js';
import { aliasesIn, aliasFor, type Alias } from '../server/parts/aliases.js';

const el = (id: string, type: string, x: number, y: number, more: Partial<El> = {}): El => ({
  id,
  type,
  x,
  y,
  width: 100,
  height: 50,
  version: 1,
  versionNonce: 1,
  ...more,
});
const label = (id: string, of: string, text: string) =>
  el(id, 'text', 0, 0, { containerId: of, text, originalText: text });
const loop = (id: string, name: string, x: number, y: number, w: number, h: number, more: Partial<El> = {}) =>
  el(id, 'line', x, y, {
    width: w,
    height: h,
    points: [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
      [0, 0],
    ],
    customData: { region: name },
    ...more,
  });
// an API and a store joined by an arrow, with a phone off to the left
const drawing = (): El[] => [
  el('phone', 'rectangle', 0, 0),
  label('t1', 'phone', 'phone app'),
  el('api', 'rectangle', 300, 0),
  label('t2', 'api', 'forecast\nAPI'),
  el('store', 'ellipse', 300, 200),
  label('t3', 'store', 'weather store'),
  el('a1', 'arrow', 100, 25, {
    points: [
      [0, 0],
      [200, 0],
    ],
    startBinding: { elementId: 'phone' },
    endBinding: { elementId: 'api' },
    endArrowhead: 'arrow',
  }),
  el('a2', 'arrow', 350, 50, {
    points: [
      [0, 0],
      [0, 150],
    ],
    startBinding: { elementId: 'api' },
    endBinding: { elementId: 'store' },
    endArrowhead: 'arrow',
  }),
  loop('r', 'forecast flow', 280, -20, 200, 300),
];
const ids = (all: El[]) => all.map((e) => e.id);

// ---------- what is inside ----------
test('a thing is inside a region when its centre is, and its label comes with it', () => {
  const all = drawing();
  assert.deepEqual(ids(inside(all, all.at(-1))), ['api', 't2', 'store', 't3', 'a2']);
  // half in, by less than half
  all.push(el('edge', 'rectangle', 440, 0));
  assert.equal(ids(inside(all, all[8])).includes('edge'), false);
});
test('what is inside follows the drawing: nothing is remembered of when the loop was drawn', () => {
  const all = drawing();
  const r = all[8];
  all.push(el('cache', 'diamond', 320, 100));
  assert.ok(ids(inside(all, r)).includes('cache'));
  all[2].x = 900;
  assert.equal(ids(inside(all, r)).includes('api'), false);
});
test('a region that was turned holds what is under it as it is drawn', () => {
  // long and flat, turned upright about its centre (200, 25)
  const r = loop('r', 'x', 0, 0, 400, 50, { angle: Math.PI / 2 });
  const above = el('up', 'rectangle', 150, -125); // centre (200, -100)
  const beside = el('side', 'rectangle', 0, 0); // centre (50, 25)
  assert.deepEqual(ids(inside([r, above, beside], r)), ['up']);
});
test('a line’s place is where its points are, on whatever side of its start', () => {
  const r = loop('r', 'x', 0, 0, 100, 100);
  const back = el('l', 'freedraw', 200, 200, {
    points: [
      [0, 0],
      [-300, -300],
    ],
  });
  assert.deepEqual(ids(inside([r, back], r)), ['l']);
});
test('on the whole canvas everything counts but the regions, and what was deleted never does', () => {
  const all = drawing();
  all[0].isDeleted = true;
  assert.deepEqual(ids(inside(all)), ['t1', 'api', 't2', 'store', 't3', 'a1', 'a2']);
  all.push(loop('r2', 'inner', 290, -10, 50, 50));
  assert.equal(ids(inside(all, all[8])).includes('r2'), false);
});

// ---------- in words ----------
test('things are said by kind and text, arrows by what they join, also outside the region', () => {
  const all = drawing();
  assert.equal(line(all[2], all), 'box "forecast API"');
  assert.equal(line(all[6], all), 'arrow from box "phone app" to box "forecast API"');
  assert.equal(line(el('f', 'freedraw', 0, 0), all), 'freehand drawing');
  assert.equal(line(el('n', 'stickynote', 0, 0), all), 'sticky note');
  assert.equal(
    line(el('i', 'image', 0, 0, { fileId: 'abc' }), all, (f) => `/x/${f}.png`),
    'picture: /x/abc.png'
  );
  assert.equal(line(el('u', 'arrow', 0, 0, { endArrowhead: 'arrow' }), all), 'arrow from nothing to nothing');
});
test('what changed: new, gone and said differently; moved only is said as such', () => {
  const all = drawing();
  const was = look(all, all[8]);
  assert.equal(changes(undefined, was), '');
  assert.match(changes(was, was), /Nothing changed/);
  const next = structuredClone(all);
  next.push(el('cache', 'diamond', 320, 100), label('t4', 'cache', 'cache'));
  next[5].originalText = 'history store';
  next[4].x = 900; // the store is dragged out
  const said = changes(was, look(next, next[8]));
  assert.match(said, /- new: diamond "cache"/);
  assert.match(said, /- gone: ellipse "weather store"/);
  assert.match(
    said,
    /- changed: arrow from .* to ellipse "weather store" is now .* to ellipse "history store"/
  );
  const moved = structuredClone(all);
  Object.assign(moved[2], { x: 310, version: 2 });
  assert.match(changes(was, look(moved, moved[8])), /moved or drawn differently/);
});

// ---------- two into one ----------
test('a merged canvas is pasted clear of what is there, in a frame, with its regions renamed on a clash', () => {
  const into = drawing();
  const { elements, names } = paste(drawing(), into, 'Radar');
  assert.deepEqual(names, ['forecast flow 2']);
  assert.deepEqual(elements.slice(0, into.length), into); // what was there is as it was
  assert.equal(new Set(ids(elements)).size, elements.length);
  const came = elements.slice(into.length);
  assert.ok(Math.min(...came.map((e) => e.x)) > 480); // right of the loop, the furthest thing there
  const frame = came.at(-1)!;
  assert.equal(frame.name, 'From Radar');
  assert.ok(came.slice(0, -1).every((e) => e.frameId === frame.id));
  // the arrows still join their own things, not those of the canvas they came to
  const r = regionsIn(came)[0];
  assert.equal(nameOf(r), 'forecast flow 2');
  assert.deepEqual(Object.values(look(elements, r).things), [
    'box "forecast API"',
    'ellipse "weather store"',
    'arrow from box "forecast API" to ellipse "weather store"',
  ]);
  const api = came.find((e) => e.type === 'rectangle' && e.x > 1000)!;
  assert.notEqual(api.id, 'api');
});
test('a name that is taken gets a number, and a number of its own gets the next', () => {
  assert.equal(free('flow', ['Flow']), 'flow 2');
  assert.equal(free('region 1', ['region 1', 'region 2']), 'region 3');
  assert.equal(free('phase 1', ['phase 1']), 'phase 1 2');
});
test('pasting a pasted canvas on keeps one frame around it all, and an empty one adds nothing', () => {
  const once = paste(drawing(), [], 'Radar').elements;
  const twice = paste(once, drawing(), 'Tiles').elements;
  assert.deepEqual(
    twice.filter((e) => e.type === 'frame').map((e) => e.name),
    ['From Tiles']
  );
  assert.ok(twice.some((e) => e.text === 'From Radar'));
  const into = drawing();
  assert.equal(paste([], into, 'x').elements, into);
});

// ---------- on disk ----------
const root = (t: TestContext) => {
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-canvas-'));
  t.after(() => fs.rmSync(main, { recursive: true, force: true }));
  return { main, of: (id: string) => path.join(main, '.lemux', 'canvas', id) };
};
const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');
const dropped = (id: string) => ({
  id,
  mimeType: 'image/png',
  dataURL: `data:image/png;base64,${PNG.toString('base64')}`,
});
test('a drawing is kept with its pictures as files, and one no longer shown goes', (t) => {
  const { of } = root(t);
  const pic = el('p', 'image', 0, 0, { fileId: 'pic1' });
  assert.equal(keep(of('a'), [...drawing(), pic], [dropped('pic1')]).rev, 1);
  const file = path.join(of('a'), 'files', 'pic1.png');
  assert.deepEqual(fs.readFileSync(file), PNG);
  assert.equal(JSON.stringify(sceneIn(of('a'))).includes('base64'), false);
  assert.equal(keep(of('a'), [...drawing(), pic], []).rev, 2);
  assert.ok(fs.existsSync(file));
  keep(of('a'), drawing(), []);
  assert.equal(fs.existsSync(file), false);
  // back by an undo: its file is asked for
  keep(of('a'), [...drawing(), pic], []);
  assert.deepEqual(stateOf(of('a')).lost, ['pic1']);
  keep(of('a'), [...drawing(), pic], [dropped('pic1')]);
  assert.deepEqual(stateOf(of('a')).lost, []);
});
test('a picture’s id and kind cannot name a file elsewhere', (t) => {
  const { main, of } = root(t);
  keep(of('a'), drawing(), [dropped('../../out'), { ...dropped('x'), mimeType: '../sh' }]);
  assert.deepEqual(Object.keys(sceneIn(of('a')).files), []);
  assert.equal(picture(of('a'), '../../../out', 'd', PNG), false);
  assert.deepEqual(fs.readdirSync(main), ['.lemux']);
});
test('a region’s picture is asked for until it is made, and again once the drawing changes', (t) => {
  const { of } = root(t);
  keep(of('a'), drawing(), []);
  const draw = () => stateOf(of('a')).draw;
  assert.deepEqual(
    draw().map((d) => d.key),
    ['r', 'whole']
  );
  for (const d of draw()) assert.ok(picture(of('a'), d.key, d.digest, PNG));
  assert.deepEqual(draw(), []);
  const next = drawing();
  next[0].version = 2; // the phone, outside the region
  keep(of('a'), next, []);
  assert.deepEqual(
    draw().map((d) => d.key),
    ['whole']
  );
  for (const d of draw()) picture(of('a'), d.key, d.digest, PNG);
  Object.assign(next[8], { version: 2, customData: { region: 'the core' } }); // its name is on the whole one
  keep(of('a'), next, []);
  assert.deepEqual(
    draw().map((d) => d.key),
    ['whole']
  );
  keep(of('a'), next.slice(0, -1), []); // the region is deleted
  assert.equal(fs.existsSync(path.join(of('a'), 'regions', 'r.png')), false);
});
test('merging moves the drawing, its pictures and its regions', (t) => {
  const { main, of } = root(t);
  keep(of('a'), [...drawing(), el('p', 'image', 0, 400, { fileId: 'pic1' })], [dropped('pic1')]);
  picture(of('a'), 'r', 'd', PNG);
  keep(of('b'), drawing(), []);
  assert.deepEqual(pasteInto(of('a'), of('b'), 'Radar'), ['forecast flow 2']);
  assert.ok(fs.existsSync(path.join(of('b'), 'files', 'pic1.png')));
  const [, two] = regionNames(main, 'b');
  assert.ok(fs.existsSync(path.join(of('b'), 'regions', `${two.what}.png`)));
  assert.deepEqual(pasteInto(of('none'), of('b'), 'x'), []);
});

// ---------- its names in a message ----------
test('a region is named by its name, and [canvas] is a name only where there is a canvas', () => {
  const all: Alias[] = [];
  assert.equal(
    aliasFor(all, { kind: 'region', what: 'r', name: 'forecast flow' }),
    '[region: forecast flow]'
  );
  const text = 'build [region: forecast flow] from [canvas]';
  assert.deepEqual(
    aliasesIn(text, all).known.map((a) => a.what),
    ['r']
  );
  assert.deepEqual(aliasesIn(text, all).broken, []);
  assert.equal(aliasFor(all, { kind: 'canvas', what: 'canvas', name: 'canvas' }), '[canvas]');
  assert.equal(aliasFor(all, { kind: 'canvas', what: 'canvas', name: 'canvas' }), '[canvas]');
  assert.equal(all.length, 2);
  assert.deepEqual(aliasesIn(text, all).known.length, 2);
  assert.deepEqual(aliasesIn('see [region: nothing]', all).broken, ['[region: nothing]']);
});
test('cc is told how to read a region, under its name now; a deleted one is gone; a parent’s is found', (t) => {
  const { main, of } = root(t);
  keep(of('a'), drawing(), []);
  assert.match(canvasSaid(main, 'a', [], 'r'), /workshop canvas "forecast flow"/);
  const next = drawing();
  next[8].customData = { region: 'the core' };
  keep(of('a'), next, []);
  assert.match(canvasSaid(main, 'a', [], 'r'), /workshop canvas "the core"/);
  assert.equal(canvasSaid(main, 'quest', [], 'r'), '');
  assert.match(canvasSaid(main, 'quest', ['a'], 'r'), /the core/);
  keep(of('a'), next.slice(0, -1), []);
  assert.equal(canvasSaid(main, 'a', [], 'r'), '');
  assert.equal(hasCanvas(main, 'quest'), false);
});
