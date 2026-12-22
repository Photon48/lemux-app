// lemux-app — the page: the folder's sessions on the left, one of them on the right.
import { marked } from '/vendor/marked.js';

const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return e;
}
async function api(path, body) {
  const r = await fetch(
    path,
    body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
let toastTimer;
function toast(text, ms = 2200) {
  $('#toast').textContent = text;
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), ms);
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
  turns: [],
  live: null,
  stream: '',
  asking: [],
  refs: [],
  arts: [], // the open session's artifacts
  branches: [],
  branch: localStorage.getItem('lemux-app:branch') || '', // the one the list is showing
};
let showOld = false;
// terminal: the working area is the real claude CLI. web: the conversation drawn by the page.
let view = new URLSearchParams(location.search).get('view') === 'web' ? 'web' : 'terminal';
document.body.dataset.view = view;
const byId = (id) => st.sessions.find((s) => s.id === id);
const folder = () => st.dir.split('/').pop() || st.dir;
const STATES = {
  busy: 'working',
  waiting: 'needs you',
  done: 'finished',
  error: 'stopped',
  open: 'open',
  idle: 'idle',
};

// ---------- branches ----------
// A branch is a git branch in a folder of its own. The list shows one branch
// at a time; the switcher above it goes across, and so does the map.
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
const stateOf = (name) =>
  ['busy', 'waiting', 'open'].find((k) => onBranch(name).some((s) => dotOf(s) === k)) || 'idle';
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
  showMap(false);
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
      ? deleteBranch(b, 'delete')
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
const deleteBranch = (b, label) =>
  h('button', {
    className: 'bdel',
    textContent: label,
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
    add,
    h('button', { className: 'bnew all', textContent: 'View all branches', onclick: () => showMap(true) })
  );
  drop.hidden = false;
  find.focus();
}
$('#bwrap').onclick = (e) => {
  e.stopPropagation(); // what is clicked in it may be gone by the time the page hears of the click
  if (e.target.closest('#bsw')) return drop.hidden ? showDrop() : hideDrop();
  if (e.target.closest('.brow, .all')) hideDrop();
};
document.addEventListener('click', hideDrop);

