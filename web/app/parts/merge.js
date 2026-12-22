// merge: a session dragged onto another folds into it. This is the question, what is said while
// the two reconcile, and the knot on the row that opens what was merged in, to look at.
// Handed the page as window.lemux (see the end of app.js).
const L = window.lemux;
const { h, $, st, api, byId, quoted } = L;
const LAYERS =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m2 6 6-3 6 3-6 3zM2 9.5l6 3 6-3"/></svg>';
const layers = () => h('span', { className: 'di', innerHTML: LAYERS });

// ---------- the gesture ----------
// is `a` the session `b` was started from, however far up?
function above(a, b) {
  const seen = new Set();
  for (let at = b; at && !seen.has(at);) {
    seen.add(at);
    at = byId(at)?.parent;
    if (at === a) return true;
  }
  return false;
}
L.mergeOnto = (s, x) => {
  const el = x.closest('#tree .row[data-id]');
  const to = el && byId(el.dataset.id);
  if (!to || to.archived || to.id === s.id) return null;
  if (above(s.id, to.id)) {
    const says = `${to.title} is a side quest of ${s.title}. Merge it the other way round.`;
    return { el, says, no: true, run: () => L.toast(says, 5000) };
  }
  return { el, says: `Merge into ${to.title}`, run: () => ask(s.id, to.id) };
};
function ask(a, b) {
  const [A, B] = [quoted(a), quoted(b)];
  L.confirmed(
    `Merge ${A} into ${B}?`,
    `The two reconcile first. ${A} then folds into ${B} with its specs and artifacts. A merge cannot be undone.`,
    'Merge',
    L.guard(() => api('/api/workshop/merge', { from: a, into: b }))
  );
}

// ---------- while it runs, and how it ended ----------
const wait = $('#work').appendChild(h('div', { className: 'merging', hidden: true }));
let was = null; // the merge that was running when last looked
const running = () => (st.shop.merging && !st.shop.merging.over ? st.shop.merging : null);
const seen = L.guard(() => api('/api/workshop/merge/seen', {}));

function show() {
  const m = st.shop.merging;
  const on = running();
  // the terminals of both are closed meanwhile: nothing may be typed into either
  wait.hidden = !on || (st.cur !== on.a && st.cur !== on.b);
  if (on) wait.replaceChildren(h('p', { textContent: `${on.says}…` }));
  rows();
  if (was && !on) void ended(was, m);
  was = on;
}
const ended = L.guard(async (ran, m) => {
  if (m?.says) L.toast(m.says, 8000);
  await L.loadList();
  if (st.cur !== ran.a && st.cur !== ran.b) return;
  await L.open(byId(st.cur) ? st.cur : ran.b); // its terminal again; the one that folded is not there any more
});

// ---------- the rows ----------
function rows() {
  for (const old of document.querySelectorAll('#tree .knot, #tree .mergenote')) old.remove();
  const m = st.shop.merging;
  for (const row of document.querySelectorAll('#tree .row[data-id]')) {
    const { id } = row.dataset;
    const n = st.shop.merged?.[id]?.length;
    if (n)
      row.querySelector('.name, input').after(
        h(
          'button',
          {
            className: 'knot',
            title: `${n} merged in`,
            onclick: (e) => {
              e.stopPropagation();
              void look(id);
            },
          },
          layers(),
          n
        )
      );
    row.classList.toggle('folding', running()?.a === id);
    if (m?.b !== id || !m.says) continue;
    row.after(
      h(
        'div',
        { className: 'mergenote' + (m.failed ? ' bad' : '') },
        h('span', { textContent: m.over ? m.says : `${m.says}…` }),
        m.over && h('button', { className: 'x', textContent: '×', title: 'Seen', onclick: seen })
      )
    );
  }
}

// ---------- what was merged in, to look at ----------
const view = $('#work').appendChild(h('section', { className: 'viewer merged', tabIndex: -1, hidden: true }));
let over = ''; // the session that was open when it was opened
const look = L.guard(async (id) => {
  const { sessions } = await api('/api/workshop/merge/in?id=' + id);
  const all = await Promise.all(sessions.map((s) => api('/api/session/' + s.id)));
  over = st.cur;
  view.replaceChildren(
    h(
      'div',
      { className: 'vhead' },
      layers(),
      h('b', { textContent: `Merged into ${L.nameOf(id)}` }),
      h('button', { className: 'act', textContent: 'Close', onclick: close })
    ),
    h(
      'div',
      { className: 'viewer-body' },
      h(
        'div',
        { className: 'col' },
        sessions.map((s, n) => [h('h2', { textContent: s.title }), all[n].turns.map(L.turnEl)])
      )
    )
  );
  view.hidden = false;
  L.under(true);
  view.focus();
});
function close() {
  if (view.hidden) return;
  view.hidden = true;
  view.replaceChildren();
  if ($('#viewer').hidden) L.under(false);
}
document.addEventListener('keydown', (e) => e.key === 'Escape' && $('#veil').hidden && close());
$('#tree').addEventListener('click', (e) => e.target.closest('.row') && close());

L.on('shop', show);
L.on('list', () => {
  if (over !== st.cur) close();
  rows();
});
show();
