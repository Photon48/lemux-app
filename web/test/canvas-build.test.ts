// The canvas's editor is built, and what is built is committed (web/app/excalidraw), so that
// installing lemux builds nothing. This says when somebody changed the source and did not build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');
const { sourceHash, colors } = (await import(path.join(ROOT, 'excalidraw', 'source.mjs'))) as {
  sourceHash: () => string;
  colors: Record<'light' | 'dark', Record<string, string>>;
};
const built = (file: string) => fs.readFileSync(path.join(ROOT, 'web', 'app', 'excalidraw', file), 'utf8');

test('the canvas is built from the source beside it', () => {
  assert.equal(
    built('built-from.txt').trim(),
    sourceHash(),
    'excalidraw/ or the colours in web/app/style.css changed: run npm install && npm run build in excalidraw/'
  );
});
test('it has lemux’s own colours in it, and no address to fetch anything from', () => {
  const css = built('canvas.css');
  for (const theme of [colors.light, colors.dark])
    for (const name of ['bg', 'panel', 'ink', 'accent'])
      assert.match(css, new RegExp(`--${name}: ?${theme[name]}`), name);
  assert.doesNotMatch(css, /url\(["']?https?:/);
  assert.doesNotMatch(built('canvas.js'), /esm\.sh|unpkg\.com|fonts\.googleapis\.com/);
});
