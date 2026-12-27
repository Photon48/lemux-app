// lemux-app — the page: the folder's sessions on the left, one of them on the right.
import { marked } from '/vendor/marked.js';

const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return e;
}
// The word the server hands this page, and no session: with it a request is the person's own.
// It comes once, in the page lemux-app itself opened, and is kept for this address only.
const handed = document.querySelector('meta[name="lemux-page"]')?.content;
if (handed) localStorage.setItem('lemux-page', handed);
if (new URLSearchParams(location.search).has('k')) {
  const q = new URLSearchParams(location.search);
  q.delete('k');
  history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : ''));
}
async function api(path, body, signal) {
  const headers = {
    'content-type': 'application/json',
    'x-lemux-page': localStorage.getItem('lemux-page') ?? '',
  };
  const r = await fetch(path, body && { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (r.status === 403 && body && path !== '/api/show') {
    // lemux-app was started again since this page was opened: it opens the page afresh, as the person's
    await fetch('/api/show', { method: 'POST', body: '{}' });
    throw new Error('lemux-app was restarted. It has opened this page again; carry on there.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
let toastTimer;
function toast(text, ms = 2200) {
  $('#toast').textContent = text;
  $('#toast').classList.remove('ask');
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), ms);
}
// said at the bottom with one thing to press, for a few seconds: a way back from what was just done
function undoable(text, label, run, ms = 10_000) {
  const t = $('#toast');
  const off = () => t.classList.remove('on', 'ask');
  t.replaceChildren(text, h('button', { textContent: label, onclick: () => (off(), run()) }));
  t.classList.add('on', 'ask');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(off, ms);
}
// an action the person started: whatever goes wrong is said, not thrown away
const guard =
  (fn) =>
  (...a) =>
    Promise.resolve()
      .then(() => fn(...a))
      .catch((e) => toast(e.message, 5000));

const st = {
  dir: '',
  sessions: [],
  cur: '',
  fork: '',
  arts: [], // the open session's artifacts
  shop: { groups: [], specs: [], asks: [] }, // the folder's specs, and what sessions ask for
  branches: [],
  branch: localStorage.getItem('lemux-app:branch') || '', // the one the list is showing
};
let showOld = false;
const byId = (id) => st.sessions.find((s) => s.id === id);
const folder = () => st.dir.split('/').pop() || st.dir;
const STATES = {
  busy: 'working',
  open: 'open',
  idle: 'idle',
};

// ---------- branches ----------
// A branch is a git branch in a folder of its own. The list shows one branch
// at a time; the switcher above it goes across.
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const icon = () =>
  h('span', {
    className: 'bi',
    innerHTML:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"/></svg>',
  });
const def = () => st.branches.find((b) => b.def) || { name: '' };
const hasBranches = () => st.branches.length > 1 || !!def().name; // a folder that is not in git has none
const onBranch = (name) => st.sessions.filter((s) => s.branch === name && !s.archived);
// started on this branch and moved to another: this one keeps a way to where they went
const movedFrom = (name) => st.sessions.filter((s) => !s.archived && s.from === name && s.branch !== name);
const dotOf = (s) => (s.state !== 'idle' ? s.state : s.live ? 'open' : 'idle');
const stateOf = (name) => ['busy', 'open'].find((k) => onBranch(name).some((s) => dotOf(s) === k)) || 'idle';
const done = (b) => b.merged || b.gone;
function ago(t) {
  const d = Math.round((midnight(Date.now()) - midnight(t)) / 864e5);
  return d < 1 ? 'today' : d < 2 ? 'yesterday' : `${d} days ago`;
}
function summary(b) {
  const out = movedFrom(b.name).length;
  if (b.def)
    return `default · ${plural(onBranch(b.name).length, 'session')}${out ? ` · ${out} moved out to branches` : ''}`;
  if (b.gone) return 'its folder was removed';
  if (b.merged) return `merged into ${def().name}`;
  const changed = b.changed ? `${plural(b.changed, 'file')} changed` : 'clean';
  return `${b.ahead} ahead · ${b.behind} behind ${def().name} · ${changed}`;
}
function go(name) {
  st.branch = name;
  localStorage.setItem('lemux-app:branch', name);
  renderList();
  renderHead();
}
// the row someone was just sent to
function flash(id) {
  const row = document.querySelector(`#tree [data-id="${id}"]`);
  row?.closest('details')?.setAttribute('open', '');
  row?.classList.add('flash');
  row?.scrollIntoView({ block: 'nearest' });
}

// The switcher: every branch, the way GitHub lists them. Merged ones can be deleted.
const drop = $('#bdrop');
const hideDrop = () => (drop.hidden = true);
function branchRow(b) {
  const ss = onBranch(b.name);
  const tag = b.def ? 'default' : b.gone ? 'removed' : b.merged ? 'merged' : '';
  const el = h(
    'div',
    {
      className: `brow${b.name === st.branch ? ' cur' : ''}${done(b) ? ' mg' : ''}`,
      onclick: () => go(b.name),
    },
    h('span', { className: 'dot ' + stateOf(b.name) }),
    h(
      'span',
      { className: 'n' },
      icon(),
      ' ' + b.name,
      tag && h('span', { className: 'btag', textContent: tag })
    ),
    done(b)
      ? deleteBranch(b)
      : h('span', {
          className: 'w',
          textContent: plural(ss.length, 'session') + (ss[0] ? ' · ' + ago(ss[0].mtime) : ''),
        }),
    h('span'),
    h('span', {
      className: 'ds',
      textContent: ss[0]?.title || (b.def ? 'the project folder' : 'no sessions yet'),
    }),
    h('span', {
      className: 'ct',
      textContent: b.def || done(b) ? '' : `${b.ahead} ahead · ${b.behind} behind`,
    })
  );
  el.dataset.f = `${b.name} ${ss[0]?.title || ''}`.toLowerCase();
  return el;
}
const deleteBranch = (b) =>
  h('button', {
    className: 'bdel',
    textContent: 'delete',
    title: 'The branch and its folder go; its sessions are archived',
    onclick: (e) => {
      e.stopPropagation();
      sure(e.currentTarget, 'sure?', () => {
        hideDrop();
        if (st.branch === b.name) go(def().name);
        void act('/api/branch/delete', { name: b.name });
      });
    },
  });
function showDrop() {
  const find = h('input', {
    className: 'bfind',
    placeholder: 'Find a branch…',
    autocomplete: 'off',
    oninput: () => {
      for (const r of drop.querySelectorAll('.brow'))
        r.hidden = !r.dataset.f.includes(find.value.trim().toLowerCase());
    },
    onkeydown: (e) => {
      if (e.key === 'Escape') hideDrop();
      if (e.key === 'Enter') drop.querySelector('.brow:not([hidden])')?.click();
    },
  });
  const name = h('input', {
    className: 'bfind',
    placeholder: 'Name the new branch, then Enter',
    autocomplete: 'off',
    onkeydown: guard(async (e) => {
      if (e.key === 'Escape') hideDrop();
      if (e.key !== 'Enter' || !name.value.trim()) return;
      const made = await api('/api/branch', { name: name.value });
      await loadList();
      go(made.name);
      hideDrop();
    }),
  });
  const add = h('button', {
    className: 'bnew',
    textContent: '+ new branch…',
    title: `A git branch in a folder of its own, cut from ${def().name}`,
    onclick: () => (add.replaceWith(name), name.focus()),
  });
  const merged = st.branches.filter(done);
  drop.replaceChildren(
    find,
    ...st.branches.filter((b) => !done(b)).map(branchRow),
    ...(merged.length
      ? [h('div', { className: 'bsep', textContent: 'Merged' }), ...merged.map(branchRow)]
      : []),
    add
  );
  drop.hidden = false;
  find.focus();
}
$('#bwrap').onclick = (e) => {
  e.stopPropagation(); // what is clicked in it may be gone by the time the page hears of the click
  if (e.target.closest('#bsw')) return drop.hidden ? showDrop() : hideDrop();
  if (e.target.closest('.brow')) hideDrop();
};
document.addEventListener('click', hideDrop);

// ---------- what cc writes ----------
const esc = (s) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
marked.use({ renderer: { html: (t) => esc(t.text ?? '') } }); // raw HTML in an answer is shown, never run
function md(text) {
  const e = h('div', { className: 'md', innerHTML: marked.parse(text) });
  for (const a of e.querySelectorAll('a')) {
    if (!/^(https?:|mailto:)/i.test(a.getAttribute('href') || '')) a.removeAttribute('href');
    Object.assign(a, { target: '_blank', rel: 'noopener' });
  }
  for (const i of e.querySelectorAll('img'))
    if (!/^(https?:|data:image\/)/i.test(i.getAttribute('src') || '')) i.remove();
  return e;
}

const pre = (text, className = '') => h('pre', { className, textContent: text });
const lines = (text, className, mark) =>
  String(text ?? '')
    .split('\n')
    .map((l) => h('span', { className, textContent: mark + l }));

// One tool call opened up: what it was asked, then what came back.
function detail(b) {
  const i = b.input || {};
  const out = [];
  if (b.name === 'Edit')
    out.push(h('pre', {}, lines(i.old_string, 'del', '- '), lines(i.new_string, 'add', '+ ')));
  else if (b.name === 'Bash') out.push(pre('$ ' + (i.command || '')));
  else if (b.name === 'TodoWrite' && Array.isArray(i.todos))
    out.push(
      pre(
        i.todos.map((t) => `${{ completed: '☑', in_progress: '◐' }[t.status] || '☐'} ${t.content}`).join('\n')
      )
    );
  else if (Object.keys(i).length)
    out.push(
      pre(
        Object.entries(i)
          .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
          .join('\n')
      )
    );
  if (b.result) out.push(pre(b.result, b.isError ? 'err' : ''));
  return out;
}

// ---------- artifacts ----------
// Every kind of claude.ai artifact has its own mark; hovering it says which kind
// it is and what cc did with it.
const KINDS = {
  page: [
    'Page',
    'A web page',
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6h12M4 4.5h.01M5.5 4.5h.01"/>',
  ],
  slides: [
    'Slides',
    'A deck to present',
    '<rect x="2" y="2.5" width="12" height="8" rx="1"/><path d="M8 10.5v3M5.5 13.5h5"/>',
  ],
  design: [
    'Design',
    'Screens and mock-ups on a canvas',
    '<rect x="2" y="2" width="7" height="9" rx="1"/><rect x="10.5" y="5" width="3.5" height="9" rx="1"/><path d="M4 13.5h4"/>',
  ],
  'design-system': [
    'Design system',
    'Colours, type and components',
    '<circle cx="5" cy="5" r="2.5"/><circle cx="11" cy="5" r="2.5"/><rect x="2.5" y="9.5" width="11" height="4" rx="1"/>',
  ],
  data: [
    'Data',
    'Charts, numbers and tables',
    '<path d="M2 13.5h12"/><rect x="3" y="8" width="2.5" height="5.5"/><rect x="6.75" y="4" width="2.5" height="9.5"/><rect x="10.5" y="6.5" width="2.5" height="7"/>',
  ],
  docs: [
    'Doc',
    'A document to read and edit together',
    '<path d="M4 1.5h5.5L12.5 4.5v10h-8.5z"/><path d="M9.5 1.5v3h3M6 8h4.5M6 10.5h4.5"/>',
  ],
  sheets: [
    'Sheet',
    'A spreadsheet',
    '<rect x="2" y="2.5" width="12" height="11" rx="1"/><path d="M2 6.25h12M2 9.75h12M6 2.5v11M10 2.5v11"/>',
  ],
  whiteboard: [
    'Whiteboard',
    'Ideas on a board people move around together',
    '<rect x="1.5" y="2.5" width="13" height="10" rx="1"/><rect x="3.5" y="4.5" width="3.5" height="3.5"/><path d="M9 9.5c1-1.5 2-1.5 3.5-.5M6 14l1-1.5M10 14l-1-1.5"/>',
  ],
  widget: [
    'Widget',
    'A home screen widget',
    '<rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/>',
  ],
  science: [
    'Science file',
    'A figure or paper from Claude Science',
    '<path d="M6 1.5h4M6.75 1.5v4.5L2.75 13a1 1 0 0 0 .9 1.5h8.7a1 1 0 0 0 .9-1.5L9.25 6V1.5M4.5 10h7"/>',
  ],
  artifact: [
    'Artifact',
    'A claude.ai artifact; what kind is not known here',
    '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M6.5 9.5l3-3M7 6.5h2.5V9"/>',
  ],
};
const DID = {
  made: 'cc made it here',
  edited: 'cc changed it here',
  opened: 'cc looked at it here',
  linked: 'linked in the conversation',
};
const kindOf = (a) => KINDS[a.kind] || KINDS.artifact;
const tip = h('div', { className: 'tip', role: 'tooltip', hidden: true });
document.body.append(tip);
function showTip(el, a) {
  const [name, about] = kindOf(a);
  tip.replaceChildren(
    h('b', { textContent: name }),
    h('span', { textContent: about }),
    DID[a.did] && h('i', { textContent: DID[a.did] })
  );
  tip.hidden = false;
  // beside the row, so its name stays readable
  const r = el.getBoundingClientRect();
  const row = (el.closest('li') || el.parentElement).getBoundingClientRect();
  const y = Math.min(r.top - 6, innerHeight - tip.offsetHeight - 8);
  const x = Math.min(row.right + 8, innerWidth - tip.offsetWidth - 8);
  Object.assign(tip.style, { left: `${x}px`, top: `${Math.max(8, y)}px` });
}
const artIcon = (a) => {
  const [name] = kindOf(a);
  const el = h('span', {
    className: `ic k-${KINDS[a.kind] ? a.kind : 'artifact'}`,
    ariaLabel: name,
    innerHTML: `<svg viewBox="0 0 16 16" aria-hidden="true">${kindOf(a)[2]}</svg>`,
  });
  el.onpointerenter = () => showTip(el, a);
  el.onpointerleave = () => (tip.hidden = true);
  return el;
};
const artCard = (a) =>
  h(
    'a',
    { className: 'artcard', href: a.url, target: '_blank', rel: 'noopener' },
    artIcon({ ...a, ...st.arts.find((x) => x.slug && x.slug === a.slug) }),
    h('span', { className: 't', textContent: a.title || 'untitled artifact' }),
    h('span', { className: 'go', textContent: 'open ↗' })
  );
// the open session's artifacts, its side quests' parents' included: what cc did with each.
// The list on the left is the whole folder's (parts/shared.js).
async function loadArts(id = st.cur) {
  if (!id) return;
  const j = await api('/api/artifacts/' + id).catch(() => null);
  if (!j || id !== st.cur) return;
  st.arts = j.artifacts;
}

const reEsc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const said = (t) => t.blocks.map((b) => b.text || '').join('\n\n');
const stopped = (t) => t.role === 'user' && said(t).startsWith('[Request interrupted by user'); // the CLI's own note

// one turn of a conversation, to read
function turnEl(t) {
  const who = (name) => h('div', { className: 'who', textContent: name });
  if (stopped(t))
    return h('div', { className: 'turn' }, who(''), h('div', { className: 'empty', textContent: 'Stopped' }));
  if (t.role === 'user')
    return h(
      'div',
      { className: 'turn user' },
      who('you'),
      h('div', { className: 'txt', textContent: said(t) })
    );
  const body = h('div', { className: 'txt' });
  const arts = new Map();
  let steps = null;
  for (const b of t.blocks) {
    if (b.kind === 'text') {
      steps = null;
      body.append(md(b.text));
      continue;
    }
    if (!steps) body.append((steps = h('details', { className: 'steps' }, h('summary'))));
    const name = b.name.replace(/^mcp__/, '').replace(/__/g, ' · ');
    const step = h(
      'details',
      { className: 'step' + (b.isError ? ' bad' : '') },
      h('summary', {}, h('span', { className: 'chip tool', textContent: name }), ' ' + (b.summary || ''))
    );
    step.addEventListener(
      'toggle',
      () => step.open && step.children.length === 1 && step.append(...detail(b))
    );
    steps.append(step);
    if (b.artifact?.url) arts.set(b.artifact.slug || b.artifact.url, b.artifact);
  }
  for (const s of body.querySelectorAll('.steps')) {
    const n = s.children.length - 1;
    s.firstChild.append(
      h('b', { textContent: `Worked through ${n} step${n > 1 ? 's' : ''}` }),
      ' · ' + s.lastChild.firstChild.textContent
    );
  }
  body.append(...[...arts.values()].map(artCard));
  return h('div', { className: 'turn' }, who('cc'), body);
}

// ---------- specs ----------
// The folder's specs, by status. One session at most holds a spec and can edit it; others can be
// let read it. All of it changes by the person's hand only: a spec dragged onto something, or a
// session's request answered.
const DOC =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12 4v10.5H4z"/><path d="M6 7h4M6 9.5h4M6 12h2.5"/></svg>';
const docIcon = () => h('span', { className: 'di', innerHTML: DOC });
const specBy = (name) => st.shop.specs.find((s) => s.name === name);
const groupOf = (s) => st.shop.groups.find((g) => g.key === s.group) || {};
const nameOf = (id) =>
  byId(id)?.title || (id !== st.cur ? 'a session that is gone' : st.fork ? 'new side quest' : 'new session');
const quoted = (id) => `"${nameOf(id)}"`; // in a question, as the server words them
const canRead = (s, id) => groupOf(s).open || s.holder === id || s.readers.includes(id);
// How far along: the app's record of it. A Draft has none, and neither has a spec that was never
// started. It changes while the spec is In progress; in To do and Staging it stands still.
const sofar = (s) => (s.group === 'wip' ? undefined : (s.progress ?? { done: 100 }[s.group]));
const still = (s) => s.group === 'todo' || s.group === 'staging';
const percent = (s) => sofar(s) != null && h('span', { className: 'pct', textContent: `${sofar(s)}%` });
const progress = (s) =>
  sofar(s) != null &&
  h('span', { className: 'bar' + (still(s) ? ' still' : '') }, h('i', { style: `width:${sofar(s)}%` }));
// Its status, as a list to pick another from. A status it cannot go to from here is greyed, and
// says why: the same table the drag and a session's own command are held to.
const statusPick = (s) =>
  h(
    'select',
    {
      className: 'status',
      title: 'Status',
      onclick: (e) => e.stopPropagation(),
      onchange: (e) => void moveTo(s.name, e.target.value),
    },
    st.shop.groups.map((g) =>
      h('option', {
        value: g.key,
        textContent: g.name,
        selected: g.key === s.group,
        disabled: !!s.moves?.[g.key],
        title: s.moves?.[g.key] || '',
      })
    )
  );
// what is to be seen about a spec beside its name: something wrong with it, or who has its text open
const mark = (kind, says, why, act) =>
  h(
    'span',
    { className: 'mark ' + kind, title: why },
    says,
    act &&
      h('button', {
        textContent: act[0],
        onclick: (e) => {
          e.stopPropagation();
          act[1]();
        },
      })
  );
const marksOf = (s) =>
  [
    s.stray &&
      mark('bad', 'moved outside the app', s.stray.why, [
        'Put it back',
        () => change('back', { spec: s.name }),
      ]),
    s.twin &&
      mark(
        'bad',
        'two specs have this name',
        'Two specs with one name share one record. Rename one of them.'
      ),
    s.says &&
      mark(
        'bad',
        `its text says a ${s.says === 'status' ? 'status' : 'percent'}`,
        'A spec’s text says no status and no percent: the folder is the status and the app keeps the percent. Take the line out.'
      ),
    s.group === 'doing' && !s.holder && mark('warn', 'no session is building it', 'Drag it onto a session.'),
    ...(s.overrides ?? []).map((o) =>
      mark('warn', `text open: ${nameOf(o.by)}`, `Under an override: ${o.why}`)
    ),
    s.collision &&
      mark(
        'bad',
        'collision with main',
        `Main and this spec changed the same lines: ${s.collision.join(', ')}. Its session settles it.`
      ),
    s.unsent && mark('warn', 'saved, not sent', `Saved on this machine. The next save sends it. ${s.unsent}`),
    s.saved &&
      !s.unsent &&
      !s.collision &&
      mark('', 'saved', `Saved ${when(s.saved)}${s.pr ? `, in pull request ${s.pr}` : ''}`),
  ].filter(Boolean);

// drawn again only when what it says has changed: no blink, and no button gone from under a click
const drawn = new Map();
function draw(el, about, make) {
  const now = JSON.stringify(about);
  if (drawn.get(el) === now) return;
  drawn.set(el, now);
  el.replaceChildren(...make().filter(Boolean));
}

let shopAsked = 0;
async function loadShop() {
  const n = ++shopAsked;
  const j = await api('/api/workshop').catch(() => null);
  if (!j || n !== shopAsked) return;
  // a session moved a spec since the page last looked: said once, whichever session is open
  const before = new Map((st.shop.specs ?? []).map((s) => [s.name, s.moved?.at]));
  if (shopAsked > 1 && st.shop.groups)
    for (const s of j.specs)
      if (s.moved && before.get(s.name) !== s.moved.at)
        toast(
          `“${nameOf(s.moved.by)}” moved ${s.name} to ${j.groups.find((g) => g.key === s.group).name}`,
          5000
        );
  st.shop = j;
  renderShop();
  void readSpec();
}
const change = guard(async (what, body) => {
  try {
    const r = await api('/api/workshop/' + what, body);
    if (r?.says) toast(r.says, 8000);
    return r;
  } finally {
    await loadShop();
  }
});

function renderShop() {
  renderAsks();
  if (carried) return; // redrawn once it is dropped
  const { groups, specs } = st.shop;
  $('#specs-sec').hidden = !specs.length;
  draw($('#specs'), [groups, specs.map((s) => [s, s.holder && nameOf(s.holder)])], () =>
    groups.map((g) => {
      const mine = specs.filter((s) => s.group === g.key);
      const d = h(
        'details',
        { className: 'sgroup' },
        h('summary', {}, g.name, h('span', { textContent: mine.length })),
        mine.map(specRow)
      );
      d.dataset.group = g.key;
      const key = 'spec:' + g.key;
      return folds(d, key, opened[key] ?? ['wip', 'doing'].includes(g.key));
    })
  );
  const held = specs.filter((s) => s.holder === st.cur);
  const read = specs.filter((s) => s.readers.includes(st.cur));
  $('#strip-specs').hidden = !specs.length;
  const code = st.shop.code?.[st.cur];
  const coded = st.shop.coded?.[st.cur] ?? [];
  draw($('#strip-specs'), [st.cur, held, read, code, coded], () => [
    h('span', { className: 'lab', textContent: 'Specs' }),
    ...held.map((s) => specChip(s, percent(s))),
    ...read.map((s) => specChip(s, h('i', { textContent: 'read' }))),
    !held.length && !read.length && h('span', { className: 'lab', textContent: 'none' }),
    // code follows the spec: open while this session builds a spec that is In progress, or while
    // it has an override open for a change outside one
    h('span', { className: 'lab', textContent: 'Code' }),
    h('span', {
      className: 'schip code ' + (code ? 'open' : 'shut'),
      textContent: !code
        ? 'locked'
        : code.spec
          ? `open · ${code.branch || 'main checkout'}`
          : 'open · override',
      title: [
        !code
          ? 'This session cannot change the project’s files: it holds no spec that is In progress.'
          : code.spec
            ? `It builds ${code.spec}, and can change files on that spec’s branch.`
            : `It opened code on ${code.branch || 'the main checkout'} for this turn, for a change outside a spec: ${code.why}`,
        ...(coded.length ? ['', 'Its last overrides:'] : []),
        ...coded.map((o) => `${new Date(o.at).toLocaleString()} · ${o.branch || 'main checkout'} · ${o.why}`),
      ].join('\n'),
    }),
  ]);
  renderViewer();
  lightHeld();
  window.lemux?.emit('shop'); // not there yet the first time: each part draws itself as it loads
}
const specRow = (s) =>
  carrySpec(
    h(
      'div',
      { className: 'spec', onclick: () => openSpec(s.name) },
      h('span', { className: 'name', textContent: s.name, title: s.name }),
      percent(s),
      // under the name: the session that has it, if one does, and how far along it is
      h(
        'span',
        { className: 'under' },
        s.holder && h('span', { className: 'who', textContent: nameOf(s.holder) }),
        progress(s)
      ),
      h('span', { className: 'marks' }, marksOf(s))
    ),
    s
  );
const specChip = (s, more) =>
  carrySpec(
    h(
      'button',
      { className: 'schip', title: s.name, onclick: () => openSpec(s.name) },
      docIcon(),
      h('span', { className: 'name', textContent: s.name }),
      more
    ),
    s
  );

// Pointing at a spec lights the session that holds it, and at an artifact the sessions that own
// it; pointing at a session, the specs it holds and the artifacts it owns.
let pointed = {};
const ownersOf = (key) => st.shop.artifacts?.find((a) => a.key === key)?.owners ?? [];
function lightHeld() {
  const have = pointed.spec ? [specBy(pointed.spec)?.holder] : pointed.art ? ownersOf(pointed.art) : [];
  for (const r of document.querySelectorAll('#tree .row[data-id]'))
    r.classList.toggle('rel', have.includes(r.dataset.id));
  for (const r of document.querySelectorAll('#arts [data-art]'))
    r.classList.toggle('rel', !!pointed.session && ownersOf(r.dataset.art).includes(pointed.session));
  for (const r of document.querySelectorAll('#specs .spec'))
    r.classList.toggle('rel', !!pointed.session && specBy(r.dataset.spec)?.holder === pointed.session);
}
$('.side').addEventListener('mouseover', (e) => {
  const [spec, session, art] = [
    e.target.closest('.spec')?.dataset.spec,
    e.target.closest('#tree .row')?.dataset.id,
    e.target.closest('#arts [data-art]')?.dataset.art,
  ];
  if (spec === pointed.spec && session === pointed.session && art === pointed.art) return;
  pointed = { spec, session, art };
  lightHeld();
});
$('.side').addEventListener('mouseleave', () => {
  pointed = {};
  lightHeld();
});

// The viewer lies over the working area. What is under it keeps its size and runs on, and takes
// no keys meanwhile.
const viewer = $('#viewer');
let viewing = ''; // the spec's name
let written = ''; // its markdown, as last read
let past = []; // its history: every move, override and rename
const under = (on) => ($('#cli').inert = on);
const openSpec = guard(async (name) => {
  viewing = name;
  const s = await api('/api/workshop/spec?name=' + encodeURIComponent(name)).catch((e) => {
    if (viewing === name) closeSpec();
    throw e;
  });
  if (viewing !== name) return;
  written = s.text;
  past = s.history ?? [];
  hideBar();
  viewer.hidden = false;
  under(true);
  renderViewer();
  $('#viewer-body').scrollTop = 0;
  viewer.focus();
});
function closeSpec() {
  viewing = '';
  if (viewer.hidden) return;
  viewer.hidden = true;
  under(false);
  cli?.x?.focus();
}
// its holder may be writing it while it is open
async function readSpec() {
  const name = viewing;
  if (!name || viewer.hidden) return;
  if (!specBy(name)) return closeSpec();
  const s = await api('/api/workshop/spec?name=' + encodeURIComponent(name)).catch(() => null);
  if (!s || viewing !== name) return;
  written = s.text;
  past = s.history ?? [];
  renderViewer();
}
// one line of a spec's history, in words
const when = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
function pastLine(e) {
  const at = e.progress == null ? '' : ` at ${e.progress}%`;
  const did =
    e.what === 'move'
      ? `moved it from ${e.fromName} to ${e.toName}${at}`
      : e.what === 'override'
        ? `opened its text under an override: ${e.why}`
        : e.what === 'put back'
          ? `put it back in ${e.toName}`
          : e.what === 'pass'
            ? `passed it to ${e.to_who}`
            : e.what === 'rename'
              ? `renamed it from ${e.why}`
              : e.what === 'back'
                ? `went back to ${e.why}, from ${e.progress}%`
                : e.what;
  return h('li', {}, h('span', { className: 'lab', textContent: when(e.at) }), ` ${e.who} ${did}`);
}
// renamed by the app, so that it keeps its session, its percent and its history
function renameSpec(s) {
  const b = $('#viewer-head .vhead b');
  const base = s.name.split('/').pop().replace(/\.md$/, '');
  const input = h('input', { className: 'rn', value: base, ariaLabel: 'The spec’s new name' });
  const back = () => {
    drawn.delete($('#viewer-head'));
    renderViewer();
  };
  input.onkeydown = guard(async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return back();
    if (e.key !== 'Enter') return;
    const r = await api('/api/workshop/rename', { spec: s.name, to: input.value }).finally(back);
    if (r.name) viewing = r.name;
    await loadShop();
  });
  input.onblur = back;
  b.replaceChildren(input);
  input.focus();
  input.select();
}
// the percent is in the header, so its line is not repeated in the text
const withoutProgress = (t) => {
  const all = t.split('\n');
  const at = all.findIndex((l, n) => n < 12 && /^progress:\s*\d{1,3}\s*%?\s*$/i.test(l));
  if (at >= 0) all.splice(at, 1);
  return all.join('\n').replace(/^\s*---\n\s*---\n/, '');
};
function renderViewer() {
  const s = specBy(viewing);
  if (viewer.hidden || !s) return;
  const g = groupOf(s);
  draw($('#viewer-head'), [s, nameOf(s.holder), s.readers.map(nameOf)], () => [
    h(
      'div',
      { className: 'vhead' },
      docIcon(),
      h('b', { title: s.file }, h('span', { textContent: g.folder + '/' }), s.name),
      progress(s),
      percent(s),
      h('button', { className: 'act', textContent: 'Rename', onclick: () => renameSpec(s) }),
      h('button', { className: 'act', textContent: 'Close', onclick: closeSpec })
    ),
    h(
      'div',
      { className: 'strip' },
      h('span', { className: 'lab', textContent: 'Status' }),
      statusPick(s),
      s.branch && h('span', { className: 'lab', textContent: `built on the branch ${s.branch}` }),
      marksOf(s)
    ),
    g.held &&
      h(
        'div',
        { className: 'strip' },
        h('span', { className: 'lab', textContent: 'Session' }),
        h('span', {
          className: 'schip' + (s.holder ? '' : ' none'),
          textContent: s.holder ? nameOf(s.holder) : 'no session',
        }),
        // nobody has it: the session that last edited it, as a hint for who to hand it to
        !s.holder &&
          byId(s.last) &&
          h('span', { className: 'lab', textContent: `last edited by ${nameOf(s.last)}` }),
        !g.open && h('span', { className: 'lab', textContent: 'Readers' }),
        s.readers.map((id) =>
          h(
            'span',
            { className: 'schip' },
            h('span', { className: 'name', textContent: nameOf(id) }),
            h('button', {
              className: 'x',
              textContent: '×',
              title: `${nameOf(id)} can no longer read it`,
              onclick: () => change('read', { spec: s.name, session: id, on: false }),
            })
          )
        ),
        !g.open && !s.readers.length && h('span', { className: 'lab', textContent: 'none' }),
        g.open && h('span', { className: 'lab', textContent: 'every session can read it' })
      ),
  ]);
  draw($('#viewer-body'), [s.name, written, past], () => [
    md(withoutProgress(written)),
    // why it is where it is: every move, override and rename, newest first
    past.length > 0 &&
      h(
        'details',
        { className: 'past' },
        h('summary', {}, 'History', h('span', { textContent: past.length })),
        h('ul', {}, [...past].reverse().map(pastLine))
      ),
  ]);
}

// ---------- dragging a spec ----------
// Or an artifact, or a file: anything with a name, the places it may go (a selector), and
// onto(el), which says what dropping it on that element does; nothing where it cannot go.
let carried = null; // the thing being dragged
let aimed = null; // where it would be dropped now, and what that does
const ghost = document.body.appendChild(h('div', { className: 'ghost', hidden: true }));
const blank = document.body.appendChild(h('div', { className: 'drag-blank' })); // the label is the drag's picture
function carrySpec(el, s) {
  el.dataset.spec = s.name;
  const places = '#tree .row[data-id], .sgroup, #work';
  return carry(el, { name: s.name, places, onto: (x) => dropOn(s, x) });
}
function carry(el, thing) {
  el.draggable = true;
  el.ondragstart = (e) => lift(e, el, thing);
  return el;
}
function lift(e, el, thing) {
  e.dataTransfer.setData('application/x-lemux-thing', thing.name);
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setDragImage(blank, 0, 0);
  carried = thing;
  pointed = {};
  lightHeld();
  el.classList.add('lifted');
  for (const x of document.querySelectorAll(thing.places)) x.classList.toggle('can', goes(thing.onto(x)));
}
// a place may take it only to say why not (`no`)
const goes = (at) => !!at && !at.no;
// one session: onto another it merges (parts/merge.js), onto the conversation it is brought in
const sessionCarried = (s) => ({
  name: s.title,
  places: '#tree .row[data-id], #work',
  onto: (x) =>
    !x.closest('.main')
      ? window.lemux?.mergeOnto?.(s, x)
      : s.id !== st.cur && { el: $('#work'), says: `Bring in ${s.title}`, run: () => bringIn([s]) },
});
// what dropping this spec on that element does; nothing where it cannot go
function dropOn(s, el) {
  const row = el.closest('#tree .row[data-id]');
  if (row) {
    const to = byId(row.dataset.id);
    if (!to || to.archived || s.group === 'done' || s.holder === to.id) return null;
    return { el: row, says: `Pass to ${to.title}`, run: () => pass(s.name, to.id) };
  }
  const group = el.closest('.sgroup');
  if (group) {
    const to = st.shop.groups.find((g) => g.key === group.dataset.group);
    if (!to || to.key === s.group) return null;
    // not a move the table has: said at the pointer, and again if it is dropped there all the same
    const no = specBy(s.name)?.moves?.[to.key];
    if (no) return { el: group, says: no, no: true, run: () => toast(no, 6000) };
    return { el: group, says: `Move to ${to.name}`, run: () => moveTo(s.name, to.key) };
  }
  const work = el.closest('#work');
  if (!work || !st.cur) return null;
  const says = canRead(s, st.cur) ? 'Put it in the prompt' : `Let ${nameOf(st.cur)} read it`;
  return { el: work, says, run: () => bringSpec(s.name) };
}
function aim(at) {
  if (aimed?.el !== at?.el) {
    aimed?.el.classList.remove('over');
    if (goes(at)) at.el.classList.add('over');
  }
  aimed = at;
}
document.addEventListener('dragover', (e) => {
  if (!carried) return;
  aim(e.target.closest ? carried.onto(e.target) : null);
  if (aimed) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }
  label(e, aimed?.says || carried.name, goes(aimed));
});
// the label at the pointer
function label(e, says, ok) {
  ghost.hidden = false;
  ghost.textContent = says;
  ghost.classList.toggle('ok', ok);
  const x = Math.min(e.clientX + 14, innerWidth - ghost.offsetWidth - 8);
  const y = e.clientY + 16 + ghost.offsetHeight < innerHeight ? e.clientY + 16 : e.clientY - 34;
  ghost.style.transform = `translate(${x}px, ${y}px)`;
}
document.addEventListener('dragleave', (e) => {
  if (!carried || e.relatedTarget) return;
  aim(null); // out of the window
  ghost.hidden = true;
});
document.addEventListener('drop', (e) => {
  if (!carried || !aimed) return;
  e.preventDefault();
  const { run } = aimed;
  putDown();
  run();
});
document.addEventListener('dragend', () => carried && putDown());
function putDown() {
  aim(null);
  carried = null;
  ghost.hidden = true;
  for (const x of document.querySelectorAll('.can, .lifted')) x.classList.remove('can', 'lifted');
  renderList();
  renderShop();
}

// Taken from a session, or started: asked first. Given to one when nobody holds it: not.
function pass(name, to) {
  const s = specBy(name);
  if (!s) return;
  const go = () => change('pass', { spec: name, session: to });
  const start = s.group === 'todo';
  if (!start && !s.holder) return go();
  const [a, b] = [quoted(s.holder), quoted(to)];
  confirmed(
    start
      ? `Start ${name}: move it to In progress and make ${b} its holder?`
      : `Pass ${name} from ${a} to ${b}?`,
    start ? '' : `${b} will be the only session that can edit it.`,
    start ? 'Start' : 'Pass',
    () => {
      const now = specBy(name);
      // it changed hands while the question was up: that is another question
      if (now?.holder !== s.holder || now?.group !== s.group) return pass(name, to);
      return go();
    }
  );
}
function moveTo(name, group) {
  keepFold('spec:' + group, true); // seen where it lands
  drawn.delete($('#specs'));
  drawn.delete($('#viewer-head')); // a refused move leaves the list on the status it has
  const to = st.shop.groups.find((g) => g.key === group);
  // the git under these takes a few seconds
  if (group === 'done') toast(`Merging ${name}…`, 30_000);
  else if (group === 'staging') toast(`Moving ${name} to ${to.name}…`, 30_000);
  return change('move', { spec: name, group });
}
// dropped on the working area: the open session can read it, and its name goes into the prompt
const bringSpec = guard(async (name) => {
  const into = st.cur;
  const s = specBy(name);
  if (!canRead(s, into)) await api('/api/workshop/read', { spec: name, session: into, on: true });
  void loadShop();
  await bring(into, [{ spec: s.name }]);
});

// ---------- questions ----------
const card = (question, more, yes, answer) =>
  h(
    'div',
    { className: 'card', role: 'alertdialog', ariaLabel: question },
    h('p', { textContent: question }),
    more && h('p', { className: 'lab', textContent: more }),
    h(
      'div',
      {},
      // the second click of a double click is not an answer to the question that came up under it
      h('button', { className: 'act', textContent: 'Cancel', onclick: (e) => e.detail < 2 && answer(false) }),
      h('button', { className: 'send', textContent: yes, onclick: (e) => e.detail < 2 && answer(true) })
    )
  );
// one the person's own gesture raised: nothing else until it is answered
const veil = $('#veil');
function confirmed(question, more, yes, run) {
  $('.app').inert = true;
  veil.hidden = false;
  veil.replaceChildren(
    card(question, more, yes, (ok) => {
      hideVeil();
      if (ok) run();
    })
  );
  veil.querySelector('.send').focus();
}
function hideVeil() {
  veil.hidden = true;
  $('.app').inert = false;
  if (viewer.hidden) cli?.x?.focus();
}
// What sessions ask for. It comes up while the person may be typing, so it takes no keys, and
// the page can still be used, to look before answering.
function renderAsks() {
  const asks = st.shop.asks || [];
  draw($('#asks'), asks, () =>
    asks.map((a) => {
      const at = a.question.lastIndexOf(`${a.kind === 'spec' ? quoted(a.by) : 'It'} will be`);
      const [question, more] =
        at > 0 ? [a.question.slice(0, at).trim(), a.question.slice(at)] : [a.question, ''];
      return card(question, more, a.kind === 'spec' ? 'Pass' : 'Add', (yes) =>
        change('answer', { ask: a.id, yes })
      );
    })
  );
}
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape') return;
    if (!veil.hidden) hideVeil();
    else if (
      !viewer.hidden &&
      $('#menu').hidden &&
      $('#term').hidden &&
      !e.target.matches?.('input, textarea')
    )
      closeSpec();
    else return;
    e.stopImmediatePropagation(); // it is not for cc
  },
  true
);

