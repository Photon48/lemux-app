// tips: one line above the terminal that says, at the moment it is useful, what the person can
// do here: shorten a long session, merge a side quest back, share an artifact, hand a spec over.
// One at a time, each with a way to say "I know". Told three times about one kind of thing, the
// person is taken to know it, and that kind is not said again.
const L = window.lemux;
const { h, $, st, byId, nameOf } = L;

const KEY = 'lemux-tips';
const ENOUGH = 3;
const known = () => JSON.parse(localStorage.getItem(KEY) || '{}');
const closed = (kind, about) => {
  const all = known()[kind] ?? [];
  return all.length >= ENOUGH || all.includes(about);
};
function close(kind, about) {
  const all = known();
  all[kind] = [...new Set([...(all[kind] ?? []), about])];
  localStorage.setItem(KEY, JSON.stringify(all));
  render();
}

const held = (spec) => st.shop.groups.find((g) => g.key === spec.group)?.held;
const quiet = (s) => s.state === 'idle' && !!s.file;
// each: when it applies to the open session, what it is about (so that "I know" is about that
// one thing), what it says, and a button if there is one thing to press
const TIPS = [
  {
    kind: 'compact',
    about: (s) => quiet(s) && s.long && s.id,
    says: () => 'This session is getting long. Compact keeps what matters and shortens the rest.',
    act: ['Compact', () => $('#compact').click()],
  },
  {
    kind: 'cut',
    about: (s) => quiet(s) && s.long && closed('compact', s.id) && s.id,
    says: () =>
      'Did the topic change along the way? Highlight where it changed and choose Cut here: the rest becomes its own session.',
  },
  {
    kind: 'merge',
    about: (s) => quiet(s) && byId(s.parent) && s.id,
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
    kind: 'pass',
    about: () => st.shop.specs.find((x) => held(x) && !x.holder)?.name,
    says: (s, name) => `No session has ${name} yet. Drag it onto a session to hand it over.`,
  },
  {
    kind: 'ask',
    about: () => st.sessions.filter((x) => !x.archived).length >= 6 && 'ask',
    says: () => 'Lost track of where something is? Ask lemux, top left, points at the session, spec or file.',
  },
];

const line = h('div', { className: 'nudge-line', hidden: true });
$('#strip').after(line);
let showing = '';
function render() {
  const s = byId(st.cur);
  // the Compact button itself says so too, for as long as the session is long
  $('#compact')?.classList.toggle('nudge', !!s?.long);
  let tip, about;
  for (const t of s ? TIPS : []) {
    about = t.about(s);
    if (about && !closed(t.kind, about)) {
      tip = t;
      break;
    }
  }
  const now = tip ? tip.kind + about : '';
  if (now === showing) return;
  showing = now;
  line.hidden = !tip;
  if (!tip) return;
  line.replaceChildren(
    h('span', { className: 'dot' }),
    h('span', { className: 'says', textContent: tip.says(s, about) }),
    ...(tip.act ? [h('button', { className: 'do', textContent: tip.act[0], onclick: tip.act[1] })] : []),
    h('button', { className: 'x', textContent: 'Got it', onclick: () => close(tip.kind, about) })
  );
}
for (const what of ['head', 'shop', 'list']) L.on(what, render);
render();