// The map: every branch as a lane hanging off the session that moved into it.
function showMap(on) {
  if (on === !!document.body.dataset.map) return;
  if (on) document.body.dataset.map = 1;
  else delete document.body.dataset.map;
  renderHead();
  renderMap();
  if (!on) dispatchEvent(new Event('resize')); // the terminal takes its size again
}
function renderMap() {
  if (!document.body.dataset.map) return;
  // a card is picked on its branch's lane: the list goes to that branch with it
  const into = (s) => (go(s.branch), void open(s.id).then(() => flash(s.id)));
  const card = (s, kind = '') => {
    const el = h(
      'div',
      {
        className: 'mcard ' + kind,
        title: kind === 'fwd' ? `moved to ${s.branch}` : s.title,
        onclick: () => into(s),
      },
      kind === 'fwd'
        ? h('span', { className: 'arr', textContent: '→' })
        : h('span', { className: 'dot ' + dotOf(s) }),
      h('span', { className: 't', textContent: s.title })
    );
    el.dataset.id = s.id;
    return el;
  };
  // Lanes: the busiest branches first, merged ones last. The cards sessions left behind run the
  // other way, so the top lane hangs off the card furthest right and no line crosses a lane.
  const newest = (b) => onBranch(b.name)[0]?.mtime ?? 0;
  const others = st.branches.filter((b) => !b.def).sort((a, b) => done(a) - done(b) || newest(b) - newest(a));
  const rank = (s) => others.findIndex((b) => b.name === s.branch);
  const lane = (b) => {
    const ss = onBranch(b.name);
    const roots = ss.filter((s) => !ss.some((p) => p.id === s.parent));
    const below = (s) => ss.filter((k) => k.parent === s.id).flatMap((k) => [k, ...below(k)]);
    const quiet = ss[0] ? Math.floor((Date.now() - ss[0].mtime) / 864e5) : 0;
    const el = h(
      'div',
      {
        className: `mlane${b.def ? '' : ' br'}${stateOf(b.name) === 'busy' ? ' busy' : ''}${quiet >= 3 || done(b) ? ' stale' : ''}`,
      },
      h(
        'div',
        { className: 'ml', title: b.path, onclick: () => go(b.name) },
        h(
          'div',
          { className: 'n' },
          h('span', { className: 'dot ' + stateOf(b.name) }),
          icon(),
          ' ' + b.name
        ),
        h('div', {
          className: 'ds',
          textContent: b.def ? plural(ss.length, 'session') : ss[0]?.title || 'no sessions yet',
        }),
        h(
          'div',
          {},
          (b.def
            ? ['default']
            : b.gone
              ? ['removed']
              : b.merged
                ? ['merged']
                : [`${b.ahead} ahead · ${b.behind} behind`, b.changed ? `${b.changed} changed` : 'clean']
          ).map((t) => h('span', { className: 'mbadge', textContent: t }))
        ),
        done(b)
          ? h('div', { className: 'mnote' }, deleteBranch(b, 'delete branch'))
          : quiet >= 3 && h('div', { className: 'mnote', textContent: `nothing for ${quiet} days` })
      ),
      h(
        'div',
        { className: 'mcards' },
        movedFrom(b.name)
          .sort((x, y) => rank(y) - rank(x))
          .map((s) => card(s, 'fwd')),
        roots.slice(0, 5).map((s) =>
          h(
            'div',
            { className: 'mstack' },
            card(s),
            below(s).map((k) => card(k, 'kid'))
          )
        ),
        roots.length > 5 && h('span', { className: 'mrest', textContent: `+${roots.length - 5} more` })
      )
    );
    const first = ss.findLast((s) => s.from); // the session the branch was made for
    Object.assign(
      el.dataset,
      first ? { from: first.id, label: `${first.title} moved here · started on ${first.from}` } : {}
    );
    return el;
  };
  $('#bmap').replaceChildren(
    h(
      'div',
      { className: 'bmapin' },
      h('h1', { textContent: `Branches of ${folder()}` }),
      h('p', {
        className: 'lede',
        textContent: `Each branch lives in a folder of its own. A session starts on ${def().name}, a branch is made for its spec, and the session moves there. Click to go.`,
      }),
      lane(def()),
      others.map(lane)
    )
  );
  joinLanes();
}
// an elbow from under the card a session left behind to the lane it moved to
function joinLanes() {
  const map = $('#bmap .bmapin');
  if (!map) return;
  for (const old of map.querySelectorAll('.mconn, .mlab')) old.remove();
  const at = map.getBoundingClientRect();
  const pairs = [...map.querySelectorAll('.mlane[data-from]')]
    .map((lane) => [lane, map.querySelector(`.mcard.fwd[data-id="${lane.dataset.from}"]`)])
    .filter(([, src]) => src);
  // each lane is set in just past the line that feeds it
  for (const [lane, src] of pairs) {
    const r = src.getBoundingClientRect();
    lane.style.marginLeft = r.left + r.width / 2 - at.left - 2 + 'px';
  }
  for (const [lane, src] of pairs) {
    const [r, l] = [src.getBoundingClientRect(), lane.getBoundingClientRect()];
    const [x, y] = [r.left + r.width / 2 - at.left, r.bottom - at.top];
    if (l.top - at.top + 22 <= y) continue;
    const line = h('div', { className: 'mconn' });
    Object.assign(line.style, {
      left: x + 'px',
      top: y + 'px',
      width: Math.max(0, l.left - at.left - x) + 'px',
      height: l.top - at.top + 22 - y + 'px',
    });
    const label = h('div', { className: 'mlab', textContent: lane.dataset.label });
    Object.assign(label.style, { left: l.left - at.left + 2 + 'px', top: l.top - at.top - 19 + 'px' });
    map.append(line, label);
  }
}
addEventListener('resize', joinLanes);
$('#branches').onclick = () => showMap(!document.body.dataset.map);

const input = $('#in');
const scroller = $('#scroll');
const liveBox = h('div');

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
const artLink = (a, card) =>
  h(
    a.url ? 'a' : 'span',
    { className: card ? 'artcard' : '', href: a.url || '', target: '_blank', rel: 'noopener' },
    artIcon(card ? { ...a, ...st.arts.find((x) => x.slug && x.slug === a.slug) } : a),
    h('span', { className: 't', textContent: a.title || 'untitled artifact' }),
    card && h('span', { className: 'go', textContent: 'open ↗' })
  );
// the open session's artifacts, its side quests' parents' included
let artsSaid = '';
function renderArts() {
  const said = JSON.stringify(st.arts);
  if (said === artsSaid) return; // nothing new: no blink
  artsSaid = said;
  tip.hidden = true;
  $('#arts-sec').hidden = !st.arts.length;
  $('#arts').replaceChildren(...st.arts.map((a) => h('li', {}, artLink(a))));
}
async function loadArts(id = st.cur) {
  if (!id) return;
  const j = await api('/api/artifacts/' + id).catch(() => null);
  if (!j || id !== st.cur) return;
  st.arts = j.artifacts;
  renderArts();
}

const reEsc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const said = (t) => t.blocks.map((b) => b.text || '').join('\n\n');
const stopped = (t) => t.role === 'user' && said(t).startsWith('[Request interrupted by user'); // the CLI's own note

// "@name" in a message, shown as the chip it was sent as
function withRefs(text, ctx = []) {
  const names = ctx.filter((c) => c.scope === 'ref' && c.session).map((c) => c.session);
  if (!names.length) return [text];
  const re = new RegExp(`(@(?:${names.map(reEsc).join('|')}))`);
  const unsaid = names.filter((n) => !text.includes('@' + n)).map((n) => '@' + n);
  return [...unsaid, ...text.split(re)].map((p, k) =>
    k < unsaid.length || re.test(p) ? h('span', { className: 'chip', textContent: p }) : p
  );
}