// ---------- drawing ----------
// groups by local calendar day, so "Yesterday" means yesterday, not 24-48h ago
const GROUPS = [
  ['Today', 0],
  ['Yesterday', 1],
  ['Last 3 days', 3],
  ['Last week', 7],
  ['Last month', 30],
  ['Older', Infinity],
];
const OPEN_BY_DEFAULT = { Today: 1, Yesterday: 1 };
const GROUPS_KEY = 'lemux-app:groups';
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
const dayGroup = (t) =>
  GROUPS.find(([, max]) => Math.round((midnight(Date.now()) - midnight(t)) / 864e5) <= max)[0];
let opened = {};
try {
  opened = JSON.parse(localStorage.getItem(GROUPS_KEY)) || {};
} catch {
  /* a bad stored value just means the defaults */
}
function keepFold(key, on) {
  opened[key] = on;
  localStorage.setItem(GROUPS_KEY, JSON.stringify(opened));
}
// a group that folds: opened or closed by the person, it stays so
function folds(d, key, want) {
  d.open = want;
  // toggle fires later even for the open set above, so only a change from it is recorded
  d.addEventListener('toggle', () => {
    if (d.open !== want) keepFold(key, (want = d.open));
  });
  return d;
}

// Sessions picked in the list to be dragged in together.
const picks = new Set();
let pickedLast = '';
const dragBadge = document.body.appendChild(h('div', { className: 'drag-badge' }));
const listed = () => [
  ...new Set([...document.querySelectorAll('#tree .row[data-id]')].map((r) => r.dataset.id)),
];
const showPicks = () =>
  document
    .querySelectorAll('#tree .row[data-id]')
    .forEach((r) => r.classList.toggle('sel', picks.has(r.dataset.id)));
