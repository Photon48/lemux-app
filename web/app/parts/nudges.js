// nudges: one line above the terminal that says, at the moment it is useful, what the person can
// do here: shorten a long session, merge a side quest back, share an artifact.
// One at a time, each with a way to say "I know". Told three times about one kind of thing, the
// person is taken to know it, and that kind is not said again.
const L = window.lemux;
const { h, $, st, byId, nameOf, moveTo } = L;

const KEY = 'lemux-nudges';
const ENOUGH = 3;
const known = () => JSON.parse(localStorage.getItem(KEY) || '{}');
// `news`: it reports something that happened, so it is said every time, not three times only
const closed = (kind, about, news) => {
  const all = known()[kind] ?? [];
  return (!news && all.length >= ENOUGH) || all.includes(about);
};
function close(kind, about) {
  const all = known();
  all[kind] = [...new Set([...(all[kind] ?? []), about])];
  localStorage.setItem(KEY, JSON.stringify(all));
  render();
}

const said = (s) => !!s.file; // something has been said in it: it has a transcript
const specs = () => st.shop.specs ?? [];
const statusOf = (key) => st.shop.groups.find((g) => g.key === key)?.name;
// a spec this session moved by itself, last: what the nudge is about is that one move
const movedBy = (s) => specs().find((x) => x.moved?.by === s.id);
const aboutSpec = (about) => specs().find((x) => x.name === about.split('\n')[0]);
// each: when it applies to the open session, what it is about (so that "I know" is about that
// one thing), what it says, and a button if there is one thing to press (or a function that
// gives the button for what it is about)
const NUDGES = [
  {
    // a session moved its spec by itself: the person is told, and can move it back
    kind: 'moved',
    news: true,
    about: (s) => {
      const x = movedBy(s);
      return x && `${x.name}\n${x.moved.at}`;
    },
    says: (s, about) => {
      const x = aboutSpec(about);
      return `This session moved ${x.name} from ${statusOf(x.moved.from)} to ${statusOf(x.group)}.`;
    },
    act: (s, about) => {
      const x = aboutSpec(about);
      // Completed is final, and a move the table does not have is not offered
      return x.moves?.[x.moved.from] ? null : ['Move it back', () => moveTo(x.name, x.moved.from)];
    },
  },
  {
    // main and its spec changed the same lines: the app merged nothing, and it waits for its session
    kind: 'collision',
    news: true,
    about: (s) => {
      const x = specs().find((y) => y.holder === s.id && y.group === 'doing' && y.collision);
      return x && `${x.name}\n${x.collision.join()}`;
    },
    says: (s, about) =>
      `${aboutSpec(about).name} and main changed the same lines. Send this session a message and it will settle them, or ask you which is right.`,
  },
  {
    kind: 'staging',
    news: true,
    about: (s) => specs().find((x) => x.holder === s.id && x.group === 'doing' && x.progress === 100)?.name,
    says: (s, name) => `${name} is at 100%. Move it to Staging.`,
    act: (s, name) => ['Move it to Staging', () => moveTo(name, 'staging')],
  },
  {
    // it was just refused a change to the project's files
    kind: 'locked',
    about: (s) => st.shop.blocked?.includes(s.id) && s.id,
    says: () =>
      'This session holds no spec that is In progress, so it cannot change code. Drag a To do spec onto it to start one.',
  },
  {
    kind: 'compact',
    about: (s) => said(s) && s.long && s.id,
    says: () => 'This session is getting long. Compact keeps what matters and shortens the rest.',
    act: ['Compact', () => L.askCompact(st.cur)],
  },
  {
    // highlighting is a gesture nobody finds by looking
    kind: 'aside',
    about: (s) => said(s) && !L.asides?.().length && !st.sessions.some((x) => x.parent) && 'aside',
    says: () => 'Highlight any words cc wrote to ask about them. The answer opens right there.',
  },
  {
    kind: 'merge',
    about: (s) => said(s) && byId(s.parent) && s.id,
    says: (s) =>
      `Done with this side quest? Drag it onto “${nameOf(s.parent)}” to merge what it found back in.`,
  },
  {
    kind: 'share',
    about: (s) =>
      st.sessions.filter((x) => !x.archived).length > 1 &&
      (st.shop.artifacts ?? []).find((a) => !a.shared && a.owners.includes(s.id))?.key,
    says: (s, key) =>
      `Only this session can use “${st.shop.artifacts.find((a) => a.key === key).title}”. Drag it to Shared, or use its ⋯, to give it to every session.`,
  },
  {
    kind: 'widget',
    about: (s) =>
      !localStorage.getItem('lemux-widget-mentioned') && document.querySelector('#widgets .wbody') && s.id,
    says: () => 'Drag a widget onto the terminal to ask cc about it. Click it first to use its controls.',
  },
  {
    kind: 'older',
    about: () => L.unlisted() && 'older',
    says: () => 'Only what you are working on is listed. The other sessions are under Older, below the list.',
  },
  {
    kind: 'ask',
    about: () => st.sessions.filter((x) => !x.archived).length >= 6 && 'ask',
    says: () => 'Lost track of where something is? Ask lemux, top left, points at the session, spec or file.',
  },
];

const line = h('div', { className: 'nudge-line', hidden: true });
$('#work').before(line);
let showing = '';
function render() {
  const s = byId(st.cur);
  let tip, about;
  for (const t of s ? NUDGES : []) {
    about = t.about(s);
    if (about && !closed(t.kind, about, t.news)) {
      tip = t;
      break;
    }
  }
  const now = tip ? tip.kind + about : '';
  if (now === showing) return;
  showing = now;
  line.hidden = !tip;
  if (!tip) return;
  const act = typeof tip.act === 'function' ? tip.act(s, about) : tip.act;
  line.replaceChildren(
    h('span', { className: 'dot' }),
    h('span', { className: 'says', textContent: tip.says(s, about) }),
    ...(act ? [h('button', { className: 'do', textContent: act[0], onclick: act[1] })] : []),
    h('button', { className: 'x', textContent: 'Got it', onclick: () => close(tip.kind, about) })
  );
}
for (const what of ['head', 'shop', 'list', 'widgets-drawn']) L.on(what, render);
render();
