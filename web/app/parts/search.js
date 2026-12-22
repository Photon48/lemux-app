// search: "Ask lemux", at the top of the left bar. It points and never acts: the rows that answer
// light up and the rest fades, with one line under the bar. What a lit row does when clicked is
// what it always does.
const L = window.lemux;
const { h, $, st, api, byId } = L;

const KINDS = ['sessions', 'specs', 'artifacts', 'files'];
// where the rows of each kind are, and how each says which one it is
const ROWS = [
  ['sessions', '#tree .row[data-id]', 'id'],
  ['specs', '#specs .spec[data-spec]', 'spec'],
  ['artifacts', '#arts [data-art]', 'art'],
  ['artifacts', '#shared [data-art]', 'art'],
  ['files', '#shared [data-file]', 'file'],
];
let answer = null; // what is lit
let waiting = null; // the question being answered: aborting it stops the agent

// ---------- the bar ----------
const box = h('textarea', {
  rows: 1,
  placeholder: 'Ask lemux…',
  ariaLabel: 'Ask lemux',
  spellcheck: false,
  oninput: () => (grow(), offer()),
  onfocus: () => offer(),
  onkeydown: (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    void ask(box.value);
  },
});
const cross = h('button', { className: 'x', textContent: '×', title: 'Clear', onclick: () => clear() });
const examples = h('div', { className: 'examples', hidden: true });
const line = h('p', { className: 'line', hidden: true });
line.setAttribute('aria-live', 'polite');
const away = h('div', { className: 'away', hidden: true }); // lit things that have no row on the page
const notice = h('p', { className: 'notice', hidden: true });
const bar = h(
  'div',
  { className: 'asklemux' },
  h('div', { className: 'askbox' }, h('span', { className: 'ring' }), box, cross),
  examples,
  line,
  away,
  notice
);
$('.side-head').after(bar);
const grow = () => {
  box.style.height = 'auto';
  box.style.height = Math.min(box.scrollHeight, 120) + 'px';
  bar.classList.toggle('used', !!(box.value || answer || waiting));
};

// questions this folder could be asked, while the bar is empty
function offer() {
  const { specs = [], artifacts = [] } = st.shop;
  const spec = specs.find((s) => s.group === 'doing') ?? specs[0];
  const all = [
    'Which session is still working?',
    spec && `Which sessions worked on ${spec.name.replace(/\.md$/, '')}?`,
    specs.some((s) => s.progress != null) && 'Which spec is closest to done?',
    artifacts[0] && `Who made “${artifacts[0].title}”?`,
  ].filter(Boolean);
  examples.hidden = !!box.value || !!waiting || document.activeElement !== box;
  if (!examples.hidden)
    examples.replaceChildren(
      ...all.map((q) =>
        h('button', {
          textContent: q,
          tabIndex: -1,
          onmousedown: (e) => e.preventDefault(), // the bar keeps its focus
          onclick: () => ((box.value = q), void ask(q)),
        })
      )
    );
}
box.addEventListener('blur', () => (examples.hidden = true));

// ---------- asking ----------
const quiet = () => {
  waiting?.abort();
  waiting = null;
  bar.classList.remove('thinking');
};
async function ask(text) {
  if (!text.trim()) return;
  quiet();
  show(null);
  notice.hidden = true;
  const mine = (waiting = new AbortController());
  bar.classList.add('thinking');
  examples.hidden = true;
  grow();
  try {
    const got = await api('/api/workshop/search/ask', { text }, mine.signal);
    if (mine === waiting) show(got);
  } catch (e) {
    if (mine === waiting) show({ line: e.message });
  }
  if (mine !== waiting) return; // cleared, or something else was asked meanwhile
  waiting = null;
  bar.classList.remove('thinking');
  grow();
  // whether something is filling up its conversation is known a moment after the answer
  const said = await api('/api/workshop/search/notice').catch(() => null);
  if (waiting || !said?.notice) return;
  notice.textContent = said.notice;
  notice.hidden = false;
}
function clear() {
  quiet();
  show(null);
  notice.hidden = true;
  box.value = '';
  grow();
  box.blur();
}
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !(answer || waiting || document.activeElement === box)) return;
    // typed anywhere else, it belongs to what is typed in: to cc, it means stop
    if (e.target !== box && e.target.matches?.('input, textarea')) return;
    e.stopImmediatePropagation();
    clear();
  },
  true
);

// ---------- lighting ----------
const lit = (kind, key) => !!answer?.[kind]?.includes(key);
const pointing = () => KINDS.some((k) => answer?.[k]?.length);
let unfolded = new Map(); // groups opened to show a lit row: element → its name
let shut = new Set(); // and the ones the person closed again
const groupName = (d) => d.dataset.group ?? d.querySelector('summary')?.firstChild?.textContent ?? '';

function show(got) {
  if (got) answer = got;
  else {
    answer = null;
    for (const d of unfolded.keys()) if (d.isConnected) d.open = false;
  }
  if (!got) $('#shared')?.classList.remove('peek');
  shut = new Set();
  line.textContent = got?.line ?? '';
  line.hidden = !line.textContent;
  light();
  if (!got) return void (unfolded = new Map());
  if (answer.files?.length || document.querySelector('#shared .hit')) $('#shared')?.classList.add('peek');
  document.querySelector('.side .hit')?.scrollIntoView({ block: 'nearest' });
}
// The lists are drawn again whenever something changes, so this is done again after each.
function light() {
  const on = pointing();
  document.body.classList.toggle('pointing', on);
  const seen = new Set();
  for (const [kind, rows, name] of ROWS)
    for (const row of document.querySelectorAll(rows)) {
      const hit = on && lit(kind, row.dataset[name]);
      row.classList.toggle('hit', hit);
      if (hit) seen.add(kind + row.dataset[name]);
    }
  if (on)
    for (const d of document.querySelectorAll('.side details:not([open])'))
      if (d.querySelector('.hit') && !shut.has(groupName(d))) {
        unfolded.set(d, groupName(d));
        d.open = true;
      }
  elsewhere(
    on ? KINDS.flatMap((k) => (answer[k] ?? []).filter((x) => !seen.has(k + x)).map((x) => [k, x])) : []
  );
}
// A group opened by an answer was not opened by the person: the list, which remembers what they
// fold and unfold, does not hear of it.
document.addEventListener(
  'toggle',
  (e) => {
    if (!unfolded.has(e.target)) return;
    e.stopPropagation();
    if (!e.target.open) shut.add(unfolded.get(e.target));
  },
  true
);
// on another branch, or archived: named under the line, and opened from there
function elsewhere(all) {
  const things = all.map(([kind, key]) => {
    if (kind === 'sessions') return [byId(key)?.title, () => L.open(key)];
    if (kind !== 'artifacts') return [key];
    const a = st.shop.artifacts?.find((x) => x.key === key);
    return [a?.title, a?.url && (() => window.open(a.url, '_blank', 'noopener'))];
  });
  away.hidden = !things.length;
  L.draw(
    away,
    all.map((x, n) => [x, things[n][0]]),
    () =>
      things.map(
        ([name, run]) =>
          name && h('button', { className: 'schip', textContent: name, title: name, onclick: run })
      )
  );
}
const redrawn = new MutationObserver(() => answer && light());
for (const el of ['#tree', '#specs', '#arts', '#shared'].map($))
  if (el) redrawn.observe(el, { childList: true, subtree: true });
grow();