function pick(id, run) {
  const ids = listed();
  const [a, b] = [ids.indexOf(pickedLast), ids.indexOf(id)];
  if (run && a >= 0 && picks.size)
    for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) picks.add(x);
  else if (!run && picks.has(id)) picks.delete(id);
  else picks.add(id);
  pickedLast = id;
  showPicks();
}
function unpick() {
  picks.clear();
  pickedLast = '';
  showPicks();
}

function renderList() {
  // a name being typed in a row is not redrawn from under the person
  if (document.activeElement?.matches?.('#tree input')) return;
  if (carried) return; // nor are the rows a spec is being dragged over; they are redrawn after
  const here = (s) => s.branch === st.branch;
  const live = st.sessions.filter((s) => !s.archived && here(s));
  const old = st.sessions.filter((s) => s.archived && here(s));
  const shown = new Set(live.map((s) => s.id));
  // any row of a session, on this branch or gone to another, can be dragged onto the conversation;
  // shift+click picks a run of rows and cmd/ctrl+click one more, and picked rows are dragged together
  const carry = (el, s) => {
    el.dataset.id = s.id;
    el.draggable = true;
    el.classList.toggle('sel', picks.has(s.id));
    const openIt = el.onclick;
    el.onclick = (e) =>
      e.shiftKey || e.metaKey || e.ctrlKey ? pick(s.id, e.shiftKey) : (unpick(), closeSpec(), openIt(e));
    // shift+click is not a text selection (no value: a handler that gives false stops the drag too)
    el.onmousedown = (e) => {
      if (e.shiftKey) e.preventDefault();
    };
    el.ondragstart = (e) => {
      if (!picks.has(s.id)) unpick(); // dragging a row outside the picked ones takes that row alone
      const ids = picks.size > 1 ? listed().filter((id) => picks.has(id)) : [s.id];
      e.dataTransfer.setData('application/x-lemux-session', ids.join(','));
      if (ids.length < 2) return lift(e, el, sessionCarried(s));
      dragBadge.textContent = `${ids.length} sessions`;
      e.dataTransfer.setDragImage(dragBadge, 14, 14);
    };
    return el;
  };
  const row = (s) => {
    const el = h(
      'div',
      {
        className: `row${s.id === st.cur ? ' cur' : ''}${s.archived ? ' old' : ''}`,
        onclick: () => open(s.id),
      },
      h('span', {
        // busy: cc is working. open: its CLI is up here, and quiet.
        className: 'dot ' + dotOf(s),
        title: s.state !== 'idle' ? STATES[s.state] : s.live ? 'open here, not working' : '',
      }),
      h('span', { className: 'name', textContent: s.title, title: s.title }),
      h('button', {
        className: 'more',
        textContent: '⋯',
        title: 'Rename, side quest, compact, archive, delete',
        onclick: (e) => sessionMenu(s, e),
      })
    );
    return carry(el, s);
  };
  // a session that moved to another branch: a faint row here that opens it, the list staying
  // on this branch; going to the branch it is on is its pill, and asked for
  const moved = (s) => {
    const el = h(
      'div',
      {
        className: `row fwd${s.id === st.cur ? ' cur' : ''}`,
        title: `moved to the branch ${s.branch}`,
        onclick: () => open(s.id),
      },
      h('span', { className: 'arr', textContent: '→' }),
      h('span', { className: 'name', textContent: s.title }),
      h(
        'span',
        {
          className: 'bgo',
          title: `go to the branch ${s.branch}`,
          onclick: (e) => {
            e.stopPropagation();
            go(s.branch);
            flash(s.id);
          },
        },
        '→ ',
        icon(),
        ' ' + s.branch
      )
    );
    return carry(el, s);
  };
  const kidsOf = (s) => live.filter((k) => k.parent === s.id);
  const nest = (s) => {
    if (!here(s)) return moved(s);
    const kids = kidsOf(s);
    return h('div', {}, row(s), kids.length > 0 && h('div', { className: 'kids' }, kids.map(nest)));
  };
  // a tree sits by its newest session; inside a group, newest tree first
  const newest = (s) => Math.max(s.mtime, ...kidsOf(s).map(newest));
  const size = (s) => (here(s) ? 1 : 0) + kidsOf(s).reduce((n, k) => n + size(k), 0);
  const byGroup = new Map();
  const roots = [...live.filter((s) => !shown.has(s.parent)), ...movedFrom(st.branch)];
  for (const s of roots.sort((a, b) => newest(b) - newest(a))) {
    const g = dayGroup(newest(s));
    byGroup.set(g, [...(byGroup.get(g) || []), s]);
  }
  const group = ([label]) => {
    const trees = byGroup.get(label);
    const d = h(
      'details',
      { className: 'group' },
      h('summary', {}, label, h('span', { textContent: ` · ${trees.reduce((n, s) => n + size(s), 0)}` })),
      trees.map(nest)
    );
    // the open session's row is never hidden; that forced open is not the person's choice
    return folds(d, label, (opened[label] ?? label in OPEN_BY_DEFAULT) || !!d.querySelector('.row.cur'));
  };
  // the way back for a session that came here from another branch
  const came = live.findLast((s) => s.from);
  $('#tree').replaceChildren(
    ...(came
      ? [
          h('button', {
            className: 'bfrom',
            textContent: `← started on ${came.from}`,
            title: `“${came.title}” started on ${came.from}`,
            onclick: () => (go(came.from), flash(came.id)),
          }),
        ]
      : []),
    ...GROUPS.filter(([label]) => byGroup.has(label)).map(group),
    ...(showOld ? old.map(row) : [])
  );
  lightHeld();
  window.lemux?.emit('list');
  $('#arch-toggle').textContent = old.length ? `${showOld ? '▾' : '▸'} archived · ${old.length}` : '';
}

