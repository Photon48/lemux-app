// The claude.ai artifacts a session has to do with: the ones cc made, changed or
// opened with the artifacts tools or the Docs connector, and the links said in
// the conversation. Read straight from the transcripts, so it works the same
// for sessions run in the terminal and in the page.
//
// An artifact's own record never says what kind it is. Its kind is learned from
// whatever shows it: create_from_type names the type, the file a typed
// artifact keeps its content in names it too (project/deck.json is a deck),
// a database is a Data page, the Docs connector writes docs, and a page
// published as index.html is a plain page. The folder's other transcripts are
// read for titles and kinds too: a session that only links to a deck should
// still show it as the deck it is.
import fs from 'node:fs';

export type Kind =
  | 'page'
  | 'slides'
  | 'design'
  | 'design-system'
  | 'data'
  | 'docs'
  | 'sheets'
  | 'whiteboard'
  | 'widget'
  | 'science'
  | 'artifact';
export type Did = 'made' | 'edited' | 'opened' | 'linked';
export type Art = { slug?: string; url?: string; title?: string; kind: Kind; did: Did; at: number };

// the types claude.ai offers, by slug
const TYPES: Record<string, Kind> = {
  '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61': 'slides',
  'bcd2878f-a88d-4094-a616-8e39d8a5fd8a': 'design',
  '23336be2-ea67-47fa-abc1-ead8c645a326': 'design-system',
  '7dfcf06e-b15d-4b48-aeaf-1d6edfc6d7a0': 'data',
  'c8f0b311-af6a-4d22-a07b-61eb818fc35d': 'docs',
  'c8d96734-5e32-4d19-8f44-7bfb7f01b7e0': 'sheets',
  'b4ef24ed-f310-48cd-8ab3-011fe096f376': 'whiteboard',
  '6a620ad4-b9b6-4c58-98c7-c1bfa392248f': 'widget',
  '382f30af-4c26-475f-b2d0-3eec98d41737': 'widget',
  'f0b3f98f-cf67-4c1c-b500-270efdb2765a': 'science',
};
// the file a typed artifact keeps its content in
const KEPT_IN: [RegExp, Kind][] = [
  [/^project\/canvas\.json$/, 'design'],
  [/^project\/deck\.json$/, 'slides'],
  [/^project\/design-system\.json$/, 'design-system'],
  [/^project\/science-file\.json$/, 'science'],
  [/^(widget\.(js|json)|preview\.json)$/, 'widget'],
];
const keptIn = (file: unknown): Kind | undefined =>
  typeof file === 'string' ? KEPT_IN.find(([re]) => re.test(file))?.[1] : undefined;

// how sure a kind is: a named type beats a file it keeps, which beats a guess
const SURE = { guess: 1, file: 2, type: 3 } as const;
type Sure = keyof typeof SURE;
const RANK: Record<Did, number> = { linked: 0, opened: 1, edited: 2, made: 3 };

const LINK = /https?:\/\/claude\.ai\/(?:public\/)?artifacts?\/([A-Za-z0-9-]{8,64})/g;
const SLUG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const linkId = (url: string) => [...url.matchAll(LINK)][0]?.[1];

// what the tools are for: [what it does to the artifact, a kind it implies]
function what(tool: string, input: Record<string, unknown>): [Did, Kind?, Sure?] | null {
  const m = /^mcp__claude-artifacts__(\w+)$/.exec(tool);
  if (m) {
    const name = m[1];
    const files = Array.isArray(input.files) ? (input.files as { as?: unknown }[]) : [];
    const fileKind = files.map((f) => keptIn(f.as)).find(Boolean) ?? keptIn(input.path);
    const plain = files.some((f) => f.as === 'index.html');
    const fresh = typeof input.slug !== 'string';
    if (name === 'create_from_type') return ['made'];
    if (name === 'publish_version') return [fresh ? 'made' : 'edited', 'page', 'guess'];
    if (name === 'publish_files')
      return [
        fresh ? 'made' : 'edited',
        ...(fileKind ? [fileKind, 'file' as const] : plain ? (['page', 'guess'] as const) : []),
      ] as [Did, Kind?, Sure?];
    if (name === 'edit_version')
      return fileKind ? ['edited', fileKind, 'file'] : input.path ? ['edited'] : ['edited', 'page', 'guess'];
    if (name === 'read_artifact') return ['opened', 'page', 'guess'];
    if (/^db_(write|str_replace)$/.test(name)) return ['edited', 'data', 'file'];
    if (/^db_(get|list|query|rules_get)$/.test(name)) return ['opened', 'data', 'file'];
    if (
      /^(get_artifact|read_file|list_files|read_comments|read_all_comments|read_shared_artifact|reply_comment|reply_shared_comment|resolve_comment|copy_file|pin_artifact|watch)$/.test(
        name
      )
    )
      return ['opened'];
    return null; // the guide, the catalogue, the person's whole list: not about one artifact
  }
  if (/Claude_Docs__(batch|update|create|delete)$/.test(tool)) return ['edited', 'docs', 'guess'];
  if (/Claude_Docs__(read|query|export)$/.test(tool)) return ['opened', 'docs', 'guess'];
  return null;
}

