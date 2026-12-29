import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOf, moved, promptFor, type Aside } from '../server/parts/asides.js';

test('the question says which words it is about, and an empty one asks for more', () => {
  assert.match(promptFor('PID loop', 'what is this?'), /^Re “PID loop”: what is this\?\n/);
  assert.match(promptFor('PID loop', ''), /^Re “PID loop”: tell me more about this\.\n/);
});

test('an answer, or why there is none', () => {
  const said = (r: object) => JSON.stringify({ type: 'result', ...r });
  assert.deepEqual(answerOf(said({ result: ' It holds. ' }), ''), { answer: 'It holds.' });
  assert.deepEqual(answerOf(`[${said({ result: 'It holds.' })}]`, ''), { answer: 'It holds.' });
  assert.deepEqual(answerOf(said({ result: 'no credit', is_error: true }), ''), { failed: 'no credit' });
  assert.deepEqual(answerOf('', 'not logged in\nmore'), { failed: 'not logged in' });
  assert.deepEqual(answerOf('', ''), { failed: 'cc gave no answer' });
});

test('the cards go with their session when a copy takes its place', () => {
  const of = (parent: string) => ({ parent }) as Aside;
  const all = { x: of('A'), y: of('B') };
  moved(all, 'A', 'A2');
  assert.deepEqual([all.x.parent, all.y.parent], ['A2', 'B']);
});