function renderHead() {
  const s = byId(st.cur);
  const parent = byId(s?.parent || st.fork);
  const state = s?.state ?? 'idle';
  const git = hasBranches();
  const on = s?.branch ?? st.branch;
  $('#project').textContent = folder();
  $('#project').title = st.dir;
  $('#project').hidden = git;
  $('#bwrap').hidden = $('#bsum').hidden = !git;
  $('#bsw').replaceChildren(
    h('span', { className: 'dot ' + stateOf(st.branch) }),
    h('span', { className: 'pj', textContent: folder() }),
    h('span', { className: 'bn' }, icon(), ' ' + st.branch),
    h('span', { className: 'car', textContent: '▾' })
  );
  $('#bsum').textContent = summary(st.branches.find((b) => b.name === st.branch) || def());
  $('#new').title = git ? `A new session on ${st.branch}` : '';
  $('#crumbs').replaceChildren(
    folder(),
    ...(git ? [' › ', h('a', { onclick: () => go(on) }, icon(), ' ' + on)] : []),
    ...(parent ? [' › ', h('a', { textContent: parent.title, onclick: () => open(parent.id) })] : []),
    ' › ',
    h('span', {
      className: 'here',
      textContent: s?.title || (st.fork ? 'new side quest' : 'new session'),
      title: s ? 'click to rename' : '',
      onclick: () => s && rename(s),
    })
  );
  const shown = state !== 'idle' ? state : s?.live || cli?.id === st.cur ? 'open' : 'idle';
  $('#pill').className = 'pill ' + shown;
  $('#pill-text').textContent = STATES[shown];
  $('#compact').hidden = !s;
  document.title = `${s?.title || 'new session'} · lemux`;
  window.lemux?.emit('head');
}