function turnEl(t, k) {
  const who = (name) => h('div', { className: 'who', textContent: name });
  // any turn but the latest exchange can become the latest: what follows is left behind
  const next = k == null ? -1 : st.turns.findIndex((x, n) => n > k && x.role === 'user' && x.uuid);
  const back =
    next > 0 && h('button', { textContent: 'Back to here', onclick: () => rewind(st.turns[next].uuid) });
  if (t.role === 'user') {
    const text = said(t);
    if (stopped(t))
      return h(
        'div',
        { className: 'turn' },
        who(''),
        h('div', { className: 'empty', textContent: 'Stopped' })
      );
    // a message that is in the transcript can be gone back to and rewritten
    const again = t.uuid && h('button', { textContent: 'Rewrite', onclick: () => rewrite(t, text, el) });
    const el = h(
      'div',
      { className: 'turn user' },
      who('you'),
      h('div', { className: 'txt' }, withRefs(text, t.ctx), h('span', { className: 'acts' }, back, again))
    );
    return el;
  }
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
  body.append(...[...arts.values()].map((a) => artLink(a, true)));
  if (back) body.append(h('span', { className: 'acts' }, back));
  return h('div', { className: 'turn' }, who('cc'), body);
}

// cc asking the person something: pick, or say it your own way
function askEl(a) {
  const qs = a.input.questions || [];
  const picks = qs.map(() => new Set());
  const own = qs.map(() => '');
  const choose = (q, i, o) => (e) => {
    const btn = e.currentTarget;
    if (!q.multiSelect) {
      picks[i].clear();
      for (const other of btn.parentNode.children) if (other !== btn) other.classList.remove('on');
    }
    if (btn.classList.toggle('on')) picks[i].add(o.label);
    else picks[i].delete(o.label);
  };
  const answers = () =>
    Object.fromEntries(qs.map((q, i) => [q.question, own[i].trim() || [...picks[i]].join(', ')]));
  return h(
    'div',
    { className: 'ask' },
    qs.map((q, i) => [
      h('div', { className: 'q', textContent: q.question }),
      h(
        'div',
        { className: 'opts' },
        (q.options || []).map((o) =>
          h(
            'button',
            { onclick: choose(q, i, o) },
            o.label,
            o.description && h('small', { textContent: o.description })
          )
        )
      ),
      h('input', { placeholder: 'or say it your own way', oninput: (e) => (own[i] = e.target.value) }),
    ]),
    h('button', {
      className: 'send',
      textContent: 'Send answers',
      onclick: guard(() =>
        api('/api/permission', { id: a.sid, reqId: a.reqId, reply: { kind: 'answers', answers: answers() } })
      ),
    })
  );
}

// ---------- drawing ----------
// stay at the bottom while reading the bottom; stay put while reading back
function keepBottom(change, force) {
  const near = force || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  change();
  if (near) scroller.scrollTop = scroller.scrollHeight;
}
const working = () => !!st.live || ['busy', 'waiting'].includes(byId(st.cur)?.state);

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
      e.shiftKey || e.metaKey || e.ctrlKey ? pick(s.id, e.shiftKey) : (unpick(), openIt(e));
    el.onmousedown = (e) => e.shiftKey && e.preventDefault(); // shift+click is not a text selection
    el.ondragstart = (e) => {
      if (!picks.has(s.id)) unpick(); // dragging a row outside the picked ones takes that row alone
      const ids = picks.size > 1 ? listed().filter((id) => picks.has(id)) : [s.id];
      e.dataTransfer.setData('application/x-lemux-session', ids.join(','));
      if (ids.length < 2) return;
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
        // working, needs you, finished: what cc is doing. open: its CLI is up here, and quiet.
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
    let want = (opened[label] ?? label in OPEN_BY_DEFAULT) || !!d.querySelector('.row.cur');
    d.open = want;
    // toggle fires later even for the open set above, so only a change from it is recorded
    d.addEventListener('toggle', () => {
      if (d.open === want) return;
      opened[label] = want = d.open;
      localStorage.setItem(GROUPS_KEY, JSON.stringify(opened));
    });
    return d;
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
  $('#arch-toggle').textContent = old.length ? `${showOld ? '▾' : '▸'} archived · ${old.length}` : '';
}

