// What the lists say: which sessions are listed and which only Search finds, and how the names of
// specs and files are written. This file touches no page, so tests can read it.
const DAY = 864e5;
const RECENT = 3; // days
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
export const daysAgo = (t, now = Date.now()) => Math.round((midnight(now) - midnight(t)) / DAY);

// Listed: the open one, those brought back by Search, those whose CLI is up, and those used in the
// last days. An archived one is simply an old one.
export const isListed = (s, { cur = '', back = new Map(), now = Date.now() } = {}) =>
  s.id === cur ||
  back.has(s.id) ||
  !!s.live ||
  (s.state ?? 'idle') !== 'idle' ||
  (!s.archived && now - s.mtime <= RECENT * DAY);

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
