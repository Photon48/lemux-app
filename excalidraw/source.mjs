// What a build is made from: this folder's source, and lemux's colours in web/app/style.css.
// It needs nothing installed, so that web/'s tests can ask whether the built files are of it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));

const styles = fs.readFileSync(path.join(HERE, '..', 'web', 'app', 'style.css'), 'utf8');
const [day, night] = [...styles.matchAll(/:root \{([^}]*)\}/g)].map(([, body]) =>
  Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
);
export const colors = { light: day, dark: { ...day, ...night } };

export function sourceHash() {
  const hash = crypto.createHash('sha256').update(JSON.stringify(colors));
  const add = (at) => {
    const file = path.join(HERE, at);
    if (fs.statSync(file).isDirectory()) {
      for (const name of fs.readdirSync(file).sort()) if (name !== '.DS_Store') add(path.posix.join(at, name));
    } else hash.update(`\n${at}\n`).update(fs.readFileSync(file));
  };
  for (const at of ['build.mjs', 'lemux', 'package-lock.json', 'package.json', 'packages']) add(at);
  return hash.digest('hex');
}