// ---------- highlights ----------
// The words a side quest started from, found again in what cc wrote, whatever
// whitespace the lines they are drawn on put between them.
const wordsRe = (excerpt, flags = '') =>
  new RegExp(excerpt.trim().split(/\s+/).map(reEsc).join('\\s*'), flags);
// the side quests started from this session's words, and the words this session itself came from
function spots() {
  const me = byId(st.cur);
  const from = st.sessions
    .filter((s) => s.parent === st.cur && s.excerpt && !s.archived)
    .map((s) => [s, '↗ ']);
  if (me?.excerpt && byId(me.parent)) from.push([{ ...byId(me.parent), excerpt: me.excerpt }, '↑ ']);
  return from;
}
// Highlight something cc wrote and the bar offers a side quest on it.
const bar = $('#askbar');
let picked = ''; // the words
function hideBar() {
  bar.hidden = true;
  $('#ask-in').value = '';
  picked = '';
}
document.addEventListener('mousedown', (e) => bar.contains(e.target) || hideBar());
$('#ask-in').onkeydown = (e) => {
  if (e.key === 'Escape') hideBar();
  if (e.key === 'Enter' && !e.isComposing) $('#ask-go').click();
};
$('#ask-go').onclick = () => {
  const excerpt = picked;
  const question = $('#ask-in').value.trim();
  const parent = st.cur;
  hideBar();
  const text = `Re “${excerpt}”: ${question || 'tell me more about this.'}`;
  // the side quest's CLI starts on the question
  st.start = { cmd: text, excerpt, name: (question || excerpt).slice(0, 60) };
  void open(crypto.randomUUID(), parent);
};

