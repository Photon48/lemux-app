// How the search bar's agent runs forever on a bounded conversation: how full
// a turn found it, how much each turn added, which old turns to drop and how
// many, and when something is making it fill up. Only rules here: records and
// numbers in, numbers and records out (section 7 of the workshop spec).

// (the three limits can be set lower from outside, to see a trim happen without filling it up)
const limit = (name: string, usual: number) => Number(process.env[`LEMUX_SEARCH_${name}`]) || usual;
export const HIGH = limit('HIGH', 80_000); // a turn that starts above this is followed by a trim
export const LOW = limit('LOW', 60_000); // and the trim goes down to this, so that trims stay rare
export const KEEP = limit('KEEP', 6); // the last turns are kept whatever happens
export const SOON = 8; // a trim fewer turns than this after the last one is too soon
export const FAT_TURN = 5_000;
export const FAT_START = 30_000;
// How long the prompt cache lasts between two questions. Not measured yet, so
// 0: trimming before a turn whose cache has gone cold anyway is off.
export const CACHE_LIFE = 0;

// ---------- a transcript ----------
type Usage = Record<string, unknown>;
export type Rec = {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  message?: { id?: string; content?: unknown; usage?: Usage };
};
export function records(text: string): Rec[] {
  return text.split('\n').flatMap((l) => {
    try {
      const r = (l ? JSON.parse(l) : null) as Rec | null;
      return r && typeof r === 'object' ? [r] : [];
    } catch {
      return []; // a half-written line
    }
  });
}
const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const sent = (u: Usage = {}) =>
  num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);

// What the first request of a turn sent, which is how full the conversation
// was when the turn began. A reply is written as several records with one
// message id: that is one request, and its last record is the one that counts.
// (tinify zeroes the usage of the turns before, so a zero is an old turn's.)
export function startOf(added: Rec[]): { start: number; cached: number } | undefined {
  const calls = added.filter((r) => r.type === 'assistant' && !r.isSidechain && sent(r.message?.usage) > 0);
  const id = calls[0]?.message?.id;
  const usage = (id ? calls.filter((r) => r.message?.id === id).at(-1) : calls[0])?.message?.usage;
  return usage && { start: sent(usage), cached: num(usage.cache_read_input_tokens) };
}

export const textOf = (r: Rec): string => {
  const c = r.message?.content;
  if (typeof c === 'string') return c;
  return (Array.isArray(c) ? (c as { type?: string; text?: string }[]) : [])
    .map((b) => (b.type === 'text' ? (b.text ?? '') : ''))
    .join('');
};
const isMessage = (r: Rec) => (r.type === 'user' || r.type === 'assistant') && !r.isSidechain;
// something the person asked, not a tool's answer or a note of the CLI's own
function isAsked(r: Rec): boolean {
  const c = r.message?.content;
  if (r.type !== 'user' || r.isMeta || r.isSidechain) return false;
  return !(Array.isArray(c) && (c as { type?: string }[]).some((b) => b.type === 'tool_result'));
}
// a turn: what was asked, and everything up to the next thing asked
export function turnsOf(all: Rec[]): Rec[][] {
  const out: Rec[][] = [];
  for (const r of all.filter(isMessage)) {
    if (isAsked(r)) out.push([r]);
    else out.at(-1)?.push(r); // what comes before the first question belongs to no turn
  }
  return out;
}
// The transcript with only its last turns, under a new id. It starts with what
// the person asked, with nothing before it, and is one unbroken chain.
export function lastTurns(all: Rec[], keep: number, id: string): Rec[] {
  let before: string | null = null;
  const kept = turnsOf(all)
    .slice(-keep)
    .flat()
    .map((r) => {
      const next = { ...r, sessionId: id, parentUuid: before };
      before = r.uuid ?? before;
      return next;
    });
  const titles = all.filter((r) => r.type === 'ai-title' || r.type === 'custom-title');
  return [...kept, ...titles.map((r) => ({ ...r, sessionId: id }))];
}

