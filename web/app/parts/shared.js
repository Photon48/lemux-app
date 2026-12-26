// shared: the folder's artifacts and who owns them, the open session's own, and the Shared
// column. Handed the page as window.lemux (see the end of app.js).
const L = window.lemux;
const { h, $, st, api, draw, carry, change, nameOf, byId } = L;

let files = []; // in Shared
const arts = () => st.shop.artifacts ?? [];
const lab = (textContent) => h('span', { className: 'lab', textContent });

const FILE =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5v10H4z"/><path d="M9.5 1.5v3h3"/></svg>';
const fileIcon = () => h('span', { className: 'di', innerHTML: FILE });
// what cc did with it is known for the open session only, and looked up when the mark is hovered
const icon = (a) =>
  L.artIcon({
    ...a,
    get did() {
      return st.arts.find((x) => (x.slug ? x.slug === a.slug : x.url === a.url))?.did;
    },
  });
const cross = (title, run) =>
  h('button', {
    className: 'x',
    textContent: '×',
    title,
    onclick: (e) => {
      e.stopPropagation();
      $('#menu').hidden = true;
      run();
    },
  });

// ---------- what can be dragged where ----------
const col = $('#shared');
const intoShared = (el, run) =>
  el.closest('#shared') && { el: col, says: 'Share with every session', run: () => (show('specs'), run()) };
// onto the conversation: its name goes into the prompt
const intoPrompt = (el, thing) =>
  st.cur &&
  el.closest('#work') && {
    el: $('#work'),
    says: 'Put it in the prompt',
    run: () => L.bring(st.cur, [thing]),
  };
const carryArt = (el, a) =>
  carry(el, {
    name: a.title,
    places: '#tree .row[data-id], #shared, #work',
    onto(x) {
      if (x.closest('#work')) return a.url ? intoPrompt(x, { artifact: a.key }) : null;
      if (a.shared) return null; // every session has it already
      const to = byId(x.closest('#tree .row[data-id]')?.dataset.id);
      if (!to) return intoShared(x, () => change('share', { artifact: a.key, on: true }));
      if (to.archived || a.owners.includes(to.id)) return null;
      const run = () => change('give', { artifact: a.key, session: to.id });
      return { el: x.closest('.row'), says: `Give to ${to.title}`, run };
    },
  });

// ---------- the open session's artifacts, on the left ----------
// Only what the open session owns, and what is shared with every session: an
// artifact that belongs to another session is not this one's to see listed.
const link = (a, className, ...kids) =>
  h(
    a.url ? 'a' : 'span',
    { className, title: a.title, ...(a.url ? { href: a.url, target: '_blank', rel: 'noopener' } : {}) },
    kids
  );
// What can be done with an artifact: share it with every session, or stop. Actions only; who
// owns it is on its row.
const artMenu = (a) => [
  a.shared
    ? ['Stop sharing', () => change('share', { artifact: a.key, on: false })]
    : ['Share with every session', () => change('share', { artifact: a.key, on: true })],
];
const openMenu = (a) => (e) => {
  e.preventDefault();
  e.stopPropagation();
  L.menu(e.currentTarget, artMenu(a));
};
function owners(a) {
  const [first, ...rest] = a.owners;
  const says = a.shared
    ? 'shared'
    : first
      ? nameOf(first) + (rest.length ? ` +${rest.length}` : '')
      : 'no owner';
  return h('button', {
    className: `who${a.shared ? ' all' : first ? '' : ' none'}`,
    textContent: says,
    title: a.shared ? 'Shared with every session' : a.owners.map(nameOf).join(', '),
    onclick: openMenu(a),
  });
}
function artRow(a) {
  const li = h(
    'li',
    { oncontextmenu: openMenu(a) },
    link(a, 'name', icon(a), h('span', { className: 't', textContent: a.title })),
    owners(a),
    h('button', {
      className: 'more',
      textContent: '⋯',
      title: a.shared ? 'Stop sharing' : 'Share',
      onclick: openMenu(a),
    })
  );
  li.dataset.art = a.key;
  li.firstChild.draggable = false; // the row is dragged, not the link in it
  return carryArt(li, a);
}
$('#arts-fold').onclick = () => {
  L.keepFold('arts', L.foldOf('arts') === false);
  render();
};

