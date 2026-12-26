import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  begin,
  bring,
  filesIn,
  gesture,
  headOf,
  numbersIn,
  seen,
  slug,
  type Shelf,
  widgetNames,
  widgetSaid,
} from '../server/parts/widgets.js';
import { aliasesIn, aliasFor, type Alias } from '../server/parts/aliases.js';

type W = { name: string; sets: Record<string, unknown>; uses: string[] };
type Needs = Record<string, string[]>;
const { frameDoc, hangsOn, linked } = (await import(
  new URL('../app/parts/widget-frame.js', import.meta.url).href
)) as {
  frameDoc: (o: { html: string; sets: object; numbers: object; formulas: string }) => string;
  hangsOn: (w: W, key: string, needs: Needs) => boolean;
  linked: (a: W, b: W, needs: Needs) => boolean;
};

const inBar = (s: Shelf) =>
  Object.keys(s)
    .filter((n) => !s[n].away)
    .sort((a, b) => s[b].at - s[a].at);
const file = (name: string, m = 1) => ({ name, m });
const four = ['a', 'b', 'c', 'd'].map((n, i) => file(n, i + 1));

// ---------- what is in the bar ----------
test('the three latest are in the bar, and a fourth clears the oldest', () => {
  const s: Shelf = {};
  seen(s, four.slice(0, 3));
  assert.deepEqual(inBar(s), ['c', 'b', 'a']);
  seen(s, four);
  assert.deepEqual(inBar(s), ['d', 'c', 'b']);
  assert.equal(s.a.away, true); // cleared, not forgotten
});
test('a kept widget stays, and does not count toward the three', () => {
  const s: Shelf = {};
  seen(s, four.slice(0, 3));
  gesture(s, 'keep', 'a');
  seen(s, [...four, file('e', 9)]);
  assert.deepEqual(inBar(s), ['e', 'd', 'c', 'a']);
  gesture(s, 'unkeep', 'a'); // back in its place by age, which is past the third
  assert.deepEqual(inBar(s), ['e', 'd', 'c']);
});
test('clearing all leaves the kept ones; clearing one clears a kept one too', () => {
  const s: Shelf = {};
  seen(s, four.slice(0, 3));
  gesture(s, 'keep', 'b');
  gesture(s, 'clear-all');
  assert.deepEqual(inBar(s), ['b']);
  gesture(s, 'clear', 'b');
  assert.deepEqual(inBar(s), []);
});
test('one opened again is the newest and not kept', () => {
  const s: Shelf = {};
  seen(s, four);
  gesture(s, 'open', 'a');
  assert.deepEqual(inBar(s), ['a', 'd', 'c']);
  assert.equal(s.a.kept, undefined);
});
test('a changed widget is the newest again, also from cleared; one whose file went is gone', () => {
  const s: Shelf = {};
  seen(s, four);
  seen(s, [file('a', 50), ...four.slice(1)]);
  assert.deepEqual(inBar(s), ['a', 'd', 'c']);
  seen(s, [file('a', 50)]);
  assert.deepEqual(Object.keys(s), ['a']);
});
test('a gesture on a widget that is not there does nothing', () => {
  assert.equal(gesture({}, 'keep', 'a'), false);
  assert.equal(gesture({}, 'open', 'constructor'), false);
});

// ---------- a widget's file ----------
const block = (v: unknown) => `<script type="application/json" id="widget">${JSON.stringify(v)}</script>`;
test('a widget says its title, what it sets and what it uses', () => {
  assert.deepEqual(
    headOf(block({ title: 'Flight [time]\n', sets: { battery: 90 }, uses: ['weight', 3] }), 'x'),
    {
      title: 'Flight time',
      sets: { battery: 90 },
      uses: ['weight'],
    }
  );
});
test('one without its block, or with a broken one, has its file’s name and says what is wrong', () => {
  const bare = headOf('<p>hi</p>', 'flight-time');
  assert.equal(bare.title, 'Flight time');
  assert.match(bare.error ?? '', /JSON block/);
  assert.match(headOf('<script id="widget">{oops</script>', 'x').error ?? '', /cannot be read/);
  assert.match(headOf(block([1]), 'x').error ?? '', /not an object/);
});
test('a title makes a file name', () => {
  assert.equal(slug('Lift against weight!'), 'lift-against-weight');
  assert.equal(slug('Größe / Maß'), 'gro-e-ma');
  assert.equal(slug('翼'), 'widget');
  assert.equal(slug('../../etc'), 'etc');
});

