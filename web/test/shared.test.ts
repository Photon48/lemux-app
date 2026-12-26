import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noRoom, sharedIn } from '../server/parts/shared.js';

const dir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-shared-')));
const put = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
test('Shared: what is in it, and a name that is taken', () => {
  const d = dir();
  assert.deepEqual(sharedIn(d), []);
  assert.equal(noRoom(d, 'Motor.pdf'), '');
  put(path.join(d, 'shared_files', 'Motor.pdf'));
  put(path.join(d, 'shared_files', 'logs', 'flight.csv'));
  put(path.join(d, 'shared_files', '.DS_Store'));
  assert.deepEqual(
    sharedIn(d).map((f) => f.name),
    ['logs/flight.csv', 'Motor.pdf']
  );
  assert.equal(noRoom(d, 'Motor.pdf'), 'Motor.pdf is already in Shared');
  assert.equal(noRoom(d, 'motor.PDF'), 'motor.PDF is already in Shared');
  assert.equal(noRoom(d, 'flight.csv'), 'flight.csv is already in Shared');
  assert.ok(noRoom(d, '../out.txt'));
  assert.ok(noRoom(d, '.hidden'));
});
