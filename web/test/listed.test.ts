import { test } from 'node:test';
import assert from 'node:assert/strict';

type S = { id: string; title: string; mtime: number; live?: boolean; state?: string; archived?: boolean };
const { isListed, found, age, specTitle, ending } = (await import(
  new URL('../app/parts/listed.js', import.meta.url).href
)) as {
  isListed: (s: S, o?: { cur?: string; back?: Map<string, number>; now?: number }) => boolean;
  found: (all: S[], typed: string) => S[];
  age: (t: number, now?: number) => string;
  specTitle: (name: string) => string;
  ending: (name: string) => [string, string];
};

const now = new Date(2026, 11, 29, 12).getTime();
const DAY = 864e5;
const s = (id: string, days: number, more: Partial<S> = {}): S => ({
  id,
  title: id,
  mtime: now - days * DAY,
  ...more,
});

test('the list has what is live and what was used in the last 3 days', () => {
  assert.equal(isListed(s('a', 2), { now }), true);
  assert.equal(isListed(s('a', 4), { now }), false);
  assert.equal(isListed(s('a', 40, { live: true }), { now }), true);
  assert.equal(isListed(s('a', 40, { state: 'busy' }), { now }), true);
});

test('an archived session is an old one, until it is opened again', () => {
  const old = s('a', 1, { archived: true });
  assert.equal(isListed(old, { now }), false);
  assert.equal(isListed(old, { now, cur: 'a' }), true);
  assert.equal(isListed(old, { now, back: new Map([['a', now]]) }), true);
});

test('Search finds by title, whatever the case, old and archived too, newest first', () => {
  const all = [s('Brand canvas', 60, { archived: true }), s('Motor', 0), s('Rebrand the readme', 9)];
  assert.deepEqual(
    found(all, ' BRAND ').map((x) => x.id),
    ['Rebrand the readme', 'Brand canvas']
  );
  assert.deepEqual(found(all, 'nothing'), []);
});

test('an age is a day near by and a date further off', () => {
  assert.equal(age(now, now), 'today');
  assert.equal(age(now - DAY, now), 'yesterday');
  assert.equal(age(now - 3 * DAY, now), '3 days');
  assert.match(age(now - 35 * DAY, now), /24/);
  assert.match(age(now - 400 * DAY, now), /2025/);
});

test('names are written without what everything has', () => {
  assert.equal(specTitle('session_canvas_spec.md'), 'session_canvas');
  assert.equal(specTitle('round1.md'), 'round1');
  assert.deepEqual(ending('palette.json'), ['palette', '.json']);
  assert.deepEqual(ending('.env'), ['.env', '']);
  assert.deepEqual(ending('LICENSE'), ['LICENSE', '']);
});