const dir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-widgets-')));
const put = (d: string, name: string, text: string) => fs.writeFileSync(path.join(d, name), text);
test('a number has its first value until something sets it, and is never set back', () => {
  const d = dir();
  put(d, 'a.html', block({ sets: { battery: 90, arm: 200 } }));
  begin(d);
  assert.deepEqual(numbersIn(d).numbers, { battery: 90, arm: 200 });
  put(d, 'numbers.json', '{"battery":150}');
  begin(d);
  assert.deepEqual(numbersIn(d).numbers, { battery: 150, arm: 200 });
  put(d, 'numbers.json', '{oops'); // cc's to mend, not to write over
  begin(d);
  assert.equal(fs.readFileSync(path.join(d, 'numbers.json'), 'utf8'), '{oops');
  assert.match(numbersIn(d).error ?? '', /not a JSON object/);
});
test('a link to a file elsewhere is no widget', () => {
  const d = dir();
  put(d, 'secret.txt', 'x');
  fs.symlinkSync(path.join(d, 'secret.txt'), path.join(d, 'a.html'));
  assert.deepEqual(filesIn(d), []);
});
test('merged: the widgets come along cleared, and what both have stays as it was', () => {
  const [from, into] = [dir(), dir()];
  put(from, 'a.html', block({ title: 'A' }));
  put(from, 'numbers.json', '{"battery":1,"arm":2}');
  put(from, 'formulas.js', 'formulas({ w: () => 1 })');
  put(into, 'a.html', block({ title: 'Other A' }));
  put(into, 'numbers.json', '{"battery":9}');
  put(into, 'formulas.js', 'formulas({ w: () => 2 })');
  const s: Shelf = { a: { at: 1, m: 1 } };
  bring(from, into, s);
  assert.deepEqual(inBar(s), ['a']);
  assert.equal(s['a-2'].away, true);
  assert.deepEqual(numbersIn(into).numbers, { battery: 9, arm: 2 });
  assert.match(fs.readFileSync(path.join(into, 'formulas.js'), 'utf8'), /=> 1 [\s\S]*=> 2 /);
  // the record knows the file it copied: it does not come back as a new one
  const at = s['a-2'].at;
  seen(
    s,
    filesIn(into).map((f) => (f.name === 'a' ? { ...f, m: 1 } : f))
  );
  assert.equal(s['a-2'].at, at);
});

// ---------- the frame ----------
test('the frame has no network, and a widget’s text cannot end the scripts before it', () => {
  const doc = frameDoc({
    html: '<b>x</b>',
    sets: {},
    numbers: { a: '</script><script>bad()' },
    formulas: 'formulas({ a: () => "</script>" })',
  });
  assert.match(doc, /default-src 'none'/);
  assert.doesNotMatch(doc, /connect-src|form-action|https?:/);
  assert.equal(doc.split('</script>').length - 1, 2); // ours, and nothing else's
});

