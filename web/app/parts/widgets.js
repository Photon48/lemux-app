// widgets: the open session's widgets, in the first tab of the bar on the right. Each is a page
// of cc's own in a sealed frame (widget-frame.js). The page keeps the numbers they share: a frame
// says what it set, and every other frame is told.
import { frameDoc, hangsOn, linked } from '/parts/widget-frame.js';
const L = window.lemux;
const { h, $, st, api, toast, guard } = L;

const box = $('#widgets');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let all = []; // every widget of the session, cleared ones too
let numbers = {};
let formulas = '';
let making = null; // what cc said it is writing
let needs = {};
let of = ''; // the session all this is about
const cards = new Map(); // by name: those in the bar
const unfolded = new Set(); // older ones the person opened
let live = ''; // the one whose controls work
let big = ''; // the one in the popup
const sending = new Map(); // numbers on their way to the disk, which is behind on them

const say = (what, name) => api('/api/workshop/widget', { id: of, do: what, name });
const svg = (d, fill = '') =>
  `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" ${fill}/><path d="${d}"/></svg>`;
const OPEN = svg('M5 7V4.8a2.8 2.8 0 0 1 5.4-1');
const SHUT = svg('M5 7V5a3 3 0 0 1 6 0v2', 'fill="currentColor"');
const GROW =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4"/></svg>';
const CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';

// ---------- the bar ----------
const label = (text, order) => {
  const el = h('div', { className: 'wlab' }, text);
  el.style.order = order;
  return el;
};
const clear = h('button', {
  textContent: 'Clear',
  title: 'Clear the ones that are not locked',
  onclick: guard(async () => {
    const n = all.filter((w) => !w.away && !w.kept).length;
    await say('clear-all');
    toast(`${n} cleared. Click a widget’s name in the chat to open it again.`, 4000);
  }),
});
const [kept, latest] = [label('Kept', 0), label('Latest', 1000)];
latest.append(clear);
const none = h('p', {
  className: 'wnone',
  textContent: 'Ask cc to show you something and a widget lands here.',
});
none.style.order = 1001;
const back = h('div', { className: 'wback', hidden: true, onclick: () => grow('') });
// Frames start over when they are moved in the page, so nothing here is: cards are put in
// order by CSS, and the popup is the card itself, laid over the page.
box.append(kept, latest, none, back);

const button = (className, title, icon, run) =>
  h('button', {
    className,
    title,
    ariaLabel: title,
    innerHTML: icon,
    onclick: (e) => {
      e.stopPropagation();
      run();
    },
  });

function cardFor(name) {
  const c = { name, m: 0, frame: null };
  const go = (fn) => guard(() => fn(c.w));
  c.title = h('span', { className: 't' });
  c.lock = button(
    'lock',
    '',
    OPEN,
    go((w) => say(w.kept ? 'unkeep' : 'keep', name))
  );
  c.head = h(
    'header',
    { draggable: true },
    c.title,
    c.lock,
    button('grow', 'Expand', GROW, () => grow(name)),
    button(
      'x',
      'Clear',
      CROSS,
      go(() => (big ? grow('') : say('clear', name)))
    )
  );
  c.body = h('div', { className: 'wbody' });
  c.wrong = h('p', { className: 'wwrong', hidden: true });
  c.links = h('p', { className: 'wlinks' });
  c.el = h('article', { className: 'wcard', tabIndex: 0 }, c.head, c.body, c.wrong, c.links);
  c.hole = h('div', { className: 'whole', hidden: true });
  c.el.onclick = () => {
    if (c.el.classList.contains('folded')) {
      unfolded.add(name);
      return render();
    }
    if (!big) wake(name);
  };
  c.el.onkeydown = (e) => e.target === c.el && e.key === 'Enter' && c.el.click();
  L.carry(c.el, {
    get name() {
      return c.w.title;
    },
    places: '#work',
    onto: (x) =>
      !big &&
      st.cur &&
      x.closest('#work') && { el: $('#work'), says: `Mention ${c.w.title}`, run: () => mention(c.w) },
  });
  box.append(c.el, c.hole);
  return c;
}
function mention(w) {
  localStorage.setItem('lemux-widget-mentioned', '1');
  void L.bring(of, [{ widget: w.name }]).then(load); // its short name is lit in the terminal too
}

// a widget's page, started afresh: when its file, or what is worked out, has changed
function start(c) {
  c.frame?.remove();
  c.m = c.w.m;
  c.formulas = formulas;
  fault(c, c.w.error);
  c.frame = h('iframe', { title: c.w.title });
  c.frame.setAttribute('sandbox', 'allow-scripts');
  c.frame.srcdoc = frameDoc({ html: c.w.html, sets: c.w.sets, numbers, formulas, colour: L.colour });
  c.body.append(c.frame);
}
function fault(c, error) {
  c.wrong.hidden = !error;
  c.wrong.textContent = error ? `It does not work: ${error}` : '';
}

