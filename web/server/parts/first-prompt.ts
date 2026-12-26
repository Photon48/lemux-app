// What a session was started with, read from its transcript.
import fs from 'node:fs';

export type Rec = {
  type: string;
  uuid?: string;
  parentUuid?: string | null;
  logicalParentUuid?: string | null;
  sessionId?: string;
  subtype?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { id?: string; content?: unknown };
} & Record<string, unknown>;

export function parse(text: string): Rec[] {
  const out: Rec[] = [];
  for (const line of text.split('\n')) {
    try {
      const v = JSON.parse(line) as Rec | null;
      if (v && typeof v.type === 'string') out.push(v);
    } catch {
      /* blank, or a half-written last line */
    }
  }
  return out;
}
export const read = (file: string): Rec[] => parse(fs.readFileSync(file, 'utf8'));

const lastAt = (recs: Rec[], is: (r: Rec) => boolean): number => {
  for (let i = recs.length - 1; i >= 0; i--) if (is(recs[i])) return i;
  return -1;
};
const lastOf = (recs: Rec[], is: (r: Rec) => boolean): Rec | undefined => recs[lastAt(recs, is)];

// The conversation: the newest leaf's ancestors, oldest first. Unlike
// transcript.ts chain() it also crosses a compaction (whose boundary record
// starts a new thread). The logicalParentUuid it names may never have been
// written, so then its compactMetadata says where the old thread ended.
export function chain(recs: Rec[]): Rec[] {
  const by = new Map(recs.flatMap((r) => (r.uuid ? [[r.uuid, r] as const] : [])));
  const inThread = (r: Rec) => !!r.uuid && !r.isSidechain;
  const above = (r: Rec): Rec | undefined => {
    if (r.parentUuid) return by.get(r.parentUuid);
    if (r.subtype !== 'compact_boundary') return undefined;
    const meta = r.compactMetadata as { preservedSegment?: { tailUuid?: string } } | undefined;
    return (
      by.get(r.logicalParentUuid ?? '') ??
      by.get(meta?.preservedSegment?.tailUuid ?? '') ??
      lastOf(recs.slice(0, recs.indexOf(r)), inThread)
    );
  };
  const leaf = lastOf(
    recs,
    (r) => inThread(r) && (r.type === 'user' || r.type === 'assistant' || r.subtype === 'local_command')
  );
  const out: Rec[] = [];
  const seen = new Set<string>();
  for (let cur = leaf; cur?.uuid && !seen.has(cur.uuid);) {
    seen.add(cur.uuid);
    out.push(cur);
    cur = above(cur);
  }
  out.reverse();
  // what hangs below the leaf (its closing hook summary, attachments) belongs to the last turn
  for (const r of recs) if (r.parentUuid && r.parentUuid === out.at(-1)?.uuid && inThread(r)) out.push(r);
  return out;
}

type Block = { type?: string; text?: string; id?: string; tool_use_id?: string; input?: unknown };
const blocks = (r: Rec): Block[] => (Array.isArray(r.message?.content) ? (r.message.content as Block[]) : []);
const words = (r: Rec): string => {
  const c = r.message?.content;
  if (typeof c === 'string') return c;
  return blocks(r)
    .map((b) => (b.type === 'text' ? b.text || '' : ''))
    .join('\n');
};
const isImage = (r: Rec) => blocks(r).some((b) => b.type === 'image');
const unreminded = (s: string) => s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();

// What the person sent: transcript.ts's rules with slash commands kept as turns
// of their own, less what the CLI itself files under "user".
export function startsTurn(r: Rec): boolean {
  if (r.type !== 'user' || r.isMeta || r.isSidechain || r.isCompactSummary) return false;
  if (r.origin?.kind === 'task-notification') return false;
  const s = unreminded(words(r));
  if (/^(<local-command-|<bash-std|\[Request interrupted by user)/.test(s)) return false;
  return !!s || isImage(r);
}

// Turns as slices of the chain. The notes the CLI writes just ahead of a slash
// command (isMeta, <local-command-caveat>) go with that command, and so does the
// compaction itself, which is filed ahead of the /compact that asked for it. One
// that came by itself, in the middle of a turn, stays in that turn.
const isCompaction = (r: Rec) => r.subtype === 'compact_boundary' || !!r.isCompactSummary;
export function turns(recs: Rec[]): Rec[][] {
  const out: Rec[][] = [];
  let notes: Rec[] = [];
  for (const r of chain(recs)) {
    if (startsTurn(r)) {
      out.push([...notes, r]);
      notes = [];
    } else if (isCompaction(r) || (r.isMeta && words(r).startsWith('<local-command-caveat>'))) notes.push(r);
    else if (out.length) {
      out.at(-1)!.push(...notes, r);
      notes = [];
    } else notes.push(r); // ahead of the first turn
  }
  if (notes.length && out.length) out.at(-1)!.push(...notes);
  return out;
}

// The prompt a turn starts with, as the person typed it.
export function promptOf(turn: Rec[]): string {
  const s = unreminded(words(turn.find(startsTurn)!));
  const tag = (t: string) => new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(s)?.[1].trim() ?? '';
  if (s.includes('<command-name>'))
    return `/${tag('command-name').replace(/^\//, '')} ${tag('command-args')}`.trim();
  return tag('bash-input') || s;
}

// what a session was started with, a compaction or not
export function firstPrompt(file: string): string {
  const first = turns(read(file)).at(0);
  return first ? promptOf(first) : '';
}