// the first JSON object in a tool's answer (some answers carry more after it)
function firstJson(text: string): Record<string, unknown> | undefined {
  const at = text.indexOf('{');
  if (at < 0) return undefined;
  let depth = 0;
  let quoted = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        const j: unknown = JSON.parse(text.slice(at, i + 1));
        return j && typeof j === 'object' ? (j as Record<string, unknown>) : undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// ---------- one transcript ----------
type Known = { url?: string; title?: string; kind?: Kind; sure?: Sure; at: number };
type Use = { did: Did; at: number; kind?: Kind; sure?: Sure; url?: string };
type Read = {
  known: Map<string, Known>; // by slug: what the tools said about it
  ids: Map<string, string>; // a link's id → the slug
  uses: Map<string, Use>; // by slug, or by 'id:' + a link's id while the slug is not known
  gone: Map<string, number>; // deleted, by slug: when
  names: Map<string, string>; // a link's id → its title, from a list of the person's artifacts
};

type Rec = {
  type?: string;
  isMeta?: boolean;
  timestamp?: string;
  message?: { content?: unknown };
};
type Part = {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
};
const parts = (c: unknown): Part[] =>
  typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? (c as Part[]) : [];
const textIn = (c: unknown): string =>
  parts(c)
    .map((p) => (p.type === 'text' ? p.text || '' : ''))
    .join('\n');
// what the harness slips into a message is not the person speaking
const spoken = (s: string) => s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');

function better(old: { kind?: Kind; sure?: Sure } | undefined, kind?: Kind, sure?: Sure) {
  return !!kind && (!old?.kind || SURE[sure ?? 'guess'] > SURE[old.sure ?? 'guess']);
}
function note(map: Map<string, Use>, key: string, use: Use) {
  const old = map.get(key);
  map.set(key, {
    did: !old || RANK[use.did] > RANK[old.did] ? use.did : old.did,
    at: Math.max(use.at, old?.at ?? 0),
    url: old?.url || use.url,
    ...(better(old, use.kind, use.sure)
      ? { kind: use.kind, sure: use.sure }
      : { kind: old?.kind, sure: old?.sure }),
  });
}
const fresh = (): Read => ({
  known: new Map(),
  ids: new Map(),
  uses: new Map(),
  gone: new Map(),
  names: new Map(),
});
// Claude's own Artifact tool: it names an artifact by its link
const builtIn = (action: unknown): Did | null =>
  action === 'read' || action === 'view' ? 'opened' : action === 'list' ? null : 'edited';
// a list of the person's artifacts names many of them: learn the names, nothing was done to them
const LISTS = /^(mcp__claude-artifacts__list_artifacts|Artifact)$/;
const LISTED = /^- (?:\([^)]*\) )?(.+?) — (https:\/\/claude\.ai\/artifact\/[A-Za-z0-9-]+)/gm;
function listed(r: Read, j: Record<string, unknown> | undefined, text: string, at: number) {
  for (const v of Object.values(j ?? {}))
    if (Array.isArray(v))
      for (const e of v as Record<string, unknown>[])
        if (typeof e?.slug === 'string' && SLUG.test(e.slug) && typeof e.url === 'string')
          learn(r, e.slug, { url: e.url, title: typeof e.title === 'string' ? e.title : undefined, at });
  for (const m of text.matchAll(LISTED)) {
    const id = linkId(m[2]);
    if (id) r.names.set(id, plain(m[1]) ?? m[1]);
  }
}
// a link said somewhere: keyed by its id until a tool's answer ties it to a slug
const linked = (r: Read, url: string, use: Use) => {
  const id = linkId(url);
  if (id) note(r.uses, 'id:' + id, { ...use, url: url.replace(/[).,;]+$/, '') });
};
// A tool that reads an artifact hands its title inside a tag that marks it as
// someone else's words (<untrusted-document-…>). The title is what is inside.
const plain = (title?: string) => title?.replace(/<\/?untrusted-[\w-]*>?/g, '').trim() || undefined;
function learn(r: Read, slug: string, given: Known) {
  const k = { ...given, title: plain(given.title) };
  const old = r.known.get(slug);
  const newer = !old || k.at >= old.at;
  r.known.set(slug, {
    url: (newer && k.url) || old?.url || k.url,
    title: (newer && k.title) || old?.title || k.title,
    at: Math.max(k.at, old?.at ?? 0),
    ...(better(old, k.kind, k.sure) ? { kind: k.kind, sure: k.sure } : { kind: old?.kind, sure: old?.sure }),
  });
  const id = k.url && linkId(k.url);
  if (id) r.ids.set(id, slug);
}