// ---------- what is remembered of it ----------
// growth: this turn's start less the one before, which is what was asked now
// and what was answered last time. The growths of the turns still there always
// add up to the last start less the fixed part.
export type Big = { turn: number; by: 'question' | 'answer'; chars: number; text: string };
export type Turn = { n: number; start: number; growth: number; big: Big };
export type Memory = {
  n: number; // turns so far, dropped ones included
  base: number; // the fixed part: the guide and the tools, sent on every turn
  level: number; // the last start, less what has been dropped since
  turns: Turn[]; // the ones still in the conversation, oldest first
  answer?: Big; // the last answer, which the next turn's growth will hold
  trimmed?: number; // the turn after which it was last trimmed
};
export const nothing = (): Memory => ({ n: 0, base: 0, level: 0, turns: [] });

export type Why = 'A' | 'B' | 'C' | 'D';
export type Alarm = { why: Why; turn: number; big: Big };

// How many of the oldest turns to drop to bring it down to LOW, by what each
// was measured to add; the last KEEP stay.
export function sizeTrim(turns: Turn[], level: number): { drop: number; level: number } {
  let drop = 0;
  let left = level;
  while (left > LOW && turns.length - drop > KEEP) left -= turns[drop++].growth;
  return { drop, level: left };
}
export function trimmed(m: Memory): { memory: Memory; drop: number } {
  const { drop, level } = sizeTrim(m.turns, m.level);
  return { memory: { ...m, level, turns: m.turns.slice(drop) }, drop };
}

// A turn is over: count it, see whether old ones must go, and whether
// something is filling the conversation up.
export function afterTurn(
  was: Memory,
  start: number,
  asked: string,
  answered: string,
  said = answered // the answer as the person saw it
): { memory: Memory; drop: number; alarms: Alarm[] } {
  const n = was.n + 1;
  const say = (text: string) => text.replace(/\s+/g, ' ').slice(0, 80);
  const question: Big = { turn: n, by: 'question', chars: asked.length, text: say(asked) };
  // The fixed part is what the first turn sent beyond its own question. This
  // is the one place characters are counted, and only of one short message.
  const base = was.n ? was.base : Math.max(0, start - Math.round(asked.length / 3));
  const growth = start - (was.n ? was.level : base);
  const big = was.answer && was.answer.chars > question.chars ? was.answer : question;
  const now: Turn = { n, start, growth, big };
  let memory: Memory = {
    ...was,
    n,
    base,
    level: start,
    turns: [...was.turns, now],
    answer: { turn: n, by: 'answer', chars: answered.length, text: say(said) },
  };
  const alarms: Alarm[] = [];
  if (growth > FAT_TURN) alarms.push({ why: 'B', turn: big.turn, big });
  let drop = 0;
  if (start > HIGH) {
    const since = memory.turns.filter((t) => t.n > (was.trimmed ?? 0));
    const worst = (since.length ? since : memory.turns).reduce((a, b) => (b.growth > a.growth ? b : a));
    if (was.trimmed !== undefined && n - was.trimmed < SOON)
      alarms.push({ why: 'A', turn: worst.big.turn, big: worst.big });
    ({ memory, drop } = trimmed(memory));
    if (drop) memory.trimmed = n;
    if (memory.level > LOW) {
      const most = memory.turns.reduce((a, b) => (b.growth > a.growth ? b : a));
      alarms.push({ why: 'C', turn: most.big.turn, big: most.big });
    }
  }
  if (base > FAT_START) alarms.push({ why: 'D', turn: n, big });
  return { memory, drop, alarms };
}

// what the person is told, in words: the cause, never a number of tokens
export function inWords(alarms: Alarm[]): string {
  const a = ['D', 'C', 'A', 'B'].map((why) => alarms.find((x) => x.why === why)).find(Boolean);
  if (!a) return '';
  const { by, text } = a.big;
  const what = `${by === 'question' ? 'the question' : 'the answer'} “${text.slice(0, 40).trim()}${text.length > 40 ? '…' : ''}”`;
  if (a.why === 'D') return 'Ask lemux starts out too full: too many tools or instructions are loaded.';
  if (a.why === 'C')
    return `The last few questions are too long for Ask lemux to hold. The longest part is ${what}.`;
  if (a.why === 'A')
    return `Ask lemux is filling up fast and forgetting old questions. The longest part is ${what}.`;
  return `Ask lemux will forget old questions sooner: ${what} was very long.`;
}