// ---------- drawing ----------
const shown = () => all.filter((w) => !w.away);
const byAge = (a, b) => b.at - a.at;
function render() {
  const up = shown();
  const first = up.filter((w) => w.kept).sort(byAge);
  const rest = up.filter((w) => !w.kept).sort(byAge);
  for (const [name, c] of cards)
    if (!up.some((w) => w.name === name)) {
      if (big === name) grow('');
      if (live === name) live = '';
      c.el.remove();
      c.hole.remove();
      cards.delete(name);
    }
  const place = (w, order) => {
    let c = cards.get(w.name);
    if (!c) cards.set(w.name, (c = cardFor(w.name)));
    c.w = w;
    c.title.textContent = w.title;
    c.hole.textContent = w.title;
    c.el.style.order = c.hole.style.order = order;
    c.lock.innerHTML = w.kept ? SHUT : OPEN;
    c.lock.title = c.lock.ariaLabel = w.kept ? 'Unlock' : 'Keep';
    // the kept ones and the newest are open; an older one is its name until it is clicked
    const folded = !w.kept && w !== rest[0] && !unfolded.has(w.name) && big !== w.name;
    c.el.classList.toggle('folded', folded);
    c.el.classList.toggle('kept', !!w.kept);
    c.el.classList.toggle('made', making?.name === w.name); // the placeholder stands in for it
    if (c.m !== w.m || c.formulas !== formulas) start(c);
    c.links.textContent = up
      .filter((x) => linked(w, x, needs))
      .map((x) => x.title)
      .join(', ');
    dress(c);
  };
  first.forEach((w, n) => place(w, n + 1));
  rest.forEach((w, n) => place(w, n + 1002));
  kept.hidden = !first.length;
  clear.hidden = !rest.length;
  none.hidden = !!(rest.length || making);
  const about = making && cards.get(making.name);
  write(making, about ? about.el.style.order : 1001);
  look();
  L.lightCli();
  L.emit('widgets-drawn');
}
// at rest a widget is dragged from anywhere on it; live, its controls work
function dress(c) {
  const on = live === c.name || big === c.name;
  c.el.classList.toggle('live', on);
  c.el.draggable = !on;
  c.el.title = on ? '' : 'Drag into the chat, or click to use';
  c.body.inert = !on;
}
function wake(name) {
  live = name;
  for (const c of cards.values()) dress(c);
}
document.addEventListener('pointerdown', (e) => live && !e.target.closest?.('.wcard.live') && wake(''));
const esc = () => (big ? grow('') : wake(''));
document.addEventListener('keydown', (e) => e.key === 'Escape' && (big || live) && esc());

function grow(name) {
  const was = cards.get(big);
  big = name;
  for (const c of [was, cards.get(name)].filter(Boolean)) {
    const on = c.name === big;
    c.el.classList.toggle('big', on);
    c.hole.hidden = !on;
    c.el.querySelector('.x').title = on ? 'Close' : 'Clear';
    if (on) c.el.classList.remove('folded');
    fit(c);
  }
  back.hidden = !name;
  wake('');
  if (!name) render();
}
const fit = (c) => {
  if (c.frame && c.size) c.frame.style.height = `${Math.min(c.size, 4000)}px`;
};

// ---------- a widget being made ----------
// cc says so before it writes the file; the code that is typed meanwhile is made up.
const CODE = `<svg viewBox="0 0 320 180">
  <path d="M20 160H300" />
  <circle id="dot" r="12" />
</svg>
<input type="range" id="r">

const draw = () => {
  const v = widget.get(key)
  dot.setAttribute('cx', scale(v))
  dot.setAttribute('cy', curve(v))
  label.textContent = words(v)
}
r.oninput = () =>
  widget.set(key, +r.value)
widget.on(draw)

`;
const typed = h('pre');
const blobName = h('span', { className: 't' });
const blob = h('article', { className: 'wcard making', hidden: true }, h('header', {}, blobName), typed);
box.append(blob);
let typing;
function write(about, order) {
  blob.hidden = !about;
  if (!about) {
    clearInterval(typing);
    typing = undefined;
    return;
  }
  blob.style.order = order;
  blobName.textContent = `${cards.has(about.name) ? 'Changing' : 'Making'} ${about.title}`;
  if (typing) return;
  let n = still.matches ? CODE.length : 0;
  const type = () => {
    const text = CODE.repeat(1 + Math.floor(n / CODE.length)).slice(0, n);
    typed.textContent = text.split('\n').slice(-9).join('\n');
    n += 3;
  };
  type();
  if (!still.matches) typing = setInterval(type, 45);
}

