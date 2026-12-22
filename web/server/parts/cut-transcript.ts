// Cutting a transcript in two at a turn: what each half's records are. Nothing
// here touches the app or the session's file; parts/cut.ts does the cutting.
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
// A turn is known by the record its prompt is in, which stays the same as the session goes on.
export const keyOf = (turn: Rec[]): string => turn.find(startsTurn)!.uuid!;

// what a session was started with, a compaction or not
export function firstPrompt(file: string): string {
  const first = turns(read(file)).at(0);
  return first ? promptOf(first) : '';
}

const NAMES = new Set(['custom-title', 'ai-title', 'agent-name']);

// Every record that is, or hangs below, one of the turns cut off.
function below(recs: Rec[], cutOff: Rec[][]): Set<string> {
  const gone = new Set(cutOff.flat().map((r) => r.uuid!));
  for (let grew = true; grew;) {
    grew = false;
    for (const r of recs) {
      const up = r.parentUuid ?? r.logicalParentUuid;
      if (r.uuid && up && !gone.has(r.uuid) && gone.has(up)) grew = !!gone.add(r.uuid);
    }
  }
  return gone;
}

// A, ending with its first `keep` turns: the file up to the last record of the
// last kept turn, bookkeeping included, untouched; then the session's names and
// a leaf pointer that names a record that is still there.
export function head(recs: Rec[], keep: number): Rec[] {
  const all = turns(recs);
  if (!Number.isInteger(keep) || keep < 1 || keep >= all.length)
    throw new Error(`cut after turn 1..${all.length - 1}, not ${keep}`);
  const kept = new Set(all.slice(0, keep).flat());
  const gone = below(recs, all.slice(keep));
  const last = lastAt(recs, (r) => kept.has(r));
  const out = recs.slice(0, last + 1).filter((r) => !(r.uuid && gone.has(r.uuid)));
  const names = [...NAMES].flatMap((t) => lastOf(recs, (r) => r.type === t) ?? []);
  const leaf = all[keep - 1].at(-1)!;
  const lastPrompt = words(all[keep - 1].find(startsTurn)!).slice(0, 200);
  return [
    ...out.filter((r) => !NAMES.has(r.type)),
    ...names,
    { type: 'last-prompt', lastPrompt, leafUuid: leaf.uuid, sessionId: leaf.sessionId },
  ];
}

// The turns below the cut under a new session id, their thread joined to `onto`.
export function tail(recs: Rec[], keep: number, sessionId: string, onto: string): Rec[] {
  const cutTurns = turns(recs).slice(keep);
  // a compaction would hide everything above it from cc, the tiny background too; the turns are all here
  const thread = cutTurns.flat().filter((r) => !isCompaction(r));
  // Of parallel tool calls only one is on the thread: the others are records of
  // the same reply (one message id) on side branches, and so are their results.
  // The CLI puts them together again when it resumes; keep them, on their own parents.
  const onThread = new Set(thread);
  const gone = below(recs, cutTurns);
  const cutOff = recs.filter((r) => r.uuid && gone.has(r.uuid) && !r.isSidechain);
  const messageId = (r: Rec) => (r.type === 'assistant' ? r.message?.id : undefined);
  const replies = new Set(thread.flatMap((r) => messageId(r) ?? []));
  const siblings = cutOff.filter((r) => replies.has(messageId(r) ?? ''));
  const calls = new Set(
    siblings.flatMap((r) => blocks(r).flatMap((b) => (b.type === 'tool_use' && b.id ? [b.id] : [])))
  );
  const side = new Set([
    ...siblings,
    ...cutOff.filter(
      (r) => r.type === 'user' && blocks(r).some((b) => b.tool_use_id && calls.has(b.tool_use_id))
    ),
  ]);
  const parent = new Map<string, string>();
  let prev = onto;
  for (const r of thread) {
    parent.set(r.uuid!, prev);
    prev = r.uuid!;
  }
  return recs
    .filter((r) => onThread.has(r) || side.has(r))
    .map((r) => ({ ...r, parentUuid: parent.get(r.uuid!) ?? r.parentUuid, sessionId }));
}

// ---------- finding the turns on the terminal's screen ----------
// letters and digits only: the CLI wraps, indents and strips the markdown of what was said
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : typeof v === 'object' && v !== null ? Object.values(v).flatMap(strings) : [];
export type Said = { prompt: string; all: string }; // a turn's prompt, and everything said and called in it
export const said = (turn: Rec[]): Said => ({
  prompt: plain(promptOf(turn)),
  all: plain(turn.flatMap((r) => [words(r), ...blocks(r).flatMap((b) => strings(b.input))]).join('\n')),
});
// what the person typed is drawn from the left edge with this in front; what cc writes never is
const isPrompt = (row: string) => /^[❯!]\s/.test(row);

// Which turn each row of the screen belongs to (-1: above the first one), by the
// reading of the screen that the transcript bears out best: turns only go
// forward, and a new one starts only at a prompt. A prompt sent while cc was at
// work is drawn like the others but starts none. Equal readings: the latest.
// Nothing on the screen is known: null.
export function place(all: Said[], rows: string[]): number[] | null {
  const n = all.length + 1; // state s is the turn s - 1
  let score: number[] = Array<number>(n).fill(0);
  const came: number[][] = [];
  for (const row of rows) {
    const text = plain(row);
    const next: number[] = [];
    const from: number[] = [];
    let best = -1; // the best earlier turn to have come from, a turn skipped costing one
    for (let s = 0; s < n; s++) {
      const turn = all[s - 1] as Said | undefined;
      next[s] = score[s] + (!isPrompt(row) && text.length > 3 && turn?.all.includes(text) ? 1 : 0);
      from[s] = s;
      if (isPrompt(row) && turn && best >= 0) {
        const known = !!text && !!turn.prompt; // a picture alone has no words to go by
        const same = known && (turn.prompt.startsWith(text) || text.startsWith(turn.prompt));
        const enter = score[best] - (s - 1 - best) + (same ? 5 : known ? -3 : 0);
        if (enter >= next[s]) [next[s], from[s]] = [enter, best];
      }
      if (best < 0 || score[s] >= score[best] - (s - best)) best = s;
    }
    came.push(from);
    score = next;
  }
  let at = score.reduce((b, x, s) => (x >= score[b] ? s : b), 0);
  if (score[at] <= 0) return null;
  const out: number[] = [];
  for (let r = rows.length - 1; r >= 0; r--) {
    out.unshift(at - 1);
    at = came[r][at];
  }
  return out;
}
