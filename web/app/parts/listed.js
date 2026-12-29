// What the lists say: which sessions are listed and which only Search finds, and how the names of
// specs and files are written. This file touches no page, so tests can read it.
const DAY = 864e5;
const RECENT = 2 * 36e5; // hours, in ms
const OLDER = 30; // days
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
export const daysAgo = (t, now = Date.now()) => Math.round((midnight(now) - midnight(t)) / DAY);

// What is being worked on: the open one, those cc is at work in, those that wait for the person,
// and those used in the last hours. An archived one is simply an old one.
const usedAt = (s) => Math.max(s.archived ? 0 : s.mtime, s.looked ?? 0);
export const isListed = (s, { cur = '', now = Date.now() } = {}) =>
  s.id === cur || !!s.turn || (s.state ?? 'idle') !== 'idle' || now - usedAt(s) <= RECENT;

// The rest, by the day something was last said in them, newest first: [day, its sessions].
// What is older still is found with Search.
export function byDay(sessions, now = Date.now()) {
  const days = new Map();
  for (const s of [...sessions].sort((a, b) => b.mtime - a.mtime)) {
    const d = Math.max(0, daysAgo(s.mtime, now));
    if (d <= OLDER) days.set(d, [...(days.get(d) ?? []), s]);
  }
  const name = (d) => (d < 1 ? 'Earlier today' : d < 2 ? 'Yesterday' : `${d} days ago`);
  return [...days].map(([d, all]) => [name(d), all]);
}

// Every session whose title has the words typed, newest first.
export function found(sessions, typed) {
  const q = typed.trim().toLowerCase();
  return sessions.filter((s) => s.title.toLowerCase().includes(q)).sort((a, b) => b.mtime - a.mtime);
}

// How old, at the right of a result: today, yesterday, 3 days, 24 Nov, 24 Nov 2025
export function age(t, now = Date.now()) {
  const d = daysAgo(t, now);
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 7) return `${d} days`;
  const sameYear = new Date(t).getFullYear() === new Date(now).getFullYear();
  return new Date(t).toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

// session_canvas_spec.md is session_canvas
export const specTitle = (name) => name.replace(/(_spec)?\.md$/i, '');
// a file's name and its ending, which is written fainter
export function ending(name) {
  const at = name.lastIndexOf('.');
  return at > 0 ? [name.slice(0, at), name.slice(at)] : [name, ''];
}