// ---------- numbers ----------
function glow(key, but) {
  for (const c of cards.values()) {
    if (c.name === but || !hangsOn(c.w, key, needs)) continue;
    c.el.classList.add('moved');
    clearTimeout(c.glowing);
    c.glowing = setTimeout(() => c.el.classList.remove('moved'), 900);
  }
}
function tell(changed, but) {
  for (const c of cards.values())
    if (c.name !== but) c.frame?.contentWindow?.postMessage({ numbers: changed }, '*');
}
// a slider says a great deal; the disk is told of the last of it
function keep(c, key, value) {
  const id = of;
  clearTimeout(sending.get(key)?.timer);
  const one = { value };
  one.timer = setTimeout(async () => {
    try {
      await api('/api/workshop/widget/number', { id, name: c.name, key, value });
    } catch (e) {
      toast(e.message, 5000);
    }
    if (sending.get(key) === one) sending.delete(key);
  }, 200);
  sending.set(key, one);
}
addEventListener('message', (e) => {
  const c = [...cards.values()].find((x) => x.frame?.contentWindow === e.source);
  const m = c && e.data?.widget;
  if (!m || typeof m !== 'object') return;
  if (typeof m.size === 'number' && m.size > 0) {
    c.size = m.size;
    fit(c);
  }
  if (m.esc) esc();
  if (typeof m.failed === 'string') {
    fault(c, m.failed.slice(0, 300));
    void api('/api/workshop/widget/failed', { id: of, name: c.name, error: m.failed }).catch(() => {});
  }
  if (m.needs && typeof m.needs === 'object') {
    const more = Object.fromEntries(
      Object.entries(m.needs).filter(([, v]) => Array.isArray(v) && v.every((k) => typeof k === 'string'))
    );
    if (JSON.stringify({ ...needs, ...more }) !== JSON.stringify(needs)) {
      needs = { ...needs, ...more };
      render();
    }
  }
  // it sets what it says it sets, and nothing that is worked out
  if (typeof m.set === 'string' && Object.hasOwn(c.w.sets, m.set) && !Object.hasOwn(needs, m.set)) {
    numbers[m.set] = m.value;
    tell({ [m.set]: m.value }, c.name);
    glow(m.set, c.name);
    keep(c, m.set, m.value);
  }
});

// ---------- what is new, for a tab that is not in view ----------
const SEEN = 'lemux-widgets-seen';
const seenAt = () => JSON.parse(localStorage.getItem(SEEN) || '{}');
function look() {
  const newest = Math.max(0, ...shown().map((w) => w.at));
  const s = seenAt();
  if (L.bar.showing('widgets') && newest > (s[of] ?? 0)) {
    s[of] = newest;
    localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(Object.entries(s).slice(-200))));
  }
  L.bar.light('widgets', newest > (s[of] ?? 0));
}
L.on('bar', look);

// ---------- its name in the chat ----------
// [widget: Flight time], wherever it stands in the terminal, is a way to it
async function openIt(name) {
  const id = of;
  L.bar.show('widgets');
  const w = all.find((x) => x.name === name);
  if (w?.away) {
    await say('open', name);
    await load();
  } else {
    unfolded.add(name);
    render();
  }
  const c = id === of && cards.get(name);
  if (!c) return;
  c.el.scrollIntoView({ block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' });
  c.el.classList.add('hit');
  setTimeout(() => c.el.classList.remove('hit'), 1200);
}
L.chatLinks = () =>
  of !== st.cur
    ? []
    : all.flatMap((w) =>
        [...new Set([`[widget: ${w.title}]`, w.alias].filter(Boolean))].map((text) => ({
          text,
          title: w.away ? `Open ${w.title} again` : `Show ${w.title}`,
          dim: !!w.away,
          run: guard(() => openIt(w.name)),
        }))
      );

// ---------- loading ----------
let asked = 0;
async function load() {
  const n = ++asked;
  const id = st.cur;
  if (id !== of) {
    if (big) grow('');
    for (const c of cards.values()) (c.el.remove(), c.hole.remove());
    cards.clear();
    unfolded.clear();
    [of, all, numbers, formulas, making, needs, live] = [id, [], {}, '', null, {}, ''];
    render();
  }
  if (!id) return;
  const got = await api(`/api/widgets?id=${encodeURIComponent(id)}`).catch(() => null);
  if (n !== asked || !got) return;
  const cleared = all.filter((w) => !w.away && got.widgets.some((x) => x.name === w.name && x.away));
  const came = got.widgets.some((w) => !w.away && !all.some((x) => x.name === w.name && !x.away));
  if (cleared.length === 1 && came && all.length)
    toast(`${cleared[0].title} was cleared. Click its name in the chat to open it again.`, 4000);
  for (const [k, x] of sending) got.numbers[k] = x.value; // the disk is behind on these
  const changed = Object.fromEntries(
    Object.entries(got.numbers).filter(([k, v]) => JSON.stringify(numbers[k]) !== JSON.stringify(v))
  );
  const first = !all.length;
  if (got.formulas !== formulas) needs = {};
  ({ widgets: all, numbers, formulas, making } = got);
  if (Object.keys(changed).length) tell(changed);
  render();
  if (!first) for (const k of Object.keys(changed)) glow(k);
}
L.on('widgets', (id) => id === st.cur && void load());
L.on('head', () => st.cur !== of && void load());
void load();
