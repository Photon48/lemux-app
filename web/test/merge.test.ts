import { test } from 'node:test';
import assert from 'node:assert/strict';
import { above, askedIn, draftAfter, fold, heard, refusal } from '../server/parts/merge.js';

const row = (id: string, more = {}) => ({
  ...{ id, title: `Session ${id}`, state: 'idle', file: `/t/${id}.jsonl` },
  ...more,
});
const rows = [row('P'), row('Q', { parent: 'P' }), row('QQ', { parent: 'Q' }), row('X')];

test('a side quest goes into its parent, and two at the same level into each other', () => {
  assert.equal(refusal(rows, 'Q', 'P'), '');
  assert.equal(refusal(rows, 'X', 'P'), '');
  assert.equal(refusal(rows, 'P', 'X'), '');
});

test('a session does not go into its own side quest, however deep', () => {
  assert.match(
    refusal(rows, 'P', 'Q'),
    /"Session Q" is a side quest of "Session P"\. Merge it the other way round/
  );
  assert.match(refusal(rows, 'P', 'QQ'), /the other way round/);
  assert.equal(above(rows, 'P', 'QQ'), true);
  assert.equal(above(rows, 'QQ', 'P'), false);
});

test('refused in words: itself, gone, at work, empty', () => {
  assert.match(refusal(rows, 'X', 'X'), /into itself/);
  assert.match(refusal(rows, 'X', 'nope'), /gone/);
  assert.match(refusal([row('A', { state: 'busy' }), row('B')], 'A', 'B'), /"Session A" is still working/);
  assert.match(refusal([row('A'), row('B', { state: 'busy' })], 'A', 'B'), /"Session B" is still working/);
  assert.match(refusal([row('A', { file: '' }), row('B')], 'A', 'B'), /nothing in it yet/);
});

test("the fold: A leaves the list, its side quests are B's, and B may be deleted without it", () => {
  const s = {
    folded: { old: 'A' },
    parent: { A: 'B', q: 'A', q2: 'A0', other: 'X' },
    replaced: { A0: 'A' },
    marks: { A: 'words', q: 'more words' },
    continues: { X: 'A', B: 'A' },
    archived: ['A', 'X'],
  };
  fold(s, 'A', 'B');
  assert.deepEqual(s.folded, { old: 'A', A: 'B' });
  assert.deepEqual(s.parent, { q: 'B', q2: 'B', other: 'X' });
  assert.deepEqual(s.marks, { q: 'more words' });
  assert.deepEqual(s.continues, { X: 'B' });
  assert.deepEqual(s.archived, ['X']);
});

test('the question B ends with, or none', () => {
  assert.equal(askedIn('All fits.\n\nASK: nothing'), '');
  assert.equal(askedIn('All fits.\n**ASK: nothing.**'), '');
  assert.equal(askedIn('ok\nASK: Which port did you settle on?'), 'Which port did you settle on?');
  assert.equal(askedIn('no last line at all'), '');
});

test('what is typed and not sent is known from the keys', () => {
  assert.equal(draftAfter('', 'hel'), 'hel');
  assert.equal(draftAfter('hel', '\x7f\x7fi'), 'hi');
  assert.equal(draftAfter('hi', '\r'), '');
  assert.equal(draftAfter('one\\', '\r'), 'one\n');
  assert.equal(draftAfter('a ', '\x1b[200~two\rlines\x1b[201~'), 'a two\nlines');
  assert.equal(draftAfter('keep', '\x1b[<0;10;5M\x1b[A\x1b[I\x1b[?1;2c'), 'keep');
  assert.equal(draftAfter('gone', '\x03'), '');
});

test("a turn of B: all its own words, not a subagent's, and what went wrong", () => {
  const say = (text: string, parent: string | null = null) => ({
    ...{ type: 'assistant', parent_tool_use_id: parent },
    message: { content: [{ type: 'text', text }] },
  });
  const out = (...all: object[]) => all.map((m) => JSON.stringify(m)).join('\n');
  const ok = { type: 'result', is_error: false, result: 'last' };
  const whole = out(say('first'), say('aside', 't1'), say('last'), ok);
  assert.deepEqual(heard(whole), { said: 'first\nlast', ended: true, wrong: '' });
  assert.equal(heard(out(say('first'))).ended, false);
  assert.equal(heard(out({ type: 'result', is_error: true, result: 'no credit' })).wrong, 'no credit');
});