// ---------- doing ----------
async function loadList() {
  const j = { branches: [{ name: '', def: true }], ...(await api('/api/sessions')) }; // a server from before branches sends none
  // a branch whose folder is gone and whose sessions are all archived is not shown; they count as the default's
  const kept = j.branches.filter(
    (b) => !b.gone || j.sessions.some((s) => s.branch === b.name && !s.archived)
  );
  for (const s of j.sessions) if (!kept.some((b) => b.name === s.branch)) s.branch = j.branches[0].name;
  Object.assign(st, j, { branches: kept });
  // the list follows the open session when cc moves it to another branch, if it was showing its branch
  const me = byId(st.cur);
  if (me && st.on !== undefined && me.branch !== st.on && st.branch === st.on) st.branch = me.branch;
  st.on = me?.branch ?? st.on;
  if (!kept.some((b) => b.name === st.branch)) st.branch = def().name;
  renderList();
  renderHead();
  lightCli();
  void loadArts(); // cc may have made or opened one since
  void loadShop(); // or written a spec
}

function open(id, fork = '') {
  const moved = id !== st.cur;
  // Seeing a session is not going to its branch: the list moves only when it has no row for it,
  // neither its own nor the one it left behind here.
  const s = byId(id);
  st.on = s?.branch;
  if (s && s.branch !== st.branch && (s.archived || s.from !== st.branch)) go(s.branch);
  if (moved) {
    closeSpec();
    Object.assign(st, { cur: id, fork, arts: [] });
    history.replaceState(null, '', '#' + id);
    renderList();
    renderHead();
    renderShop();
  }
  void loadArts(id);
  return showCli(id);
}
const fresh = (fork = '') => void open(crypto.randomUUID(), fork);

const act = guard(async (path, body) => {
  await api(path, body);
  await loadList();
});

// ---------- the terminal ----------
const MAC = /Mac/.test(navigator.platform);
const COPY_KEY = MAC ? '⌘C' : 'ctrl+c';
const onScreen = (x) =>
  Array.from({ length: x.rows }, (_, n) =>
    x.buffer.active.getLine(x.buffer.active.viewportY + n).translateToString(true)
  );
// The row the CLI's input box starts on. It is drawn between two rules from the
// left edge, the upper one sometimes with words in it; what cc writes is always
// indented. A dialog in its place has one rule at most: no input box then.
function inputTop(x) {
  const rules = onScreen(x).flatMap((line, n) => (line.startsWith('───') ? [n] : []));
  return rules.at(-2) ?? Infinity;
}
// where the CLI says it copied a highlight: at the right, on the line above its input box
function saidCopied(x) {
  const row = inputTop(x) - 1;
  const line = onScreen(x)[row] ?? '';
  const m = /copied [\d,.]+ chars? to clipboard(?=\s*$)/.exec(line);
  return m && { row, col: m.index, width: m[0].length };
}
// A terminal on the page, wired to one on the server.
// onPick is given what was highlighted in it, and where.
async function connect(el, params, onClose, onPick) {
  const [{ Terminal }, { FitAddon }] = await Promise.all([
    import('/vendor/xterm.mjs'),
    import('/vendor/addon-fit.mjs'),
  ]);
  const x = new Terminal({
    fontFamily: 'ui-monospace, Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: true, // for the lit highlights
    theme: { background: '#0d1117', foreground: '#e6edf3' },
  });
  const fit = new FitAddon();
  x.loadAddon(fit);
  // in a box of its own: the fit measures the terminal's parent and takes no
  // account of that parent's padding, so a padded parent would clip the edges
  const box = h('div', { className: 'term-fit' });
  el.append(box);
  x.open(box);
  fit.fit();
  const q = new URLSearchParams({ ...params, cols: x.cols, rows: x.rows });
  const ws = new WebSocket(`ws://${location.host}/api/term?${q}`);
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  // follows its box, however that changes size (the window, the list, the sheet)
  let frame = 0;
  const sized = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => up && fit.fit());
  });
  sized.observe(box);
  ws.onopen = () => send({ r: [x.cols, x.rows] }); // it may have changed while connecting
  ws.onmessage = (m) => x.write(m.data);
  x.onData((d) => send({ d }));
  // The CLI does its own highlighting, and sends what was highlighted as a copy
  // (OSC 52), which is how the page knows of it. Nothing is put on the
  // clipboard: that takes Cmd+C, as anywhere else on a page.
  let lit = '';
  let mouse = { at: 0 };
  const pickup = (text) => {
    lit = text;
    onPick?.(text, mouse);
  };
  box.addEventListener(
    'mousedown',
    (e) => {
      lit = '';
      const screen = box.querySelector('.xterm-screen').getBoundingClientRect();
      const rowAt = (e) => Math.floor(((e.clientY - screen.top) / screen.height) * x.rows);
      const row = rowAt(e);
      mouse = { at: Infinity, input: row >= inputTop(x) };
      const up = (e) => {
        mouse = { ...mouse, x: e.clientX, y: e.clientY, at: Date.now() };
        // an Option-drag highlights in the terminal itself
        setTimeout(() => x.hasSelection() && pickup(x.getSelection()));
      };
      addEventListener('mouseup', up, { once: true, capture: true });
    },
    true
  );
  x.parser.registerOscHandler(52, (data) => {
    // made just now by the mouse, not one replayed on coming back to a session
    if (Date.now() - mouse.at < 2000)
      pickup(new TextDecoder().decode(Uint8Array.from(atob(data.split(';').pop()), (c) => c.charCodeAt(0))));
    return true;
  });
  x.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !lit || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return true;
    const copy = e.key.toLowerCase() === 'c' && (MAC ? e.metaKey : e.ctrlKey);
    if (copy) void navigator.clipboard.writeText(lit).catch(() => toast('Could not copy'));
    // typing takes the highlight away, and a second ctrl+c is cc's again
    if (!MAC || !e.metaKey) lit = '';
    if (copy) e.preventDefault();
    return !copy;
  });
  // the CLI says it copied the highlight, which is not so here: say what does
  const hint = h('span', { className: 'cli-hint', textContent: COPY_KEY + ' to copy', hidden: true });
  box.append(hint);
  x.onWriteParsed(() => {
    const at = mouse.at && saidCopied(x);
    hint.hidden = !at;
    if (!at) return;
    const screen = box.querySelector('.xterm-screen');
    const [w, ht] = [screen.clientWidth / x.cols, screen.clientHeight / x.rows];
    Object.assign(hint.style, {
      left: screen.offsetLeft + at.col * w + 'px',
      top: screen.offsetTop + at.row * ht + 'px',
      width: at.width * w + 'px',
      height: ht + 'px',
      lineHeight: ht + 'px',
    });
  });
  x.onResize((size) => send({ r: [size.cols, size.rows] }));
  let up = true;
  const close = (reason) => {
    if (!up) return;
    up = false;
    sized.disconnect();
    cancelAnimationFrame(frame);
    ws.onclose = null;
    ws.close();
    x.dispose();
    onClose?.(reason);
  };
  ws.onclose = (e) => close(e.reason); // the program ended on its own
  x.focus();
  return { x, type: (d) => send({ d }), close };
}

