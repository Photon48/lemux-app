// What is on a session's canvas, in words: which things are inside a region, what an arrow joins,
// and what changed since cc last looked. A region is a loop the person drew, itself one of the
// drawing's elements; what is inside it is worked out here each time, from where things are now.
import crypto from 'node:crypto';

type Point = [number, number];
type Bound = { elementId?: string } | null;
// an element of the drawing, in Excalidraw's own format: what is read of it here
export type El = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
  points?: Point[];
  text?: string;
  originalText?: string;
  containerId?: string | null;
  frameId?: string | null;
  fileId?: string | null;
  name?: string | null;
  groupIds?: string[];
  boundElements?: { id: string; type: string }[] | null;
  startBinding?: Bound;
  endBinding?: Bound;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  customData?: Record<string, unknown>;
  [key: string]: unknown;
};

// ---------- where things are ----------
// The box around an element as it is drawn. A line's points can lie on any side of its x and y.
function box(e: El): { left: number; top: number; right: number; bottom: number } {
  const p = e.points?.length ? e.points : undefined;
  const [xs, ys] = p
    ? [p.map((q) => q[0]), p.map((q) => q[1])]
    : [
        [0, e.width],
        [0, e.height],
      ];
  const [l, r] = [e.x + Math.min(...xs), e.x + Math.max(...xs)];
  const [t, b] = [e.y + Math.min(...ys), e.y + Math.max(...ys)];
  const [cx, cy, w, h] = [(l + r) / 2, (t + b) / 2, r - l, b - t];
  const [cos, sin] = [Math.abs(Math.cos(e.angle ?? 0)), Math.abs(Math.sin(e.angle ?? 0))];
  const [hw, hh] = [(w * cos + h * sin) / 2, (w * sin + h * cos) / 2];
  return { left: cx - hw, top: cy - hh, right: cx + hw, bottom: cy + hh };
}
// turning a thing leaves its centre where it is
const centre = (e: El): Point => {
  const b = box(e);
  return [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
};

// ---------- regions ----------
export const nameOf = (e: El): string | undefined =>
  !e.isDeleted && typeof e.customData?.region === 'string' ? e.customData.region : undefined;
export const regionsIn = (all: El[]) => all.filter((e) => nameOf(e) !== undefined);

function holds(region: El, [px, py]: Point): boolean {
  const loop = region.points ?? [];
  // the loop is drawn turned; the point is turned back instead
  const [cx, cy] = centre(region);
  const [cos, sin] = [Math.cos(-(region.angle ?? 0)), Math.sin(-(region.angle ?? 0))];
  const x = cx + (px - cx) * cos - (py - cy) * sin - region.x;
  const y = cy + (px - cx) * sin + (py - cy) * cos - region.y;
  let hit = false;
  for (let i = 0, k = loop.length - 1; i < loop.length; k = i++) {
    const [[ax, ay], [bx, by]] = [loop[i], loop[k]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
// The things inside a region, or on the whole canvas: those whose centre is. A label goes with
// what it labels, and a region is not a thing on the canvas but a way to point at some.
export function inside(all: El[], region?: El): El[] {
  const here = all.filter((e) => !e.isDeleted);
  const ids = new Set(
    here
      .filter((e) => !labelled(e, here) && nameOf(e) === undefined && (!region || holds(region, centre(e))))
      .map((e) => e.id)
  );
  return here.filter((e) => ids.has(e.id) || ids.has(labelled(e, here)?.id ?? ''));
}
const labelled = (e: El, all: El[]) =>
  e.type === 'text' && e.containerId ? all.find((x) => x.id === e.containerId) : undefined;
// Changes when what is drawn there does: a picture made for one digest is right while it stands.
export const digest = (things: El[]) =>
  crypto
    .createHash('sha1')
    .update(things.map((e) => `${e.id}:${e.version ?? 0}:${e.versionNonce ?? 0}`).join('\n'))
    .digest('hex')
    .slice(0, 16);

// ---------- in words ----------
const KINDS: Record<string, string> = {
  rectangle: 'box',
  stickynote: 'sticky note',
  freedraw: 'freehand drawing',
  image: 'picture',
  magicframe: 'frame',
  embeddable: 'link',
};
const kind = (e: El) => KINDS[e.type] ?? e.type;
const LONG = 400;
const quote = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return JSON.stringify(one.length > LONG ? `${one.slice(0, LONG - 1)}…` : one);
};
const textOf = (e: El) => e.originalText || e.text || '';
function said(e: El, all: El[]): string {
  if (e.type === 'text') return textOf(e);
  if (e.type === 'frame' || e.type === 'magicframe') return e.name ?? '';
  return all
    .filter((x) => !x.isDeleted && x.type === 'text' && x.containerId === e.id)
    .map(textOf)
    .join(' ');
}
const called = (e: El, all: El[]) => {
  const text = said(e, all);
  return text.trim() ? `${kind(e)} ${quote(text)}` : `${kind(e)} with no text`;
};
// one thing in one line; `pictures`: the file a picture on the canvas is kept in
export function line(e: El, all: El[], pictures: (fileId: string) => string = () => ''): string {
  if (e.type === 'arrow' || (e.type === 'line' && (e.startBinding || e.endBinding))) {
    const end = (b: Bound | undefined) => {
      const to = b?.elementId && all.find((x) => !x.isDeleted && x.id === b.elementId);
      return to ? called(to, all) : 'nothing';
    };
    const [from, to] = [end(e.startBinding), end(e.endBinding)];
    const label = said(e, all);
    const joins =
      e.startArrowhead && e.endArrowhead
        ? `two-way arrow between ${from} and ${to}`
        : e.endArrowhead
          ? `arrow from ${from} to ${to}`
          : e.startArrowhead
            ? `arrow from ${to} to ${from}`
            : `line between ${from} and ${to}`;
    return `${joins}${label.trim() ? `, labelled ${quote(label)}` : ''}`;
  }
  const text = said(e, all);
  const file = e.type === 'image' && e.fileId ? pictures(e.fileId) : '';
  const words = text.trim() ? ` ${quote(text)}` : '';
  return `${kind(e)}${words}${file ? `: ${file}` : ''}`;
}
export type Seen = { digest: string; things: Record<string, string> };
export function look(all: El[], region?: El, pictures?: (fileId: string) => string): Seen {
  const things = inside(all, region);
  return {
    digest: digest(things),
    things: Object.fromEntries(
      things.filter((e) => !labelled(e, all)).map((e) => [e.id, line(e, all, pictures)])
    ),
  };
}
// what is different from the last time cc looked; nothing on a first look
export function changes(was: Seen | undefined, now: Seen): string {
  if (!was) return '';
  if (was.digest === now.digest) return 'Nothing changed since you last read it.';
  const has = (s: Seen, id: string) => Object.hasOwn(s.things, id);
  const out = [
    ...Object.keys(now.things).flatMap((id) =>
      !has(was, id)
        ? [`- new: ${now.things[id]}`]
        : was.things[id] !== now.things[id]
          ? [`- changed: ${was.things[id]} is now ${now.things[id]}`]
          : []
    ),
    ...Object.keys(was.things).flatMap((id) => (has(now, id) ? [] : [`- gone: ${was.things[id]}`])),
  ];
  return out.length
    ? `Since you last read it:\n${out.join('\n')}`
    : 'Since you last read it, things were moved or drawn differently; the list is the same.';
}

// ---------- two canvases into one ----------
const GAP = 240;
const AROUND = 40;
const bounds = (all: El[]) => {
  const b = all.map(box);
  return {
    left: Math.min(...b.map((x) => x.left)),
    top: Math.min(...b.map((x) => x.top)),
    right: Math.max(...b.map((x) => x.right)),
    bottom: Math.max(...b.map((x) => x.bottom)),
  };
};
export function free(name: string, taken: Iterable<string>): string {
  const all = new Set([...taken].map((t) => t.toLowerCase()));
  // one that was never named, "region 1", takes the next number and not a second one
  const base = /^region \d+$/i.test(name) ? 'region' : name;
  let out = name;
  for (let n = 2; all.has(out.toLowerCase()); n++) out = `${base} ${n}`;
  return out;
}
// What is on one canvas, pasted onto another to the right of everything there, in a frame that
// says where it came from. `ids`: what each thing is called there, where that is not what it was.
export function paste(from: El[], into: El[], title: string) {
  const come = from.filter((e) => !e.isDeleted);
  const stay = into.filter((e) => !e.isDeleted);
  if (!come.length) return { elements: into, names: [], ids: {} as Record<string, string> };
  const theirs = bounds(come);
  const ours = stay.length ? bounds(stay) : undefined;
  const dx = ours ? ours.right + GAP - theirs.left : 0;
  const dy = ours ? ours.top - theirs.top : 0;
  const had = new Set(into.map((e) => e.id));
  const ids: Record<string, string> = {};
  for (const e of come) if (had.has(e.id)) ids[e.id] = crypto.randomUUID();
  const now = (id: string) => ids[id] ?? id;
  const bound = (b: Bound | undefined) => (b?.elementId ? { ...b, elementId: now(b.elementId) } : b);
  const frame = crypto.randomUUID();
  const taken = regionsIn(stay).map((e) => nameOf(e)!);
  const names: string[] = [];
  const moved = come.map((e): El => {
    const region = nameOf(e);
    const name = region === undefined ? '' : free(region, [...taken, ...names]);
    if (name) names.push(name);
    const out: El = {
      ...e,
      id: now(e.id),
      x: e.x + dx,
      y: e.y + dy,
      index: null, // its place among the others is given when the canvas is opened
      frameId: frame,
      version: (e.version ?? 1) + 1,
      ...(e.containerId ? { containerId: now(e.containerId) } : {}),
      ...(e.boundElements ? { boundElements: e.boundElements.map((b) => ({ ...b, id: now(b.id) })) } : {}),
      ...(e.startBinding ? { startBinding: bound(e.startBinding) } : {}),
      ...(e.endBinding ? { endBinding: bound(e.endBinding) } : {}),
      ...(name ? { customData: { ...e.customData, region: name } } : {}),
    };
    // a frame holds no frame: one that comes along is a box with its name, so all of it moves as one
    return e.type === 'frame' || e.type === 'magicframe' ? { ...out, ...plain(e) } : out;
  });
  // the names of the frames that became boxes, written above them
  const titles = come.flatMap((e): El[] =>
    e.type === 'frame' && e.name
      ? [
          {
            id: crypto.randomUUID(),
            type: 'text',
            x: e.x + dx,
            y: e.y + dy - 24,
            width: e.name.length * 8,
            height: 20,
            text: e.name,
            originalText: e.name,
            fontSize: 16,
            strokeColor: '#5b6b7a',
            frameId: frame,
            version: 1,
          },
        ]
      : []
  );
  const b = bounds([...moved, ...titles]);
  return {
    elements: [
      ...into,
      ...moved,
      ...titles,
      {
        id: frame,
        type: 'frame',
        name: `From ${title}`,
        x: b.left - AROUND,
        y: b.top - AROUND,
        width: b.right - b.left + 2 * AROUND,
        height: b.bottom - b.top + 2 * AROUND,
        version: 1,
      },
    ],
    names,
    ids,
  };
}
const plain = (e: El) => ({
  type: 'rectangle',
  name: undefined,
  strokeColor: '#5b6b7a',
  backgroundColor: 'transparent',
  strokeStyle: 'dashed',
  strokeWidth: 1,
  roughness: 0,
  seed: e.seed ?? 1,
});
