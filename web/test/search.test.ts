import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../server/parts/search-context.js';
import { answerIn, type There } from '../server/parts/search.js';

// ---------- records written by hand ----------
let n = 0;
const user = (text: string, more: Partial<C.Rec> = {}): C.Rec => ({
  type: 'user',
  uuid: `u${++n}`,
  parentUuid: `u${n - 1}`,
  sessionId: 'old',
  message: { content: text },
  ...more,
});
const reply = (
  id: string,
  sent: [number, number, number],
  content: unknown = [{ type: 'text', text: 'ok' }]
) =>
  ({
    type: 'assistant',
    uuid: `u${++n}`,
    parentUuid: `u${n - 1}`,
    sessionId: 'old',
    message: {
      id,
      content,
      usage: {
        input_tokens: sent[0],
        cache_creation_input_tokens: sent[1],
        cache_read_input_tokens: sent[2],
      },
    },
  }) satisfies C.Rec;
const result = () => user('', { message: { content: [{ type: 'tool_result', content: 'x' }] } });

void test('a turn starts as full as its first request, one message id counted once', () => {
  const added = [
    user('q'),
    reply('m0', [0, 0, 0]), // an old turn's, zeroed by tinify
    reply('m1', [2, 100, 4000]),
    reply('m1', [2, 120, 4000]), // the same request, written again
    result(),
    reply('m2', [2, 900, 4100]),
  ];
  assert.deepEqual(C.startOf(added), { start: 4122, cached: 4000 });
  assert.equal(C.startOf([user('q')]), undefined);
});

void test('a turn is what was asked and everything up to the next question', () => {
  const all = [user('note', { isMeta: true }), user('one'), reply('a', [1, 1, 1]), result(), user('two')];
  assert.deepEqual(
    C.turnsOf(all).map((t) => t.length),
    [3, 1]
  );
});

void test('after a trim the first record is the person’s, with nothing before it', () => {
  const all = [
    ...['one', 'two', 'three'].flatMap((q) => [user(q), reply(q, [0, 0, 0])]),
    { type: 'ai-title', aiTitle: 't', sessionId: 'old' } as C.Rec,
  ];
  const kept = C.lastTurns(all, 2, 'new');
  assert.equal(kept[0].type, 'user');
  assert.equal(kept[0].parentUuid, null);
  assert.equal(C.textOf(kept[0]), 'two');
  assert.deepEqual(
    kept.slice(1, 4).map((r) => r.parentUuid),
    kept.slice(0, 3).map((r) => r.uuid)
  );
  assert.ok(kept.every((r) => r.sessionId === 'new'));
  assert.equal(kept.length, 5);
});

// ---------- the numbers ----------
const run = (starts: number[], asked = 'q', from = C.nothing()) => {
  let memory = from;
  const steps = starts.map((s) => {
    const r = C.afterTurn(memory, s, asked, 'answer');
    memory = r.memory;
    return r;
  });
  return { memory, steps, last: steps[steps.length - 1] };
};

void test('growth is a turn’s own start less the one before; the first is measured from the fixed part', () => {
  const { memory } = run([5100, 5400, 6000], 'x'.repeat(300));
  assert.equal(memory.base, 5000);
  assert.deepEqual(
    memory.turns.map((t) => t.growth),
    [100, 300, 600]
  );
});

void test('nothing is dropped at 80,000; above it the oldest go until 60,000', () => {
  const starts = Array.from({ length: 19 }, (_, i) => 8000 + i * 4000); // the last starts at 80,000
  const even = run(starts);
  assert.equal(even.last.drop, 0);
  const over = run([84_000], 'q', even.memory);
  // 24,000 to go: the first turn added next to nothing, and six more 4,000 each
  assert.equal(over.last.drop, 7);
  assert.equal(over.memory.turns.length, 13);
  assert.ok(over.memory.level <= C.LOW && over.memory.level > C.LOW - 4000);
  assert.equal(over.memory.trimmed, 20);
  assert.deepEqual(over.last.alarms, []);
  // the next turn is measured from what was left, not from before the trim
  const next = run([over.memory.level + 500], 'q', over.memory);
  assert.equal(next.memory.turns.at(-1)?.growth, 500);
});