// the frame's own code, run without a browser
function frame(numbers: object, sets: object, formulas: string, widget: string) {
  const said: Record<string, unknown>[] = [];
  const doc = frameDoc({ html: '', sets, numbers, formulas });
  const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const on: Record<string, ((e: unknown) => void)[]> = {};
  const listen = (what: string, fn: (e: unknown) => void) => void (on[what] ??= []).push(fn);
  const parent = {
    postMessage: (m: { widget: Record<string, unknown> }) =>
      said.push(JSON.parse(JSON.stringify(m.widget)) as Record<string, unknown>),
  };
  const world: Record<string, unknown> = {
    addEventListener: listen,
    parent,
    document: { addEventListener: listen, body: { getBoundingClientRect: () => ({ height: 10 }) } },
    ResizeObserver: class {
      observe() {}
    },
    out: [],
  };
  world.window = world;
  vm.createContext(world);
  for (const s of [...scripts, widget]) vm.runInContext(s, world);
  on.DOMContentLoaded.forEach((fn) => fn({}));
  const hear = (changed: object, source: unknown = parent) =>
    on.message.forEach((fn) => fn({ source, data: { numbers: changed } }));
  return { said, hear, out: () => JSON.parse(JSON.stringify(world.out)) as unknown[] };
}
const WEIGHT = 'formulas({ weight: (n) => 1000 + 5 * n.battery, lift: (n) => n.thrust / n.weight })';
test('a widget reads worked-out numbers, draws again when one changes, and tells what it sets', () => {
  const f = frame(
    { battery: 90, thrust: 1450 },
    { battery: 90 },
    WEIGHT,
    'widget.on(() => out.push(widget.get("weight"), widget.get("lift"))); widget.set("battery", 100)'
  );
  assert.deepEqual(f.out(), [1450, 1, 1500, 1450 / 1500]);
  assert.ok(f.said.some((m) => m.set === 'battery' && m.value === 100));
  f.hear({ battery: 200 });
  assert.equal(f.out().at(-2), 2000);
  f.hear({ battery: 0 }, {}); // not from the page
  assert.equal(f.out().at(-2), 2000);
  const needs = f.said.filter((m) => m.needs).at(-1)?.needs as Needs;
  assert.deepEqual(needs.weight, ['battery']);
  assert.deepEqual([...needs.lift].sort(), ['battery', 'thrust', 'weight']);
});
test('a widget cannot set what it did not name, nor a worked-out number; a formula cannot need itself', () => {
  const set = (k: string) => () => frame({}, { battery: 1 }, WEIGHT, `widget.set("${k}", 1)`);
  assert.throws(set('arm'), /Add arm to "sets"/);
  assert.throws(set('weight'), /worked out/);
  const round = frame(
    {},
    {},
    'formulas({ a: (n) => n.b, b: (n) => n.a })',
    'widget.on(() => widget.get("a"))'
  );
  assert.match(JSON.stringify(round.said), /needs a itself/);
});
test('widgets are linked when one sets a number the other shows, also through a formula', () => {
  const needs = { weight: ['battery'] };
  const flight = { name: 'flight', sets: { battery: 90 }, uses: [] };
  const lift = { name: 'lift', sets: { thrust: 1 }, uses: ['weight'] };
  const spin = { name: 'spin', sets: { turn: 1 }, uses: [] };
  assert.equal(linked(flight, lift, needs), true);
  assert.equal(linked(lift, flight, needs), true);
  assert.equal(linked(flight, spin, needs), false);
  assert.equal(linked(flight, flight, needs), false);
  assert.equal(hangsOn(lift, 'battery', needs), true);
  assert.equal(hangsOn(lift, 'battery', {}), false);
});

// ---------- in a message ----------
test('a widget in a message is known by its short name and its whole title, with its numbers', () => {
  const main = dir();
  const d = path.join(main, '.lemux', 'widgets', 'S');
  fs.mkdirSync(d, { recursive: true });
  const title = 'How gear ratios trade speed for torque';
  put(d, 'gears.html', block({ title, sets: { teeth: 12 }, uses: ['ratio'] }));
  put(d, 'numbers.json', '{"teeth":20,"other":1}');
  const [w] = widgetNames(main, 'S');
  assert.deepEqual(w, { what: 'gears', title, alias: `[widget: ${title}]` });
  const all: Alias[] = [];
  const short = aliasFor(all, { kind: 'widget', what: w.what, name: w.title });
  assert.equal(short, '[widget: How gear ratios trade speed f…]');
  const whole = { alias: w.alias, kind: 'widget' as const, what: w.what };
  const { known, broken } = aliasesIn(`${short} and ${w.alias} and [widget: Nope]`, [...all, whole]);
  assert.deepEqual(
    known.map((a) => a.what),
    ['gears', 'gears']
  );
  assert.deepEqual(broken, ['[widget: Nope]']);
  assert.equal(widgetSaid(main, 'S', 'gears'), `${path.join(d, 'gears.html')} (now teeth = 20)`);
  assert.equal(widgetSaid(main, 'S', 'gone'), '');
});
