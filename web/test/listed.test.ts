import { test } from 'node:test';
import assert from 'node:assert/strict';

type S = {
  id: string;
  title: string;
  mtime: number;
  looked?: number;
  turn?: boolean;
  live?: boolean;
  state?: string;
  archived?: boolean;
};
const { isListed, byDay, found, age, specTitle, ending } = (await import(
  new URL('../app/parts/listed.js', import.meta.url).href
)) as {
  isListed: (s: S, o?: { cur?: string; now?: number }) => boolean;
  byDay: (all: S[], now?: number) => [string, S[]][];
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

const HOUR = 1 / 24;

test('the list has what is worked on: open, at work, waiting, or used in the last 2 hours', () => {
  assert.equal(isListed(s('a', HOUR), { now }), true);
  assert.equal(isListed(s('a', 3 * HOUR), { now }), false);
  assert.equal(isListed(s('a', 40), { now, cur: 'a' }), true);
  assert.equal(isListed(s('a', 1, { state: 'busy' }), { now }), true);
  assert.equal(isListed(s('a', 1, { turn: true }), { now }), true);
  assert.equal(isListed(s('a', 40, { looked: now - 36e5 }), { now }), true);
  assert.equal(isListed(s('a', 1, { live: true }), { now }), false, 'its CLI being up is not work');
});

test('an archived session is an old one, until it is opened again', () => {
  const old = s('a', HOUR, { archived: true });
  assert.equal(isListed(old, { now }), false);
  assert.equal(isListed(old, { now, cur: 'a' }), true);
  assert.equal(isListed({ ...old, looked: now }, { now }), true);
});

test('Older goes by day, newest first, 30 days back', () => {
  const all = [s('old', 31), s('c', 4), s('a', 3 * HOUR), s('b2', 1.2), s('b', 1), s('last', 30)];
  assert.deepEqual(
    byDay(all, now).map(([day, ss]) => [day, ss.map((x) => x.id)]),
    [
      ['Earlier today', ['a']],
      ['Yesterday', ['b', 'b2']],
      ['4 days ago', ['c']],
      ['30 days ago', ['last']],
    ]
  );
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
