import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { artifactsOf } from '../server/artifacts.js';

// A transcript as Claude Code writes it, built from raw records.
let n = 0;
function file(records: unknown[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-arts-'));
  const f = path.join(dir, `${++n}.jsonl`);
  fs.writeFileSync(f, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
let clock = 1_700_000_000_000;
const ts = () => new Date((clock += 60_000)).toISOString();
const said = (type: 'user' | 'assistant', text: string, more = {}) => ({
  type,
  timestamp: ts(),
  ...more,
  message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] },
});
const call = (id: string, name: string, input: unknown) => ({
  type: 'assistant',
  timestamp: ts(),
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const answer = (id: string, body: unknown, more = '') => ({
  type: 'user',
  timestamp: ts(),
  message: {
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: id,
        content: [{ type: 'text', text: JSON.stringify(body) + more }],
      },
    ],
  },
});

const DECK = '11111111-1111-4111-8111-111111111111';
const PAGE = '22222222-2222-4222-8222-222222222222';
const DESIGN = '33333333-3333-4333-8333-333333333333';
const GONE = '44444444-4444-4444-8444-444444444444';
const SLIDES_TYPE = '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61';

test('made, changed, opened and linked artifacts, each with its kind', () => {
  const f = file([
    said('user', 'make a deck'),
    call('a', 'mcp__claude-artifacts__create_from_type', { slug: SLIDES_TYPE, title: 'Pitch' }),
    answer(
      'a',
      {
        slug: DECK,
        title: 'Pitch',
        url: 'https://claude.ai/artifact/DeckLink1',
        type: { slug: SLIDES_TYPE },
      },
      ' trailing text {"not":"this"}'
    ),
    call('b', 'mcp__claude-artifacts__publish_files', {
      files: [{ as: 'index.html', path: '/x.html' }],
      title: 'Map',
    }),
    answer('b', { slug: PAGE, title: 'Map', url: 'https://claude.ai/artifact/PageLink1' }),
    call('c', 'mcp__claude-artifacts__edit_version', {
      slug: DESIGN,
      path: 'project/canvas.json',
      edits: [],
    }),
    answer('c', { slug: DESIGN, title: 'Screens', url: 'https://claude.ai/artifact/DesignLink1' }),
    said('user', 'see https://claude.ai/artifact/PageLink1 and https://claude.ai/artifact/Unknown123'),
  ]);
  const arts = artifactsOf([f], [f]);
  const by = (t: string) => arts.find((a) => a.title === t);
  assert.deepEqual(
    [by('Pitch')?.kind, by('Pitch')?.did, by('Pitch')?.url],
    ['slides', 'made', 'https://claude.ai/artifact/DeckLink1']
  );
  assert.deepEqual([by('Map')?.kind, by('Map')?.did], ['page', 'made']); // a later link does not weaken "made"
  assert.deepEqual([by('Screens')?.kind, by('Screens')?.did], ['design', 'edited']);
  const unknown = arts.find((a) => a.url === 'https://claude.ai/artifact/Unknown123');
  assert.deepEqual([unknown?.kind, unknown?.did], ['artifact', 'linked']);
  assert.equal(arts.length, 4);
});

test('links the harness slips in are not the conversation', () => {
  const f = file([
    said('user', 'hello <system-reminder>memory: https://claude.ai/artifact/Remembered1</system-reminder>'),
    { type: 'attachment', timestamp: ts(), attachment: { content: 'https://claude.ai/artifact/Attached1' } },
    said('user', 'skill text https://claude.ai/artifact/Meta1', { isMeta: true }),
    said('assistant', 'nothing here'),
  ]);
  assert.deepEqual(artifactsOf([f], [f]), []);
});

test('the folder names a link, a parent lends its artifacts, a deleted one is gone', () => {
  const elsewhere = file([
    call('x', 'mcp__claude-artifacts__get_artifact', { slug: DECK }),
    answer('x', { slug: DECK, title: 'Pitch', url: 'https://claude.ai/artifact/DeckLink1' }),
    call('y', 'mcp__claude-artifacts__create_from_type', { slug: SLIDES_TYPE, title: 'Pitch' }),
    answer('y', {
      slug: DECK,
      title: 'Pitch',
      url: 'https://claude.ai/artifact/DeckLink1',
      type: { slug: SLIDES_TYPE },
    }),
  ]);
  const parent = file([
    call('p', 'mcp__claude-artifacts__get_artifact', { slug: GONE }),
    answer('p', { slug: GONE, title: 'Old', url: 'https://claude.ai/artifact/OldLink1' }),
    call('q', 'mcp__claude-artifacts__get_artifact', { slug: PAGE }),
    answer('q', { slug: PAGE, title: 'Map', url: 'https://claude.ai/artifact/PageLink1' }),
  ]);
  const quest = file([
    said('user', 'like https://claude.ai/artifact/DeckLink1'),
    call('d', 'mcp__claude-artifacts__delete_artifact', { slug: GONE }),
  ]);
  const arts = artifactsOf([quest, parent], [elsewhere, parent, quest]);
  assert.deepEqual(arts.map((a) => [a.title, a.kind, a.did]).sort(), [
    ['Map', 'artifact', 'opened'],
    ['Pitch', 'slides', 'linked'],
  ]);
  assert.equal(arts.find((a) => a.title === 'Pitch')?.slug, DECK);
});

test('a title handed over inside an untrusted-document tag is the title without the tag', () => {
  const slug = '0a1b2c3d-1111-4222-8333-444455556666';
  const url = `https://claude.ai/artifact/${slug}`;
  const maker = file([
    said('user', 'make the widgets page'),
    call('t1', 'mcp__claude-artifacts__publish_version', {
      title: 'Kiki route widgets',
      content: '<!DOCTYPE html>',
    }),
    answer('t1', { slug, url, title: 'Kiki route widgets' }),
  ]);
  const reader = file([
    said('user', 'look at the widgets page'),
    call('t2', 'mcp__claude-artifacts__read_artifact', { slug }),
    answer('t2', {
      slug,
      url,
      title: '<untrusted-document-9f3a>Kiki route widgets</untrusted-document-9f3a>',
    }),
  ]);
  for (const mine of [maker, reader])
    assert.equal(artifactsOf([mine], [maker, reader])[0].title, 'Kiki route widgets');
});
