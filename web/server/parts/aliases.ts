// Aliases: the short names typed into the prompt for what the person brings in,
// such as [image 1] or [spec: frame layout]. Each session has its own, kept in
// app.json. When a message is sent, cc is told what the ones in it stand for,
// looked up at that moment: a spec changes folder with its status.
import fs from 'node:fs';
import path from 'node:path';

// ---------- the kinds ----------
// One entry for each kind of thing: the name it goes by, from what it is called. Images have
// none: they are counted. A new kind is one more entry here, and in app.ts how it is found.
const file = (name: string) => path.basename(name);
const KINDS = {
  image: undefined,
  session: (name: string) => name,
  spec: (name: string) =>
    file(name)
      .replace(/\.md$/i, '')
      .replace(/_spec$/i, '')
      .replaceAll('_', ' '),
  file,
  folder: file,
  artifact: (name: string) => name,
  widget: (name: string) => name,
  region: (name: string) => name,
  canvas: undefined, // a session has one, so it is [canvas] and nothing more
};
export type Kind = keyof typeof KINDS;
// what: which thing it is, in a way that lasts: a path, a spec's name, a session's or an artifact's id
export type Alias = { alias: string; kind: Kind; what: string };
export type Thing = { kind: Kind; what: string; name: string };

// ---------- naming ----------
export const CANVAS = '[canvas]';
const LONGEST = 30;
export function short(name: string): string {
  const plain = name
    .normalize('NFC')
    .replace(/[[\]]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ') // it is typed into a terminal: no line break, no control key
    .trim();
  const letters = [...plain];
  if (letters.length <= LONGEST) return plain || 'untitled';
  return `${letters
    .slice(0, LONGEST - 1)
    .join('')
    .trimEnd()}…`;
}
// The alias of a thing brought into a session, added to the session's when it is new there.
// `same`: whether two of one kind are the same thing, where that is more than being called the same.
export function aliasFor(all: Alias[], thing: Thing, same = (a: string, b: string) => a === b): string {
  const had = all.find((a) => a.kind === thing.kind && same(a.what, thing.what));
  if (had) {
    had.what = thing.what;
    return had.alias;
  }
  if (thing.kind === 'canvas') {
    all.push({ alias: CANVAS, kind: 'canvas', what: thing.what });
    return CANVAS;
  }
  const naming = KINDS[thing.kind];
  const name = naming && short(naming(thing.name));
  const nth = (n: number) =>
    name ? `[${thing.kind}: ${name}${n > 1 ? ` ${n}` : ''}]` : `[${thing.kind} ${n}]`;
  let n = 1;
  while (all.some((a) => a.alias === nth(n))) n++;
  all.push({ alias: nth(n), kind: thing.kind, what: thing.what });
  return nth(n);
}

// ---------- in a message ----------
// Anything shaped like an alias, one that lost its closing bracket included. Other text in
// brackets is not: [Image #1] is the CLI's own, [image](…) and [file](…) are links.
const named = Object.entries(KINDS).flatMap(([kind, naming]) => (naming ? [kind] : []));
const counted = Object.keys(KINDS).filter((kind) => !named.includes(kind) && kind !== 'canvas');
const SHAPED = new RegExp(
  `\\[(?:(?:${named.join('|')})\\s*:|(?:${counted.join('|')})(?:\\s*\\d|\\s+(?=\\])))[^\\[\\]\\n]*\\]?`,
  'g'
);
const SAID = 60; // one with no closing bracket runs to the end of its line
export function aliasesIn(message: string, all: Alias[]): { known: Alias[]; broken: string[] } {
  const known = new Set<Alias>();
  const broken = new Set<string>();
  // a plain word in brackets: it is a name only where there is a canvas
  const canvas = all.find((x) => x.alias === CANVAS);
  if (canvas && message.includes(CANVAS)) known.add(canvas);
  for (const [said] of message.normalize('NFC').matchAll(SHAPED)) {
    const a = all.find((x) => x.alias === said);
    if (a) known.add(a);
    else broken.add(said.length > SAID ? `${said.slice(0, SAID - 1).trimEnd()}…` : said.trimEnd());
  }
  return { known: [...known], broken: [...broken] };
}
// what cc is told beside the message; `find`: where the thing is now, nothing when it is gone
export function explained(known: Alias[], broken: string[], find: (a: Alias) => string): string {
  if (!known.length && !broken.length) return '';
  return [
    'What the names in this message stand for:',
    ...known.map((a) => {
      const at = find(a);
      return at
        ? `- ${a.alias} = ${at}`
        : `- ${a.alias} stands for something that is gone: it was deleted or moved. Tell the person.`;
    }),
    ...broken.map(
      (b) =>
        `- ${b} stands for nothing: no such name was brought in. Do not guess. Ask the person what they meant.`
    ),
  ].join('\n');
}

// ---------- files ----------
const IMAGE = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?)$/i;
const unnumbered = (name: string) => name.replace(/^\d+-/, '');
// a file or folder by its path; nothing when it is not there. `uploads`: where files the page
// sent are kept, with a number in front of the name
export function fileThing(at: string, uploads: string): Thing | undefined {
  const st = fs.statSync(at, { throwIfNoEntry: false });
  if (!st) return undefined;
  const name = path.dirname(at) === uploads ? unnumbered(path.basename(at)) : at;
  return { kind: st.isDirectory() ? 'folder' : IMAGE.test(at) ? 'image' : 'file', what: at, name };
}
// a file the page sent before, with the same name and the same in it: it is not kept twice
export function sentBefore(uploads: string, name: string, data: Buffer): string | undefined {
  if (!fs.existsSync(uploads)) return undefined;
  return fs
    .readdirSync(uploads)
    .filter((n) => n !== name && unnumbered(n) === name)
    .map((n) => path.join(uploads, n))
    .find((f) => fs.statSync(f).size === data.length && fs.readFileSync(f).equals(data));
}