// The working area: claude itself on the open session.
// Leaving a session only lets go of it; its CLI runs on and is come back to.
let cli = null;
async function showCli(id) {
  if (cli?.id === id) return cli.x?.focus();
  const [old, start] = [cli, st.start || {}];
  st.start = null;
  const mine = (cli = { id, marks: [] });
  old?.close();
  $('#cli-body').replaceChildren();
  const gone = () => {
    void loadList();
    if (cli !== mine) return;
    cli = null;
    $('#cli-body').replaceChildren(
      h(
        'p',
        { className: 'empty' },
        'claude has exited. ',
        h('button', { className: 'link', textContent: 'Start it again', onclick: () => showCli(id) })
      )
    );
  };
  Object.assign(
    mine,
    await connect($('#cli-body'), { id, fork: st.fork, branch: st.branch, ...start }, gone, offer)
  );
  if (cli !== mine) return mine.close(); // the person moved on while it was starting
  mine.x.onWriteParsed(() => {
    clearTimeout(mine.quiet);
    mine.quiet = setTimeout(lightCli, 600);
  });
  setTimeout(loadList, 1500);
}

// The words side quests started from, lit in the terminal. The CLI redraws
// its screen as it pleases, so they are looked for again each time it goes quiet.
function lightCli() {
  for (const old of document.querySelectorAll('#cli-body > .cli-pill, #cli-body .chat-link')) old.remove();
  const screen = $('#cli-body .xterm-screen');
  if (!cli?.x || !screen) return;
  for (const d of cli.marks) d.dispose();
  cli.marks = [];
  const x = cli.x;
  const buf = x.buffer.active;
  const lines = [];
  let text = '';
  for (let y = Math.max(0, buf.length - 800); y < buf.length; y++) {
    lines.push([y, text.length]);
    text += buf.getLine(y).translateToString(true) + '\n';
  }
  const mark = (y, at, width, more) => {
    const marker = x.registerMarker(y - buf.baseY - buf.cursorY);
    const d = marker && x.registerDecoration({ marker, x: at, width, ...more });
    cli.marks.push(...[marker, d].filter(Boolean));
    return d;
  };
  // `look`: how the words are lit. `run`: a click on them does it too
  const light = (m, look, className, title, run, onWords, ...kids) => {
    let first = -1;
    lines.forEach(([y, at], n) => {
      const stop = (lines[n + 1]?.[1] ?? text.length) - 1;
      let a = Math.max(m.index, at);
      const b = Math.min(m.index + m[0].length, stop);
      while (a < b && text[a] === ' ') a++; // not the indent of a wrapped line
      if (a >= b) return;
      mark(y, a - at, b - a, look);
      if (first < 0) first = y;
      const row = y - buf.viewportY;
      if (!onWords || row < 0 || row >= x.rows) return;
      // a place to click, over the words; if the CLI has drawn something else there since, it does nothing
      const words = text.slice(a, b);
      const there = () => onScreen(x)[row]?.slice(a - at, b - at) === words;
      const spot = h('span', { className: 'chat-link', title, onclick: () => there() && run() });
      spot.onmousedown = (e) => there() && e.stopPropagation(); // the CLI is not clicked as well
      Object.assign(spot.style, {
        left: `${((a - at) * 100) / x.cols}%`,
        top: `${(row * 100) / x.rows}%`,
        width: `${((b - a) * 100) / x.cols}%`,
        height: `${100 / x.rows}%`,
      });
      screen.append(spot);
    });
    // The way into the side quest (or back) sits in the margin beside the line the
    // words start on, so it never covers what the CLI wrote; it opens out on hover.
    const row = first - buf.viewportY;
    if (row < 0 || row >= x.rows) return;
    const pill = h('button', { className: 'sq cli-pill ' + className, title, onclick: run }, kids);
    pill.style.top = screen.offsetTop + (row * screen.clientHeight) / x.rows + 'px';
    $('#cli-body').append(pill);
  };
  for (const [to, arrow] of spots()) {
    const m = wordsRe(to.excerpt).exec(text);
    const look = { backgroundColor: '#5a4710', foregroundColor: '#ffd978' };
    if (m)
      light(
        m,
        look,
        '',
        to.title,
        () => open(to.id),
        false,
        arrow.trim(),
        h('span', { textContent: ' ' + to.title })
      );
  }
  // the names of widgets, each a way to it
  for (const to of window.lemux?.chatLinks?.() ?? [])
    for (const m of text.matchAll(wordsRe(to.text, 'g'))) {
      const look = to.dim
        ? { backgroundColor: '#1c232b', foregroundColor: '#94a3b3' }
        : { backgroundColor: '#163a38', foregroundColor: '#5fc9c2' };
      light(
        m,
        look,
        `wpill${to.dim ? ' dim' : ''}`,
        to.title,
        to.run,
        true,
        '◧',
        h('span', { textContent: ' ' + to.title })
      );
    }
}
// Highlight something in the terminal and the same bar offers a side quest on
// it, unless it is what the person is typing themselves.
function offer(words, mouse) {
  // a drag that ran on past the end of the conversation took the input box along
  const text = words.split(/^───/m)[0].trim();
  if (mouse.input || !text || !byId(st.cur)) return;
  picked = text.replace(/\s*\n\s*/g, ' ').slice(0, 1000);
  bar.hidden = false;
  const below = mouse.y + 14 + bar.offsetHeight < innerHeight;
  bar.style.left = Math.max(8, Math.min(mouse.x - 40, innerWidth - bar.offsetWidth - 8)) + 'px';
  bar.style.top = (below ? mouse.y + 14 : mouse.y - bar.offsetHeight - 14) + 'px';
}

// Compacting happens in a sheet over the page, the way /tinify-claude looks in the CLI.
let closeTerminal = () => {};
const compact = guard(async (id) => {
  if (byId(id)?.state === 'busy') return toast('cc is still working');
  $('#term-title').textContent = `Compacting · ${nameOf(id)}`;
  $('#term').hidden = false;
  const t = await connect($('#term-body'), { id, run: 'compact' }, (copy) => {
    $('#term').hidden = true;
    // a tiny copy takes the place of its original
    void loadList().then(() => {
      // for a few seconds it can be taken back: the copy is thrown away and the original returns
      if (copy)
        undoable(
          'Compacted.',
          'Undo',
          guard(async () => {
            const back = await api('/api/uncompact', { id: copy });
            await loadList();
            if (st.cur !== copy) return;
            st.cur = '';
            return open(back.id);
          })
        );
      if (id !== st.cur) return;
      st.cur = '';
      return open(copy || id, st.fork);
    });
  });
  closeTerminal = () => t.close();
});

// Asked twice: the first click turns the button into the question.
function sure(btn, question, yes) {
  if (btn.dataset.sure) {
    delete btn.dataset.sure;
    btn.textContent = btn.dataset.was;
    return yes();
  }
  Object.assign(btn.dataset, { sure: 1, was: btn.textContent });
  btn.textContent = question;
  setTimeout(() => btn.dataset.sure && sure(btn, '', () => {}), 4000);
  return 'stay';
}

function rename(s) {
  const name = document.querySelector(`.row[data-id="${s.id}"] .name`);
  if (!name) return;
  name.closest('details')?.setAttribute('open', ''); // a collapsed group would hide the box
  const box = h('input', { value: s.title, onclick: (e) => e.stopPropagation() });
  box.onkeydown = (e) => {
    if (e.key === 'Escape') box.value = s.title;
    if (e.key === 'Enter' || e.key === 'Escape') box.blur();
  };
  box.onblur = guard(async () => {
    const v = box.value.trim();
    if (v && v !== s.title) await api('/api/rename', { id: s.id, name: v });
    await loadList();
  });
  name.replaceWith(box);
  box.select();
}