function renderHead() {
  const s = byId(st.cur);
  const parent = byId(s?.parent || st.fork);
  const state = st.asking.length ? 'waiting' : s && s.state !== 'idle' ? s.state : st.live ? 'busy' : 'idle';
  const [git, map] = [hasBranches(), !!document.body.dataset.map];
  const on = s?.branch ?? st.branch;
  $('#project').textContent = folder();
  $('#project').title = st.dir;
  $('#project').hidden = git;
  $('#bwrap').hidden = $('#bsum').hidden = $('#branches').hidden = !git;
  $('#branches').classList.toggle('on', map);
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
    ...(map
      ? [' › ', h('span', { className: 'here', textContent: 'Branches' })]
      : [
          ...(git ? [' › ', h('a', { onclick: () => go(on) }, icon(), ' ' + on)] : []),
          ...(parent ? [' › ', h('a', { textContent: parent.title, onclick: () => open(parent.id) })] : []),
          ' › ',
          h('span', {
            className: 'here',
            textContent: s?.title || (st.fork ? 'new side quest' : 'new session'),
            title: s ? 'click to rename' : '',
            onclick: () => s && rename(s),
          }),
        ])
  );
  const shown =
    state !== 'idle' ? state : view === 'terminal' && (s?.live || cli?.id === st.cur) ? 'open' : 'idle';
  $('#pill').className = 'pill ' + shown;
  $('#pill-text').textContent = STATES[shown];
  $('#compact').hidden = !s;
  $('#terminal').hidden = view === 'terminal';
  for (const b of $('#view').children) b.classList.toggle('on', b.dataset.view === view);
  $('#send').textContent = working() ? 'Stop' : 'Send';
  document.title = `${s?.title || 'new session'} · lemux`;
}

function renderLive() {
  keepBottom(() =>
    liveBox.replaceChildren(
      ...(st.live?.blocks.length ? [turnEl({ role: 'assistant', blocks: st.live.blocks })] : []),
      ...(st.stream ? [turnEl({ role: 'assistant', blocks: [{ kind: 'text', text: st.stream }] })] : []),
      ...st.asking.map(askEl)
    )
  );
}

function renderSession(force) {
  const parent = byId(st.fork);
  const hello =
    !st.turns.length &&
    !st.live &&
    h('p', {
      className: 'empty',
      textContent: parent
        ? `A side quest of “${parent.title}”. It starts out knowing everything that session knows.`
        : `A new session in ${folder()}.`,
    });
  keepBottom(() => {
    const behind =
      st.behind > 0 &&
      !st.live &&
      h(
        'p',
        { className: 'empty' },
        `Gone back to here: ${st.behind} later message${st.behind > 1 ? 's are' : ' is'} left behind, for good once you send the next one. `,
        h('button', { className: 'link', textContent: 'Bring back', onclick: () => rewind('') })
      );
    $('#col').replaceChildren(...st.turns.map(turnEl), hello || '', behind || '', liveBox);
    renderLive();
    light();
  }, force);
}

// ---------- highlights ----------
// The words a side quest started from, found again in what cc wrote. Markdown has
// turned them into several elements by now, so the search runs over the text
// nodes and forgives whatever whitespace the tags put between the words.
const wordsRe = (excerpt) => new RegExp(excerpt.trim().split(/\s+/).map(reEsc).join('\\s*'));
// the side quests started from this session's words, and the words this session itself came from
function spots() {
  const me = byId(st.cur);
  const from = st.sessions
    .filter((s) => s.parent === st.cur && s.excerpt && !s.archived)
    .map((s) => [s, '↗ ']);
  if (me?.excerpt && byId(me.parent)) from.push([{ ...byId(me.parent), excerpt: me.excerpt }, '↑ ']);
  return from;
}
function findIn(excerpt) {
  const re = wordsRe(excerpt);
  for (const body of document.querySelectorAll('#col > .turn .md')) {
    const nodes = [];
    let text = '';
    const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()); text += n.data) nodes.push([n, text.length]);
    const m = re.exec(text);
    if (!m) continue;
    // an end that falls between two nodes belongs to the one before it
    const at = (o, end) => {
      const [n, start] = nodes.findLast(([, from]) => (end ? from < o : from <= o));
      return [n, o - start];
    };
    const r = new Range();
    r.setStart(...at(m.index));
    r.setEnd(...at(m.index + m[0].length, true));
    return r;
  }
}

// Light them up: each side quest's words in this session with the way into it,
// and the words this session itself came from with the way back.
function light() {
  for (const old of document.querySelectorAll('#col .sq')) old.remove();
  const marks = new Highlight();
  for (const [to, arrow] of spots()) {
    const r = findIn(to.excerpt);
    if (!r) continue;
    marks.add(r);
    const end = r.cloneRange();
    end.collapse(false);
    end.insertNode(
      h(
        'span',
        { className: 'sq', onclick: () => open(to.id, '', arrow === '↑ ' && to.excerpt) },
        h('span', { className: 'dot ' + to.state }),
        arrow + to.title
      )
    );
  }
  CSS.highlights.set('quest', marks);
  lightCli();
}

