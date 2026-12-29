// What a widget runs in: a document of its own, in a frame with scripts and nothing else. It cannot
// reach the page, the server or the network; it talks to the page in messages, and the page takes
// only the few below. This file makes the document; it touches no page, so tests can read it.

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

const LOOK = `
*{box-sizing:border-box}
html,body{margin:0;background:var(--panel)}
html{overflow:hidden} /* the frame is as tall as it is; the card scrolls */
body{padding:4px 12px 12px;color:var(--ink);font:13px/1.45 Barlow,-apple-system,'Segoe UI',sans-serif;overflow-wrap:anywhere}
svg{display:block;max-width:100%}
svg text{fill:var(--ink-2);font:500 13px Barlow,-apple-system,sans-serif}
input[type=range]{width:100%;accent-color:var(--accent)}
button,select,input{font:inherit}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;

// Runs in the frame, before the widget: it is written into the document as text.
// Messages to the page: size, set, needs (which numbers a formula is worked out from), failed, esc.
// Messages from it: { numbers }, those that changed.
function runtime(numbers, sets) {
  const formulas = {};
  const draws = [];
  const needs = {};
  const path = []; // the formulas being worked out now, outermost first
  let told = '';
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const post = (m) => parent.postMessage({ widget: m }, '*');
  const fail = (e) => post({ failed: String((e && e.message) || e) });
  const every = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? get(k) : undefined) });
  function get(k) {
    for (const p of path) (needs[p] ??= new Set()).add(k);
    if (!has(formulas, k)) return numbers[k];
    if (path.includes(k)) throw new Error(`The formula for ${k} needs ${k} itself`);
    path.push(k);
    try {
      return formulas[k](every);
    } finally {
      path.pop();
    }
  }
  function tell() {
    const now = Object.fromEntries(Object.entries(needs).map(([k, v]) => [k, [...v]]));
    if (JSON.stringify(now) === told) return;
    told = JSON.stringify(now);
    post({ needs: now });
  }
  function run(all) {
    for (const draw of all) {
      try {
        draw();
      } catch (e) {
        fail(e);
      }
    }
    tell();
  }
  window.formulas = (more) => void Object.assign(formulas, more);
  window.widget = {
    get,
    set(k, v) {
      if (has(formulas, k)) throw new Error(`${k} is worked out by a formula, so it cannot be set`);
      if (!sets.includes(k)) throw new Error(`Add ${k} to "sets" in the JSON block to set it`);
      if (JSON.stringify(numbers[k]) === JSON.stringify(v)) return;
      numbers[k] = v;
      post({ set: k, value: v });
      run(draws);
    },
    on(draw) {
      draws.push(draw);
      run([draw]);
    },
  };
  window.addEventListener('message', (e) => {
    if (e.source !== parent || !e.data?.numbers) return;
    Object.assign(numbers, e.data.numbers);
    run(draws);
  });
  window.addEventListener('error', (e) => fail(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => fail(e.reason));
  document.addEventListener('securitypolicyviolation', (e) =>
    fail(`It tried to load ${e.blockedURI || 'something'}. A widget has no network`)
  );
  document.addEventListener('keydown', (e) => e.key === 'Escape' && post({ esc: true }));
  document.addEventListener('DOMContentLoaded', () => {
    // each formula once, so that the page knows what hangs on what even before a widget asks
    for (const k of Object.keys(formulas))
      try {
        get(k);
      } catch {
        /* said when a widget uses it */
      }
    tell();
    const size = () => post({ size: Math.ceil(document.body.getBoundingClientRect().height) });
    new ResizeObserver(size).observe(document.body);
    size();
  });
}

const inScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
// a formula's text must not be able to end the script it is in
const code = (text) => text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

// The names a widget's own CSS uses, and the page's token each stands for: a frame inherits nothing.
const NAMES = {
  bg: 'ground',
  panel: 'raised',
  line: 'line',
  ink: 'ink',
  'ink-2': 'ink-2',
  accent: 'aqua',
  'accent-soft': 'here',
  ok: 'aqua',
  warn: 'sun',
  bad: 'peach',
};
const tokens = (colour) =>
  `:root{color-scheme:dark;${Object.entries(NAMES)
    .map(([name, token]) => `--${name}:${colour(token)}`)
    .join(';')}}`;

// colour: gives the value of one of the page's tokens
export function frameDoc({ html, sets, numbers, formulas, colour = () => 'initial' }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${tokens(colour)}${LOOK}</style><script>(${runtime})(${inScript(numbers)},${inScript(Object.keys(sets))})</script><script>${code(formulas)}</script></head><body>${html}</body></html>`;
}

// ---------- what hangs on what ----------
// needs: for each worked-out number, every number it comes from, as the frames told
const base = (w, needs) => {
  const reads = [...Object.keys(w.sets), ...w.uses];
  return new Set(reads.flatMap((k) => [k, ...(needs[k] ?? [])]));
};
// does the widget show something else once this number has changed?
export const hangsOn = (w, key, needs) => base(w, needs).has(key);
// are they linked: does one set a number the other shows?
export const linked = (a, b, needs) =>
  a.name !== b.name &&
  (Object.keys(a.sets).some((k) => hangsOn(b, k, needs)) ||
    Object.keys(b.sets).some((k) => hangsOn(a, k, needs)));