const cache = new Map<string, { mtime: number; size: number; read: Read }>();

export function readFile(file: string): Read {
  const empty = fresh();
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return empty;
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.read;
  const r = empty;
  const calls = new Map<string, { name: string; input: Record<string, unknown>; at: number }>();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    // only the lines that can be about an artifact are worth parsing
    if (
      !line.includes('claude.ai/') &&
      !line.includes('claude-artifacts') &&
      !line.includes('Claude_Docs') &&
      !line.includes('"slug') &&
      !line.includes('"name":"Artifact"')
    )
      continue;
    let rec: Rec;
    try {
      rec = JSON.parse(line) as Rec;
    } catch {
      continue; // half-written
    }
    if ((rec.type !== 'user' && rec.type !== 'assistant') || rec.isMeta) continue;
    const at = Date.parse(rec.timestamp || '') || 0;
    for (const p of parts(rec.message?.content)) {
      if (p.type === 'tool_use' && p.id && p.name) {
        const input = p.input ?? {};
        const w = what(p.name, input);
        if (p.name.endsWith('__delete_artifact') && typeof input.slug === 'string')
          r.gone.set(input.slug, at);
        if (LISTS.test(p.name)) calls.set(p.id, { name: p.name, input, at });
        if (p.name === 'Artifact' && typeof input.url === 'string') {
          const did = builtIn(input.action);
          if (did) linked(r, input.url, { did, at });
        }
        if (!w) continue;
        calls.set(p.id, { name: p.name, input, at });
        const [did, kind, sure] = w;
        // the slug it names (create_from_type names the type, not an artifact; the connector names a link)
        const named = p.name.endsWith('create_from_type') || p.name.includes('Claude_Docs') ? '' : input.slug;
        if (typeof named === 'string' && SLUG.test(named)) note(r.uses, named, { did, at, kind, sure });
        else if (typeof named === 'string') linked(r, named, { did, at, kind, sure });
        if (p.name.includes('Claude_Docs'))
          for (const x of new Set([...JSON.stringify(input).matchAll(LINK)].map((m) => m[0])))
            linked(r, x, { did, at, kind, sure });
      } else if (p.type === 'tool_result' && p.tool_use_id && !p.is_error) {
        const call = calls.get(p.tool_use_id);
        if (!call) continue;
        const [did, kind, sure] = what(call.name, call.input) ?? ['opened'];
        const text = typeof p.content === 'string' ? p.content : textIn(p.content);
        const j = firstJson(text);
        if (LISTS.test(call.name)) {
          listed(r, j, text, call.at);
          continue;
        }
        const slug = typeof j?.slug === 'string' && SLUG.test(j.slug) ? j.slug : '';
        if (!slug) continue; // a file's text, or an answer about something else
        const typeSlug = (j?.type as { slug?: unknown } | undefined)?.slug;
        const typed = typeof typeSlug === 'string' ? TYPES[typeSlug] : undefined;
        const k: Known = {
          url: typeof j?.url === 'string' ? j.url : undefined,
          title: typeof j?.title === 'string' ? j.title : undefined,
          at: call.at,
          ...(typed ? { kind: typed, sure: 'type' as const } : kind ? { kind, sure } : {}),
        };
        learn(r, slug, k);
        // a call that made one names it only in its answer
        if (call.name.includes('claude-artifacts'))
          note(r.uses, slug, { did, at: call.at, kind: k.kind, sure: k.sure });
      } else if (p.type === 'text' && p.text) {
        // a link the person or cc wrote
        const said = rec.type === 'user' ? spoken(p.text) : p.text;
        for (const x of said.matchAll(LINK)) linked(r, x[0], { did: 'linked', at });
      }
    }
  }
  cache.set(file, { mtime: st.mtimeMs, size: st.size, read: r });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return r;
}