// Select something cc wrote and the bar offers a side quest on it.
const bar = $('#askbar');
let picked = null;
function hideBar() {
  bar.hidden = true;
  $('#ask-in').value = '';
  CSS.highlights.delete('pick');
  picked = null;
}
$('#col').addEventListener('mouseup', () =>
  setTimeout(() => {
    const sel = getSelection();
    const text = sel.toString().trim();
    if (!text || !byId(st.cur) || !sel.anchorNode.parentElement?.closest('.turn .md')) return;
    picked = { range: sel.getRangeAt(0).cloneRange(), text: text.slice(0, 1000) };
    bar.hidden = false;
    const r = picked.range.getBoundingClientRect();
    const below = r.bottom + 8 + bar.offsetHeight < innerHeight;
    bar.style.left = Math.max(8, Math.min(r.left, innerWidth - bar.offsetWidth - 8)) + 'px';
    bar.style.top = (below ? r.bottom + 8 : r.top - bar.offsetHeight - 8) + 'px';
  })
);
document.addEventListener('mousedown', (e) => bar.contains(e.target) || hideBar());
// typing in the bar takes the selection away; the words stay lit
$('#ask-in').onfocus = () => picked?.range && CSS.highlights.set('pick', new Highlight(picked.range));
$('#ask-in').onkeydown = (e) => {
  if (e.key === 'Escape') hideBar();
  if (e.key === 'Enter' && !e.isComposing) $('#ask-go').click();
};
$('#ask-go').onclick = async () => {
  const excerpt = picked.text;
  const question = $('#ask-in').value.trim();
  const parent = st.cur;
  hideBar();
  const text = `Re “${excerpt}”: ${question || 'tell me more about this.'}`;
  const more = { excerpt, name: (question || excerpt).slice(0, 60) };
  if (view === 'terminal') st.start = { cmd: text, ...more }; // the side quest's CLI starts on the question
  await open(crypto.randomUUID(), parent);
  if (view === 'web') void say(text, more);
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
  renderMap();
  light();
  void loadArts(); // cc may have made or opened one since
}

async function open(id, fork = '', spot = '') {
  const moved = id !== st.cur;
  showMap(false);
  // Seeing a session is not going to its branch: the list moves only when it has no row for it,
  // neither its own nor the one it left behind here.
  const s = byId(id);
  st.on = s?.branch;
  if (s && s.branch !== st.branch && (s.archived || s.from !== st.branch)) go(s.branch);
  if (moved) {
    Object.assign(st, {
      cur: id,
      fork,
      turns: [],
      live: null,
      stream: '',
      asking: [],
      refs: [],
      behind: 0,
      arts: [],
    });
    history.replaceState(null, '', '#' + id);
    renderList();
    renderHead();
    renderSession(true);
    renderArts();
  }
  void loadArts(id);
  if (view === 'terminal') return showCli(id);
  const j = await api('/api/session/' + id);
  if (id !== st.cur) return;
  // a session caught mid-turn keeps streaming under what the transcript already has
  Object.assign(st, {
    turns: j.turns,
    behind: j.behind,
    asking: j.asking,
    stream: '',
    live: j.state === 'busy' ? { blocks: [] } : null,
  });
  renderHead();
  renderSession(moved);
  if (spot) findIn(spot)?.startContainer.parentElement.scrollIntoView({ block: 'center' });
}
const fresh = (fork = '') => {
  void open(crypto.randomUUID(), fork);
  if (view === 'web') input.focus();
};

const act = guard(async (path, body) => {
  await api(path, body);
  await loadList();
});

