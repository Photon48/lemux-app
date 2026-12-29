import { test } from 'node:test';
import assert from 'node:assert/strict';

type Words = { excerpt: string; before?: string; after?: string };
const { topFrom, wordsOf, findWords } = (await import(
  new URL('../app/parts/select.js', import.meta.url).href
)) as {
  topFrom: (
    kept: Map<number, { text: string }>,
    screen: string[],
    top: number,
    picked?: (n: number) => boolean
  ) => number | null;
  wordsOf: (lines: { part: string; full: string; from: number }[], width: number) => string;
  findWords: (text: string, w: Words) => { index: number; length: number } | null;
};

const kept = (...lines: string[]) => new Map(lines.map((text, n) => [n, { text }]));

test('the highlight goes with its lines when the screen is drawn again', () => {
  const was = kept('one line', 'two lines', 'three lines', 'four lines');
  assert.equal(topFrom(was, ['three lines', 'four lines', 'five lines'], 0), 2);
  assert.equal(topFrom(was, ['zero lines', 'one line', 'two lines'], 0), -1);
  assert.equal(topFrom(was, ['something', 'else'], 0), null);
});

test('lines that say the same are told apart by the ones around them', () => {
  const was = kept('same', 'first', 'same', 'second', 'same');
  assert.equal(topFrom(was, ['same', 'second', 'same'], 0), 2);
  assert.equal(
    topFrom(was, ['same'], 0, (n) => n === 4),
    4
  );
});

const whole = (...lines: string[]) => lines.map((full) => ({ part: full, full, from: 0 }));

test('a line broken because it was full is one line again; others stay apart', () => {
  assert.equal(
    wordsOf(whole('● It drifts because the hold', '  fights the wind.', '', '  A new paragraph.'), 32),
    'It drifts because the hold fights the wind.\n\nA new paragraph.'.replace(/^/, '● ')
  );
  assert.equal(wordsOf(whole('  short', '  lines'), 80), 'short\nlines');
  assert.equal(
    wordsOf(whole('  - one that is quite long here', '  - two'), 32),
    '- one that is quite long here\n- two'
  );
});

test('the words are found over a line break, and the same ones again', () => {
  const text = '  a loop here\n  and the PID\n  loop there\n';
  const at = (w: Words) => {
    const m = findWords(text, w);
    return m && text.slice(m.index, m.index + m.length);
  };
  assert.equal(at({ excerpt: 'PID loop' }), 'PID\n  loop');
  assert.equal(
    findWords(text, { excerpt: 'loop', before: 'the PID', after: 'there' })?.index,
    text.lastIndexOf('loop')
  );
  assert.equal(at({ excerpt: 'loop', before: 'no such', after: '' }), null);
  assert.equal(at({ excerpt: 'a loop here and the PID', before: 'gone' }), 'a loop here\n  and the PID');
});