// ---------- what the open session has ----------
const artChip = (a) =>
  carryArt(link(a, 'schip', icon(a), h('span', { className: 't', textContent: a.title })), a);
// a long run of them is folded: the newest, then how many more
const KEEP = 3;
function chips(name, all, chip) {
  const rest = all.slice(KEEP);
  return [
    lab(name),
    ...all.slice(0, KEEP).map(chip),
    rest.length > 0 &&
      h('button', {
        className: 'schip more',
        textContent: `+${rest.length}`,
        onclick: (e) => {
          e.stopPropagation();
          L.menu(e.currentTarget, rest.map(chip));
        },
      }),
  ];
}
document.addEventListener('dragend', () => ($('#menu').hidden = true));
// ---------- the bar on the right ----------
// Two tabs: the open session's widgets (widgets.js fills it), and the project's specs with what is
// shared. Folded, it is a strip with the names of both.
const TABS = { widgets: 'Widgets', specs: 'Specs · Shared' };
let open = L.foldOf('shared') !== false; // open unless the person shut it
let tab = 'widgets';
const tabs = Object.entries(TABS).map(([key, name]) =>
  h('button', { className: 'tab', role: 'tab', textContent: name, onclick: () => show(key) })
);
const tabOf = (key) => tabs[Object.keys(TABS).indexOf(key)];
function show(key) {
  open = !!key;
  tab = key || tab;
  L.keepFold('shared', open);
  col.classList.remove('peek');
  col.classList.toggle('open', open);
  col.dataset.tab = tab;
  for (const t of tabs) t.ariaSelected = String(open && t === tabOf(tab));
  L.emit('bar');
}
L.bar = {
  show,
  showing: (key) => open && tab === key,
  light: (key, on) => tabOf(key).classList.toggle('new', on), // something came in while it was not in view
};
const [fileList, artList] = [h('div', { className: 'slist' }), h('div', { className: 'slist' })];
// Two parts, one under the other: the project's specs, which are there whichever session is
// open, and what is shared with every session. With nothing shared yet, that part says how to.
const [filesHead, artsHead] = [h('h3', { textContent: 'Files' }), h('h3', { textContent: 'Artifacts' })];
const nothingYet = h('p', {
  className: 'sempty',
  textContent: 'Drag files and artifacts here to share them with every session.',
});
const panel = h(
  'div',
  { className: 'panel', id: 'specs-shared' },
  h('div', { className: 'shut', textContent: 'Specs' }),
  $('#specs-sec'),
  h('div', { className: 'shead', textContent: 'Shared' }),
  nothingYet,
  filesHead,
  fileList,
  artsHead,
  artList
);
col.append(
  h(
    'div',
    { className: 'tabs', role: 'tablist' },
    tabs,
    h('button', {
      className: 'fold',
      textContent: '▸',
      title: 'Fold',
      ariaLabel: 'Fold',
      onclick: () => show(''),
    })
  ),
  h('div', { className: 'panel', id: 'widgets' }),
  panel
);
show(open && tab);

// (each row says what it is, so that the search bar can light it)
const marked = (el, key, value) => {
  el.dataset[key] = value;
  return el;
};
const sharedFile = (f) => {
  const row = marked(
    h(
      'div',
      { className: 'srow', title: f.name, onclick: () => L.bring(st.cur, [{ path: f.file }]) },
      fileIcon(),
      h('span', { className: 't', textContent: f.name }),
      cross(`Remove ${f.name}`, () =>
        L.confirmed(`Remove ${f.name} from Shared?`, 'No session will have it any more.', 'Remove', () =>
          change('shared/remove', { name: f.name })
        )
      )
    ),
    'file',
    f.name
  );
  return carry(row, { name: f.name, places: '#work', onto: (x) => intoPrompt(x, { path: f.file }) });
};
function sharedArt(a) {
  const name = link(a, 'name', icon(a), h('span', { className: 't', textContent: a.title }));
  name.draggable = false; // the row is dragged, not the link in it
  const stop = cross('Stop sharing it', () => change('share', { artifact: a.key, on: false }));
  return carryArt(marked(h('div', { className: 'srow' }, name, stop), 'art', a.key), a);
}