const say = guard(async (text, more = {}) => {
  const refs = st.refs.filter((r) => text.includes('@' + r.title));
  st.turns.push({
    role: 'user',
    blocks: [{ kind: 'text', text }],
    ctx: refs.map((r) => ({ session: r.title.replace(/"/g, "'"), scope: 'ref' })),
  });
  Object.assign(st, { live: { blocks: [] }, refs: [], sent: text, behind: 0 });
  renderHead();
  renderSession(true);
  const id = st.cur;
  const body = { id, text, fork: st.fork, branch: st.branch, refs: refs.map((r) => r.id), ...more };
  await api('/api/send', body).catch((e) => {
    if (id === st.cur) st.live = null;
    void open(id);
    throw e;
  });
});
// Esc, or Stop. Stopped before cc said or did anything, the message comes
// back into the box to be changed, as in the CLI, and is dropped from the
// conversation: the next one is sent from just before it.
const stop = guard(() => {
  st.early = !!st.live && !st.live.blocks.length && !st.stream;
  return api('/api/interrupt', { id: st.cur });
});
function takeBack() {
  if (!st.early) return;
  st.early = false;
  input.value = st.sent;
  grow();
  input.focus();
  const last = st.turns.findLast((t) => t.role === 'user' && !stopped(t));
  if (last?.uuid && said(last) === st.sent) return rewind(last.uuid);
}
// Go back: the message with this id and everything after it are left behind.
// The server remembers, so it holds across a reload, until the next message is sent.
const rewind = guard(async (at) => {
  if (working()) return toast('cc is still working');
  await api('/api/rewind', { id: st.cur, at });
  await open(st.cur);
});
document.addEventListener(
  'keydown',
  (e) => {
    // Esc first closes whatever is open over the conversation; only then does it stop cc
    const busyElsewhere =
      !$('#menu').hidden ||
      !bar.hidden ||
      !$('#term').hidden ||
      (e.target !== input && e.target.matches?.('input, textarea'));
    if (e.key === 'Escape' && !busyElsewhere && working()) void stop();
  },
  true
);

const send = guard(async () => {
  if (working()) return stop();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  grow();
  $('#menu').hidden = true;
  if (/^\/(clear|new|reset)\b/.test(text)) return fresh(); // here, a clean slate is a new session
  if (/^\/tinify-claude\b/.test(text)) return compact(st.cur); // the same thing the Compact button does
  if (await needsTerminal(text)) return terminal(text);
  return say(text);
});

// Go back to a message and say it differently: the conversation carries on
// from just before it, and what followed is left behind.
function rewrite(t, text, el) {
  if (working()) return toast('cc is still working');
  const box = h('textarea', { value: text, rows: Math.min(12, text.split('\n').length + 1) });
  const go = guard(async () => {
    const said = box.value.trim();
    if (!said) return;
    const k = st.turns.indexOf(t);
    if (k === 0)
      await open(crypto.randomUUID()); // the very first message: a session of its own
    else st.turns = st.turns.slice(0, k);
    await say(said, k === 0 ? {} : { at: t.uuid });
  });
  box.onkeydown = (e) => {
    if (e.key === 'Escape') renderSession();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) (e.preventDefault(), void go());
  };
  el.lastChild.replaceChildren(
    box,
    h(
      'div',
      { className: 'tools' },
      h('span', { textContent: 'what came after this message will be left behind' }),
      h('button', { textContent: 'Cancel', onclick: () => renderSession() }),
      h('button', { className: 'send', textContent: 'Send', onclick: go })
    )
  );
  box.focus();
}

// ---------- the terminal ----------
// Claude Code's own commands are pieces of terminal UI in the CLI (/context,
// /model, /mcp, /plugin…), so they open the real claude on this session. Skills
// and the folder's own commands are prompts for cc and run in the conversation.
const allCommands = () =>
  (commands ??= api('/api/commands')
    .then((all) => [
      ...all,
      // the engine does not list /plugin at all
      ...(all.some((c) => c.name === 'plugin')
        ? []
        : [{ name: 'plugin', about: 'Manage plugins', builtin: true, screen: true, aliases: ['plugins'] }]),
    ])
    .catch(() => []));
async function needsTerminal(text) {
  const name = /^\/(\S+)/.exec(text)?.[1];
  const all = name ? await allCommands() : [];
  if (!all.length) return false;
  const known = all.find((c) => c.name === name || c.aliases?.includes(name));
  return !known || known.screen; // one the engine has never heard of is the CLI's too
}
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
      const row = Math.floor(((e.clientY - screen.top) / screen.height) * x.rows);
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

// The working area in the terminal view: claude itself on the open session.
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

// The words side quests started from, lit in the terminal too. The CLI redraws
// its screen as it pleases, so they are looked for again each time it goes quiet.
function lightCli() {
  for (const old of document.querySelectorAll('#cli-body > .cli-pill')) old.remove();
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
  for (const [to, arrow] of spots()) {
    const m = wordsRe(to.excerpt).exec(text);
    if (!m) continue;
    let first = -1;
    lines.forEach(([y, at], n) => {
      const stop = (lines[n + 1]?.[1] ?? text.length) - 1;
      let a = Math.max(m.index, at);
      const b = Math.min(m.index + m[0].length, stop);
      while (a < b && text[a] === ' ') a++; // not the indent of a wrapped line
      if (a >= b) return;
      mark(y, a - at, b - a, { backgroundColor: '#5a4710', foregroundColor: '#ffd978' });
      if (first < 0) first = y;
    });
    // The way into the side quest (or back) sits in the margin beside the line the
    // words start on, so it never covers what the CLI wrote; it opens out on hover.
    const row = first - buf.viewportY;
    if (row < 0 || row >= x.rows) continue;
    const pill = h(
      'button',
      { className: 'sq cli-pill', title: to.title, onclick: () => open(to.id) },
      arrow.trim(),
      h('span', { textContent: ' ' + to.title })
    );
    pill.style.top = screen.offsetTop + (row * screen.clientHeight) / x.rows + 'px';
    $('#cli-body').append(pill);
  }
}
// Highlight something in the terminal and the same bar offers a side quest on
// it, unless it is what the person is typing themselves.
function offer(words, mouse) {
  // a drag that ran on past the end of the conversation took the input box along
  const text = words.split(/^───/m)[0].trim();
  if (mouse.input || !text || !byId(st.cur)) return;
  picked = { text: text.replace(/\s*\n\s*/g, ' ').slice(0, 1000) };
  bar.hidden = false;
  const below = mouse.y + 14 + bar.offsetHeight < innerHeight;
  bar.style.left = Math.max(8, Math.min(mouse.x - 40, innerWidth - bar.offsetWidth - 8)) + 'px';
  bar.style.top = (below ? mouse.y + 14 : mouse.y - bar.offsetHeight - 14) + 'px';
}

// The sheet: a terminal over the web view, for a command that is a CLI screen, and for compacting.
let closeTerminal = () => {};
const terminal = guard(async (ask = '', { id = st.cur, run = '' } = {}) => {
  if (id === st.cur ? working() : byId(id)?.state === 'busy') return toast('cc is still working');
  if (st.fork && !byId(id) && view === 'web') return toast('Ask the side quest something first');
  $('#term-title').textContent = `${run ? 'Compacting' : 'Terminal'} · ${byId(id)?.title || 'new session'}`;
  $('#term').hidden = false;
  const t = await connect($('#term-body'), { id, run, cmd: ask }, (copy) => {
    $('#term').hidden = true;
    // the web view leaves no CLI running behind it; a tiny copy takes the place of its original
    const done = run ? Promise.resolve() : api('/api/term/close', { id });
    void done.then(loadList).then(() => {
      if (id !== st.cur) return;
      st.cur = '';
      return open(copy || id, st.fork);
    });
  });
  closeTerminal = () => t.close();
});

// Compacting happens in the terminal sheet, the way /tinify-claude looks in the CLI.
const compact = (id) => terminal('', { id, run: 'compact' });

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

// One menu for everything that drops down. An item that returns 'stay' keeps it open.
function menu(anchor, items) {
  const m = $('#menu');
  m.replaceChildren(
    ...items.map(([label, run, className = '']) =>
      h(
        'button',
        {
          className,
          onclick: (e) => {
            e.stopPropagation();
            if (run(e.currentTarget) !== 'stay') m.hidden = true;
          },
        },
        label
      )
    )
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
  menu(e.currentTarget, [
    ['Rename', () => rename(s)],
    [
      'Side quest',
      () => {
        if (view === 'terminal') st.start = { name: `${s.title} · side quest`.slice(0, 60) };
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
    ['Compact', (btn) => sure(btn, 'Compact: are you sure?', () => void compact(s.id))],
    [s.archived ? 'Unarchive' : 'Archive', () => void act('/api/archive', { ids: [s.id], on: !s.archived })],
    [
      'Delete',
      (btn) =>
        sure(btn, quests ? `Trash it and its ${plural(quests, 'side quest')}?` : 'Move to Trash?', () => {
          void act('/api/delete', { id: s.id }).then(() => {
            if (s.id === st.cur) fresh();
          });
        }),
      'danger',
    ],
  ]);
}

// Point this session at another one: "@name" goes into the message, in place
// of an "@…" being typed, and the session is remembered as referred to.
function refer(s, file = s.file) {
  if (view === 'terminal') return insert(`the session “${s.title}” (its transcript: ${file})`);
  const at = input.selectionStart;
  const before = input.value.slice(0, at).replace(/(^|\s)@[^\s@]*$/, '$1');
  const pad = before && !/\s$/.test(before) ? ' ' : '';
  input.value = `${before}${pad}@${s.title} ${input.value.slice(at)}`;
  input.selectionStart = input.selectionEnd = before.length + pad.length + s.title.length + 2;
  st.refs.push(s);
  input.focus();
  grow();
}
// "@" in the box, or the button
function pickSession(anchor, query = '') {
  const found = st.sessions
    .filter((s) => s.id !== st.cur && s.title.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 12);
  menu(
    anchor,
    found.map((s) => [s.title, () => refer(s)])
  );
  $('#menu').firstChild?.classList.add('on');
}
// "/" at the start of the box: every command a session here can run, built-ins first
let commands;
async function pickCommand(query) {
  const all = await allCommands();
  const q = query.toLowerCase();
  if (input.value !== '/' + query) return; // the person has typed on
  const rank = (c) => (c.name === q ? -1 : c.name.startsWith(q) ? 0 : 2) + (c.builtin ? 0 : 1);
  menu(
    input,
    all
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
      .slice(0, 40)
      .map((c) => [
        [h('b', { textContent: '/' + c.name }), h('small', { textContent: ' ' + (c.hint || c.about) })],
        () => {
          input.value = `/${c.name} `;
          input.focus();
        },
      ])
  );
  for (const b of $('#menu').children) b.dataset.runs = 1;
  $('#menu').firstChild?.classList.add('on');
}
function grow() {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

input.addEventListener('input', () => {
  grow();
  const typing = /(^|\s)@([^\s@]*)$/.exec(input.value.slice(0, input.selectionStart));
  const slash = /^\/(\S*)$/.exec(input.value);
  if (typing) pickSession(input, typing[2]);
  else if (slash) void pickCommand(slash[1]);
  else $('#menu').hidden = true;
});
// With a menu open under the box: arrows move, Tab takes the lit item, Esc
// closes. Enter takes it too, and a command then runs at once, as in the CLI.
input.addEventListener('keydown', (e) => {
  const m = $('#menu');
  const lit = !m.hidden && m.querySelector('.on');
  if (lit && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? lit.nextSibling || m.firstChild : lit.previousSibling || m.lastChild;
    lit.classList.remove('on');
    next.classList.add('on');
    return next.scrollIntoView({ block: 'nearest' });
  }
  if (e.key === 'Escape') return void (m.hidden = true);
  if (lit && e.key === 'Tab') return (e.preventDefault(), lit.click());
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (lit) lit.click();
  if (lit && !lit.dataset.runs) return; // a session is only put in the message
  if (!working()) void send();
});
$('#send').onclick = send;
$('#new').onclick = () => fresh();
$('#compact').onclick = (e) => sure(e.currentTarget, 'Are you sure?', () => void compact(st.cur));
$('#terminal').onclick = () => void terminal();
$('#term-x').onclick = () => closeTerminal();
$('#at').onclick = (e) => {
  e.stopPropagation();
  pickSession(e.currentTarget);
};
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
// Files and folders, dropped or picked, go into the message as their path; a
// session dragged from the list goes in as a reference to it.
function insert(text) {
  if (view === 'terminal') return void cli?.type(text + ' '); // typed into the CLI, as a drop on a terminal is
  const at = input.selectionStart ?? input.value.length;
  const before = input.value.slice(0, at);
  const pad = before && !/\s$/.test(before) ? ' ' : '';
  input.value = `${before}${pad}${text} ${input.value.slice(at)}`;
  input.selectionStart = input.selectionEnd = before.length + pad.length + text.length + 1;
  input.focus();
  grow();
}
// The page is not told where a file lives, so the server finds it again; one
// it cannot find is copied into the project instead.
const attach = guard(async (things) => {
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
    if (p) insert(/\s/.test(p) ? `"${p}"` : p);
  }
});
$('#attach').onclick = () => $('#file').click();
$('#file').onchange = (e) => {
  void attach([...e.target.files].map((file) => ({ file })));
  e.target.value = '';
};
const main = $('.main');
main.addEventListener('dragover', (e) => {
  e.preventDefault();
  main.classList.add('dropping');
});
main.addEventListener(
  'dragleave',
  (e) => main.contains(e.relatedTarget) || main.classList.remove('dropping')
);
main.addEventListener('drop', (e) => {
  e.preventDefault();
  main.classList.remove('dropping');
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
  if (into === st.cur)
    for (const [n, m] of made.entries()) if (m.status === 'fulfilled') refer(list[n], m.value.file);
  if (failed) throw failed.reason;
  $('#toast').classList.remove('on');
});

// ---------- live ----------
let drawing = 0;
new EventSource('/api/events').onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'state' || e.type === 'result') void loadList();
  if (e.sid !== st.cur) return;
  if (e.type === 'delta') {
    st.stream += e.text;
    drawing ||= requestAnimationFrame(() => {
      drawing = 0;
      renderLive();
    });
    return;
  }
  if (e.type === 'assistant') {
    st.stream = '';
    (st.live ??= { blocks: [] }).blocks.push(...e.blocks);
  } else if (e.type === 'tool_result') {
    const b = st.live?.blocks.find((x) => x.id === e.toolUseId);
    if (b) Object.assign(b, { result: e.text, isError: e.isError });
  } else if (e.type === 'permission') st.asking.push(e);
  else if (e.type === 'permission_resolved') st.asking = st.asking.filter((a) => a.reqId !== e.reqId);
  else if (e.type === 'error') toast(e.message, 5000);
  else if (e.type === 'result')
    return void open(st.cur).then(takeBack); // the transcript is the truth
  else return;
  renderHead();
  renderLive();
};
addEventListener('focus', () => void loadList());
// nothing tells the page what a CLI is doing, so in the terminal view it looks
setInterval(() => view === 'terminal' && document.visibilityState === 'visible' && void loadList(), 5000);
for (const b of $('#view').children)
  b.onclick = () => {
    if (b.dataset.view === view) return;
    view = document.body.dataset.view = b.dataset.view;
    history.replaceState(null, '', (view === 'web' ? '?view=web' : location.pathname) + location.hash);
    const [id, fork, old] = [st.cur, st.fork, cli];
    cli = null;
    old?.close(); // only the page lets go; the CLI runs on until the web view sends a message
    $('#cli-body').replaceChildren();
    st.cur = '';
    void open(id, fork);
  };

await loadList();
const wanted = location.hash.slice(1);
const first = byId(wanted)
  ? wanted
  : st.sessions.find((s) => !s.archived && s.branch === st.branch)?.id || crypto.randomUUID();
// Opening the page must not start a CLI on a session by itself: that session
// may be open in a terminal somewhere else. One already running here is come back to.
// (?attach#id goes straight to a session by id, listed or not: a way back to a CLI that is running)
if (wanted && new URLSearchParams(location.search).has('attach')) void open(wanted);
else if (view === 'web' || byId(first)?.live || !st.sessions.length) void open(first);
else
  $('#cli-body').replaceChildren(
    h('p', { className: 'empty', textContent: 'Pick a session on the left, or start a new one.' })
  );