void test('the last six turns stay, and C says when they alone are too much', () => {
  const { last, memory } = run([5000, 18_000, 31_000, 44_000, 57_000, 70_000, 83_000]);
  assert.equal(memory.turns.length, C.KEEP);
  assert.equal(last.drop, 1);
  assert.ok(last.alarms.some((a) => a.why === 'C'));
});

void test('A: a trim fewer than eight turns after the last', () => {
  const memory = run(Array.from({ length: 20 }, (_, i) => 8000 + i * 4000)).memory;
  const at = memory.trimmed!;
  const again = (more: number) => {
    const left = C.HIGH - memory.level;
    return run(
      Array.from(
        { length: more },
        (_, i) => memory.level + Math.round((left * (i + 1)) / more) + (i + 1 === more ? 1 : 0)
      ),
      'q',
      memory
    );
  };
  const soon = again(C.SOON - 1);
  assert.equal(soon.memory.trimmed, at + C.SOON - 1);
  assert.deepEqual(
    soon.last.alarms.map((a) => a.why),
    ['A']
  );
  assert.deepEqual(again(C.SOON).last.alarms, []);
});

void test('B names the turn whose text it was: the question, or the answer before it', () => {
  const quiet = C.afterTurn(C.nothing(), 5000, 'q', 'a').memory;
  const byQuestion = C.afterTurn(quiet, 10_001, 'long '.repeat(4000), 'a');
  assert.deepEqual(
    byQuestion.alarms.map((a) => [a.why, a.turn, a.big.by]),
    [['B', 2, 'question']]
  );
  const wordy = C.afterTurn(C.nothing(), 5000, 'q', 'long '.repeat(4000), 'what was shown').memory;
  const byAnswer = C.afterTurn(wordy, 10_001, 'q', 'a').alarms;
  assert.deepEqual(
    byAnswer.map((a) => [a.why, a.turn, a.big.by, a.big.text]),
    [['B', 1, 'answer', 'what was shown']]
  );
  assert.deepEqual(C.afterTurn(quiet, 10_000, 'q', 'a').alarms, []); // 5,000 exactly is not over
});

void test('D: the fixed part alone is too big; and no notice shows a number', () => {
  assert.deepEqual(run([30_000]).last.alarms, []);
  const { alarms } = run([30_002]).last;
  assert.ok(alarms.some((a) => a.why === 'D'));
  for (const why of ['A', 'B', 'C', 'D'] as const) {
    const said = C.inWords([{ ...alarms[0], why }]);
    assert.ok(said && !/\d|token/i.test(said), said);
  }
  assert.equal(C.inWords([]), '');
});

// ---------- the answer ----------
const S = '11111111-1111-4111-8111-111111111111';
const there: There = {
  sessions: new Map([
    [S, 'Flight controller'],
    ['22222222-2222-4222-8222-222222222222', 'Motor ESC'],
  ]),
  specs: new Map([['altitude-hold.md', 'altitude-hold.md']]),
  artifacts: new Map([['art-key-1', 'PID tuning chart']]),
  files: new Map([['motor.pdf', 'motor.pdf']]),
};
void test('only what is there is lit, whatever was written', () => {
  const a = answerIn(
    'Here it is:\n```json\n' +
      JSON.stringify({
        sessions: [S, 'motor esc', '99999999-9999'],
        specs: 'altitude-hold.md',
        artifacts: ['PID tuning chart', 7, null],
        files: ['gone.pdf'],
        line: `**It** is in ${S}.`,
      }) +
      '\n```',
    there
  );
  assert.deepEqual(a, {
    sessions: [S, '22222222-2222-4222-8222-222222222222'],
    specs: ['altitude-hold.md'],
    artifacts: ['art-key-1'],
    files: [],
    line: 'It is in Flight controller.',
  });
});
void test('pointing at nothing is an answer, and so is a reply that is not JSON', () => {
  const none = { sessions: [], specs: [], artifacts: [], files: [] };
  assert.deepEqual(answerIn('{"sessions":[],"line":"No session did that."}', there), {
    ...none,
    line: 'No session did that.',
  });
  assert.deepEqual(answerIn('I could {not} say.', there), { ...none, line: 'I could {not} say.' });
  assert.deepEqual(answerIn('', there), { ...none, line: 'Nothing found.' });
});
void test('an id from before a compact or a merge points at the session it is now', () => {
  const now = (id: string) => (id === 'old-session-id' ? S : id);
  assert.deepEqual(answerIn('{"sessions":["old-session-id"]}', there, now).sessions, [S]);
});