// It opens under anything that can be dropped on it, over the page so that nothing moves, and
// closes again if the thing is taken elsewhere.
const fromFinder = (e) => e.dataTransfer?.types.includes('Files');
const inside = (e) => col.contains(e.relatedTarget);
document.addEventListener('dragover', (e) => fromFinder(e) && col.classList.add('can'));
function over(on) {
  col.classList.toggle('over', on);
  if (!on) L.hideLabel();
}
const left = () => (col.classList.remove('can', 'peek'), over(false));
document.addEventListener('dragleave', (e) => fromFinder(e) && !e.relatedTarget && left());
document.addEventListener('drop', (e) => fromFinder(e) && left());
document.addEventListener('dragend', () => col.classList.remove('peek'));
col.addEventListener('dragover', (e) => {
  if (col.classList.contains('can') && !L.bar.showing('specs')) col.classList.add('peek');
  if (!fromFinder(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  col.classList.add('over');
  L.label(e, 'Share with every session', true);
});
col.addEventListener('dragleave', (e) => {
  if (inside(e)) return;
  col.classList.remove('peek');
  if (fromFinder(e)) over(false);
});
col.addEventListener('drop', (e) => {
  if (!fromFinder(e)) return;
  e.preventDefault();
  show('specs');
  // the drop's data must be read now: it is gone once this handler returns
  void addAll(
    [...e.dataTransfer.items]
      .filter((i) => i.kind === 'file')
      .map((i) => ({ dir: i.webkitGetAsEntry?.()?.isDirectory, file: i.getAsFile() }))
  );
});
const BIG = 20e6; // more than the page can send: the server finds the file itself
async function addOne({ dir, file }) {
  if (dir) throw new Error(`${file.name} is a folder; only files go in Shared`);
  if (file.size > BIG) {
    const items = [{ name: file.name, size: file.size, mtime: file.lastModified }];
    const [found] = (await api('/api/locate', { items })).paths;
    if (!found) throw new Error(`${file.name} is too big to bring in from there`);
    return api('/api/workshop/shared/add', { file: found });
  }
  const data = await new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result.split(',')[1] ?? '');
    r.onerror = () => fail(new Error(`${file.name} could not be read`));
    r.readAsDataURL(file);
  });
  return api('/api/workshop/shared/add', { name: file.name, data });
}
async function addAll(things) {
  const failed = [];
  for (const t of things) await addOne(t).catch((e) => failed.push(e.message)); // one refused does not stop the rest
  if (failed.length) L.toast(failed.join('. '), 5000);
  void refresh();
}

// ---------- drawing ----------
const names = (a) => [a, a.owners.map(nameOf)];
function render() {
  if (document.querySelector('.lifted')) return; // something is being dragged; drawn once it is dropped
  const all = arts();
  const shared = all.filter((a) => a.shared);
  const mine = all.filter((a) => a.owners.includes(st.cur));

  const listed = all.filter((a) => a.shared || a.owners.includes(st.cur));
  $('#arts-sec').hidden = !listed.length;
  $('#arts-sec').classList.toggle('shut', L.foldOf('arts') === false);
  draw($('#arts-fold'), listed.length, () => ['Artifacts', h('span', { textContent: listed.length })]);
  draw($('#arts'), listed.map(names), () => listed.map(artRow));

  $('#strip').hidden = !st.cur || !(st.shop.specs.length || mine.length);
  $('#strip-arts').hidden = !mine.length;
  draw($('#strip-arts'), mine, () => chips('Artifacts', mine, artChip));

  nothingYet.hidden = files.length + shared.length > 0;
  filesHead.hidden = fileList.hidden = !files.length;
  artsHead.hidden = artList.hidden = !shared.length;
  draw(fileList, files, () => files.map(sharedFile));
  draw(artList, shared, () => shared.map(sharedArt));
  L.lightHeld();
}
let asked = 0;
async function refresh() {
  const n = ++asked;
  render();
  const inShared = await api('/api/workshop/shared').catch(() => null);
  if (n !== asked) return;
  if (inShared) files = inShared.files;
  render();
}
L.on('shop', () => void refresh());
void refresh();