// ---------- a session ----------
// mine: the session's transcript and its parents'; folder: every transcript of
// the folder, for what the tools said about an artifact somewhere else.
// what every transcript of the folder says about artifacts, put together
function gather(files: Iterable<string>) {
  const all = fresh();
  for (const f of new Set(files)) {
    const r = readFile(f);
    for (const [slug, k] of r.known) learn(all, slug, k);
    for (const [slug, at] of r.gone) all.gone.set(slug, Math.max(at, all.gone.get(slug) ?? 0));
    for (const [id, title] of r.names) all.names.set(id, title);
  }
  return all;
}
function seen(all: ReturnType<typeof gather>, mine: string[]): Art[] {
  const uses = new Map<string, Use>();
  for (const f of new Set(mine))
    for (const [key, u] of readFile(f).uses) {
      const slug = key.startsWith('id:') ? all.ids.get(key.slice(3)) : key;
      note(uses, slug ?? key, u);
    }
  return [...uses]
    .filter(([key, u]) => !all.gone.has(key) || all.gone.get(key)! < u.at) // deleted since
    .map(([key, u]): Art => {
      const slug = key.startsWith('id:') ? undefined : key;
      const k = slug ? all.known.get(slug) : undefined;
      const kind = better(k, u.kind, u.sure) ? u.kind : k?.kind;
      return {
        ...(slug ? { slug } : {}),
        url: k?.url || u.url,
        title: k?.title || all.names.get(linkId(u.url ?? '') ?? ''),
        kind: kind ?? 'artifact',
        did: u.did,
        at: u.at,
      };
    })
    .filter((a) => a.url || a.title)
    .sort((a, b) => b.at - a.at);
}
export function artifactsOf(mine: string[], folder: string[]): Art[] {
  return seen(gather([...folder, ...mine]), mine);
}
// What an artifact is known by wherever it turns up: its slug, else the id in its link.
export const keyOf = (a: { slug?: string; url?: string }) => a.slug ?? linkId(a.url ?? '') ?? a.url ?? '';
// Every artifact of the folder, with what each session did to it. `sessions`
// gives each session's transcripts: its own and those of the copies it replaced.
export type Piece = Omit<Art, 'did'> & { key: string; by: Record<string, Did> };
export function artifactsAcross(sessions: Record<string, string[]>, folder: string[]): Piece[] {
  const all = gather([...folder, ...Object.values(sessions).flat()]);
  const pieces = new Map<string, Piece>();
  for (const [id, files] of Object.entries(sessions))
    for (const { did, ...a } of seen(all, files)) {
      const key = keyOf(a);
      if (!key) continue;
      const p = pieces.get(key) ?? { ...a, key, by: {} };
      p.at = Math.max(p.at, a.at);
      p.by[id] = did;
      pieces.set(key, p);
    }
  return [...pieces.values()].sort((a, b) => b.at - a.at);
}
// the artifacts a tool call is about: the slug it names, and for the Docs connector the links in it
export function namedIn(tool: string, input: Record<string, unknown>): string[] {
  if (/^mcp__claude-artifacts__/.test(tool))
    return typeof input.slug === 'string' && SLUG.test(input.slug) ? [input.slug] : [];
  if (!tool.includes('Claude_Docs')) return [];
  const text = JSON.stringify(input);
  return [...new Set([...text.matchAll(LINK)].map((m) => m[1]))];
}
export const isSlug = (s: string) => SLUG.test(s);
export const idInLink = linkId;