// One menu for everything that drops down. An item that returns 'stay' keeps it open;
// one that is an element already is shown as it is.
function menu(anchor, items) {
  const m = $('#menu');
  m.replaceChildren(
    ...items.map((item) => {
      if (item instanceof Node) return item;
      const [label, run, className = ''] = item;
      return h(
        'button',
        {
          className,
          onclick: (e) => {
            e.stopPropagation();
            if (run(e.currentTarget) !== 'stay') m.hidden = true;
          },
        },
        label
      );
    })
  );
  m.hidden = !items.length;
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (r.top > innerHeight / 2 ? r.top - m.offsetHeight - 4 : r.bottom + 4) + 'px';
}
document.addEventListener('click', () => ($('#menu').hidden = true));

function sessionMenu(s, e) {
  e.stopPropagation();
  // deleting a session takes its side quests with it, and theirs
  const under = (id) => st.sessions.filter((x) => x.parent === id).reduce((n, x) => n + 1 + under(x.id), 0);
  const quests = under(s.id);
  // the specs it holds are left with no session: named before the person says yes
  const holds = (st.shop.specs ?? []).filter((x) => x.holder === s.id).map((x) => x.name);
  const trash = quests ? `Trash it and its ${plural(quests, 'side quest')}?` : 'Move to Trash?';
  menu(e.currentTarget, [
    ['Rename', () => rename(s)],
    [
      'Side quest',
      () => {
        st.start = { name: `${s.title} · side quest`.slice(0, 60) };
        fresh(s.id);
      },
    ],
    ...(s.live
      ? [
          [
            'Close terminal',
            () => void act('/api/term/close', { id: s.id }).then(() => setTimeout(loadList, 1200)),
          ],
        ]
      : []),
    ['Compact', () => askCompact(s.id)],
    [s.archived ? 'Unarchive' : 'Archive', () => void act('/api/archive', { ids: [s.id], on: !s.archived })],
    [
      'Delete',
      (btn) =>
        sure(btn, holds.length ? `${trash} It holds ${holds.join(', ')}.` : trash, () => {
          void act('/api/delete', { id: s.id }).then(() => {
            if (s.id === st.cur) fresh();
          });
        }),
      'danger',
    ],
  ]);
}

$('#new').onclick = () => fresh();
// Compacting is asked about first, in words: what it does to the session and what it keeps.
function askCompact(id) {
  confirmed(
    `Compact “${nameOf(id)}”?`,
    'A shorter copy takes its place. Everything you and cc said stays, word for word; the tool calls and file reads are dropped, so cc has more room to work. It keeps its name, specs and artifacts, and the full original stays on disk.',
    'Compact',
    () => void compact(id)
  );
}
$('#compact').onclick = () => askCompact(st.cur);
$('#term-x').onclick = () => closeTerminal();
$('#arch-toggle').onclick = () => {
  showOld = !showOld;
  renderList();
};
$('#arch-older').onclick = (e) => {
  e.stopPropagation();
  menu(
    e.currentTarget,
    [
      ['a day', 1],
      ['a week', 7],
      ['a month', 30],
    ].map(([label, days]) => [
      `Older than ${label}`,
      () => {
        const ids = st.sessions
          .filter(
            (s) =>
              !s.archived && s.branch === st.branch && s.id !== st.cur && Date.now() - s.mtime > days * 864e5
          )
          .map((s) => s.id);
        void act('/api/archive', { ids, on: true }).then(() => toast(`${ids.length} archived`));
      },
    ])
  );
};
// ---------- bringing things in ----------
// Whatever is brought into the conversation is typed into the CLI as a short name, such as
// [image 1] or [session: Motor]. The server gives the name, and tells cc what it stands for
// when the message is sent.
function insert(text) {
  closeSpec(); // what came in is under it
  cli?.type?.(text + ' ');
}
// each thing: { path }, { spec: its name }, { session: its id }, { artifact: its key }, { widget: its name },
// { region: its id } or { canvas: true }
async function bring(into, things) {
  if (!into) throw new Error('Open a session first');
  const { aliases } = await api('/api/workshop/alias', { id: into, things });
  if (into === st.cur) insert(aliases.join(' '));
}
// The page is not told where a file lives, so the server finds it again; one
// it cannot find is copied into the project instead.
const attach = guard(async (things) => {
  const into = st.cur;
  const items = await Promise.all(
    things.map(async ({ file, entry }) =>
      entry?.isDirectory
        ? {
            name: entry.name,
            dir: true,
            kids: await new Promise((done) =>
              entry.createReader().readEntries(
                (kids) => done(kids.slice(0, 20).map((k) => k.name)),
                () => done([])
              )
            ),
          }
        : { name: file.name, size: file.size, mtime: file.lastModified }
    )
  );
  const { paths } = await api('/api/locate', { items });
  for (const [n, found] of paths.entries()) {
    let p = found;
    if (!p && items[n].dir) toast(`Could not find where “${items[n].name}” is`, 4000);
    else if (!p) {
      const data = await new Promise((done) => {
        const r = new FileReader();
        r.onload = () => done(r.result.split(',')[1]);
        r.readAsDataURL(things[n].file);
      });
      p = (await api('/api/upload', { name: items[n].name, data })).path;
    }
    if (p) await bring(into, [{ path: p }]);
  }
});
const main = $('.main');
main.addEventListener('dragover', (e) => {
  if (carried) return; // a spec has places of its own to be dropped
  e.preventDefault();
});
main.addEventListener('drop', (e) => {
  if (carried) return;
  e.preventDefault();
  const ids = e.dataTransfer.getData('application/x-lemux-session').split(',').filter(Boolean);
  const dropped = ids.map(byId).filter((s) => s && s.id !== st.cur);
  if (ids.length) return dropped.length > 0 && void bringIn(dropped);
  // entries must be read now: the drop's data is gone once this handler returns
  void attach(
    [...e.dataTransfer.items]
      .filter((i) => i.kind === 'file')
      .map((i) => ({ entry: i.webkitGetAsEntry?.(), file: i.getAsFile() }))
  );
});

// A session dropped here comes in as a snapshot of it, kept for this session only.
// Several dropped together are each brought in, in the order the list has them.
const bringIn = guard(async (list) => {
  const into = st.cur;
  toast(list.length > 1 ? `Bringing in ${list.length} sessions…` : `Bringing in “${list[0].title}”…`, 60000);
  const made = await Promise.allSettled(list.map((s) => api('/api/snapshot', { id: into, of: s.id })));
  unpick();
  const failed = made.find((m) => m.status === 'rejected');
  const came = list.filter((_, n) => made[n].status === 'fulfilled');
  if (came.length)
    await bring(
      into,
      came.map((s) => ({ session: s.id }))
    );
  if (failed) throw failed.reason;
  $('#toast').classList.remove('on');
});

// ---------- live ----------
new EventSource('/api/events').onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'state') void loadList();
  if (e.type === 'workshop') void loadShop();
  if (['widgets', 'canvas', 'canvas-pictures'].includes(e.type)) window.lemux.emit(e.type, e.id);
  // a name in a message just sent that is none of the session's: edited by hand, most likely
  if (e.type === 'broken')
    toast(
      `${e.names.join(', ')} ${e.names.length > 1 ? 'stand' : 'stands'} for nothing. cc was told to ask you.`,
      8000
    );
};
addEventListener('focus', () => void loadList());
// nothing tells the page what a CLI is doing, so the page looks
setInterval(() => document.visibilityState === 'visible' && void loadList(), 5000);
await loadList();
const wanted = location.hash.slice(1);
const first = byId(wanted)
  ? wanted
  : st.sessions.find((s) => !s.archived && s.branch === st.branch)?.id || crypto.randomUUID();
// Opening the page must not start a CLI on a session by itself: that session
// may be open in a terminal somewhere else. One already running here is come back to.
// (?attach#id goes straight to a session by id, listed or not: a way back to a CLI that is running)
if (wanted && new URLSearchParams(location.search).has('attach')) void open(wanted);
else if (byId(first)?.live || !st.sessions.length) void open(first);
else
  $('#cli-body').replaceChildren(
    h('p', { className: 'empty', textContent: 'Pick a session on the left, or start a new one.' })
  );

// ---------- the bigger pieces ----------
// Shared, Merge and the search bar are files of their own (app/parts/).
// This is what they are handed of the page, and how they hear of what happens:
// lemux.on('list' | 'shop' | 'session' | 'head', fn) is called after each is drawn.
const heard = {};
window.lemux = {
  h,
  $,
  api,
  toast,
  guard,
  st,
  byId,
  nameOf,
  quoted,
  card,
  confirmed,
  menu,
  open,
  bring: guard(bring),
  loadList: () => loadList(),
  artIcon,
  turnEl,
  under,
  carry,
  label,
  hideLabel: () => (ghost.hidden = true),
  draw,
  change,
  moveTo,
  lightHeld,
  lightCli,
  foldOf: (key) => opened[key], // undefined: never folded or unfolded by the person
  keepFold,
  on: (what, fn) => (heard[what] ??= []).push(fn),
  emit: (what, ...a) => (heard[what] ?? []).forEach((fn) => fn(...a)),
};
for (const part of ['shared', 'widgets', 'session-canvas', 'merge', 'search', 'nudges']) {
  document.head.append(h('link', { rel: 'stylesheet', href: `/parts/${part}.css` }));
  await import(`/parts/${part}.js`);
}
