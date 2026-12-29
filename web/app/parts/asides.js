// asides: highlight words cc wrote and a field opens under them; the answer opens in a card in the
// same place. The words stay marked, and pointing at them shows the card again. One question to a
// card: to go on from it, it is continued in a session.
const L = window.lemux;
const { h, $, st, api, guard } = L;

let all = []; // the open session's
let of = ''; // which session that is
const bar = $('#askbar');
const field = $('#ask-in');
const card = document.body.appendChild(h('div', { className: 'aside', role: 'dialog', hidden: true }));
let picked = null; // the words the field is about
let open = null; // the card that is up: { id, at, hover }

// under the words, or over them when there is no room below
function put(el, at) {
  const below = at.bottom + 6 + el.offsetHeight < innerHeight;
  el.style.left = Math.max(8, Math.min(at.left, innerWidth - el.offsetWidth - 12)) + 'px';
  el.style.top = Math.max(8, below ? at.bottom + 6 : at.top - el.offsetHeight - 10) + 'px';
}

// ---------- asking ----------
function hideBar() {
  if (bar.hidden) return;
  bar.hidden = true;
  field.value = '';
  picked = null;
}
L.hideBar = hideBar;
// words were highlighted: what the person is typing themselves is not asked about
L.offer = (text, { input }) => {
  const pick = L.cli()?.pick;
  const at = pick?.place();
  if (input || !at || !L.byId(st.cur)) return;
  close();
  picked = { at, excerpt: text.replace(/\s+/g, ' ').slice(0, 1000), ...pick.around() };
  bar.hidden = false;
  put(bar, at);
  field.focus();
};
field.onkeydown = (e) => {
  if (e.key === 'Escape') {
    hideBar();
    L.cli()?.pick.clear();
    L.cli()?.x.focus();
  }
  if (e.key === 'Enter' && !e.isComposing && picked) void ask();
};
const ask = guard(async () => {
  const { at, ...words } = picked;
  const a = { id: crypto.randomUUID(), parent: st.cur, question: field.value.trim(), ...words };
  hideBar();
  L.cli()?.pick.clear();
  L.cli()?.x.focus();
  all.push(a);
  show(a.id, at);
  L.lightCli();
  try {
    await api('/api/workshop/aside/ask', { ...a, of: a.parent });
  } catch (e) {
    all = all.filter((x) => x !== a);
    close();
    L.lightCli();
    throw e;
  }
});

// ---------- the card ----------
function close() {
  clearTimeout(leaving);
  leaving = 0;
  const a = open && all.find((x) => x.id === open.id);
  card.hidden = true;
  open = null;
  // one that failed says so once
  if (a?.failed) void api('/api/workshop/aside/drop', { id: a.id }).catch(() => {});
}
function show(id, at, hover = false) {
  if (open?.id === id) return;
  close();
  open = { id, at, hover };
  card.hidden = false;
  draw();
  L.comeUp(card);
}
function draw() {
  const a = open && all.find((x) => x.id === open.id);
  if (!a) return close();
  card.replaceChildren(
    h('div', { className: 'q', textContent: a.question || 'Tell me more about this' }),
    a.answer
      ? h('div', { className: 'a' }, L.md(a.answer))
      : h('div', { className: a.failed ? 'a' : 'a wait', textContent: a.failed || 'cc is answering…' }),
    h(
      'div',
      { className: 'foot' },
      a.answer &&
        h('button', {
          className: 'go',
          textContent: 'Continue in a session →',
          onclick: () => void goOn(a.id),
        }),
      h('button', { className: 'x', textContent: 'Close', onclick: close })
    )
  );
  put(card, open.at);
}
const goOn = guard(async (id) => {
  close();
  await api('/api/workshop/aside/continue', { id });
  await L.loadList();
  return L.open(id);
});

// Pointing at marked words shows their card, until the pointer has left both.
let leaving = 0;
const stay = () => (clearTimeout(leaving), (leaving = 0));
const leave = () => {
  if (open?.hover) leaving ||= setTimeout(close, 260);
};
card.onmouseenter = stay;
card.onmouseleave = leave;
$('#cli-body').addEventListener('mousemove', (e) => {
  if (e.buttons || !bar.hidden || (open && !open.hover)) return;
  const on = L.litAt(e);
  if (!on) return leave();
  stay();
  show(on.id, on.at, true);
});
$('#cli-body').addEventListener('mouseleave', leave);

document.addEventListener(
  'mousedown',
  (e) => {
    if (!bar.contains(e.target)) hideBar();
    if (!card.contains(e.target)) close();
  },
  true
);
addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !open) return;
    close();
    e.preventDefault();
    e.stopImmediatePropagation(); // it is not for cc
  },
  true
);

// ---------- what there is ----------
L.asides = () => (of === st.cur ? all : []);
async function load() {
  const id = st.cur;
  if (id !== of) {
    hideBar();
    close();
    all = [];
    of = id;
  }
  if (!id) return;
  const j = await api('/api/asides?of=' + id).catch(() => null);
  if (!j || id !== st.cur) return;
  all = j.asides;
  if (open) draw();
  L.lightCli();
}
L.on('asides', load);
L.on('head', () => st.cur !== of && load());
void load();
