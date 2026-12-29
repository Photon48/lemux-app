import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ending } from '../server/transcript.js';

// Records in the order the CLI writes them.
const user = (content: unknown, more = {}) => ({ type: 'user', message: { role: 'user', content }, ...more });
const cc = (stop_reason: string | null, text = 'done') => ({
  type: 'assistant',
  message: { role: 'assistant', stop_reason, content: [{ type: 'text', text }] },
});
const system = (subtype: string, content = '') => ({ type: 'system', subtype, content });
const note = (text: string) => user(text, { isMeta: true });
const open = (...recs: object[]) =>
  ending(
    recs
      .map((r) => JSON.stringify({ parentUuid: null, timestamp: '2026-12-16T13:00:00.000Z', ...r }))
      .join('\n')
  ).open;

const asked = user('draw it again');
const context = [
  system('local_command', '<command-name>/context</command-name>'),
  system('local_command', '<local-command-stdout>Context usage</local-command-stdout>'),
  note('## Context Usage'),
];

test('a turn is open until cc ends it', () => {
  assert.equal(open(asked), true);
  assert.equal(open(asked, cc('tool_use')), true);
  assert.equal(open(asked, cc(null)), true);
  assert.equal(open(asked, cc('end_turn'), system('turn_duration')), false);
  assert.equal(open(asked, cc('tool_use'), user('[Request interrupted by user for tool use]')), false);
});

test('/context is not work', () => {
  assert.equal(open(asked, cc('end_turn'), ...context), false);
  assert.equal(open(asked, cc('end_turn'), note('## Context Usage')), false);
});

test('opening a session again after a command is not work', () => {
  assert.equal(open(asked, cc('end_turn'), ...context, cc('stop_sequence', 'No response requested.')), false);
});

test('a note in the middle of a turn leaves it open', () => {
  assert.equal(open(asked, note('[Image: original 1280x2909]')), true);
  assert.equal(open(asked, cc('tool_use'), note('[Image: original 1280x2909]')), true);
  assert.equal(
    open(user('<command-name>/dataviz</command-name>'), note('Base directory for this skill')),
    true
  );
  assert.equal(open(user('<command-name>/clear</command-name>')), false);
});

test('cc stopped at a question of its own until the person has answered', () => {
  const asks = (...recs: object[]) =>
    ending(recs.map((r) => JSON.stringify({ parentUuid: null, ...r })).join('\n')).asks;
  const use = (name: string) => ({
    type: 'assistant',
    message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', name }] },
  });
  assert.equal(asks(asked, use('AskUserQuestion')), true);
  assert.equal(asks(asked, use('Bash')), false);
  assert.equal(asks(asked, use('AskUserQuestion'), user([{ type: 'tool_result', content: 'yes' }])), false);
});
