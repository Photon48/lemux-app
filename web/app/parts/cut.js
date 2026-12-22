// cut: "Cut here" in the bar under a highlight in the terminal, the lines that would leave dimmed
// while it is there, and the line that says where a session that was cut goes on. Handed the page
// as window.lemux (see the end of app.js).
const L = window.lemux;
const { h, $, st, api, byId } = L;

// ---------- the bar ----------
let at = null; // the turn the cut would come after, while the bar offers it
let dimmed = [];
const button = h('button', { className: 'act cut-here', textContent: 'Cut here', hidden: true });
$('#askbar').append(button);

function undim() {
  for (const d of dimmed) d.dispose();
  dimmed = [];
}
// the CLI draws the conversation, so its rows are dimmed where they are now
function dim(from) {
  undim();
  const x = L.term();
  if (!x || from < 0) return;
  const { viewportY, baseY, cursorY } = x.buffer.active;
  for (let n = from; n < L.convRows().length; n++) {
    const marker = x.registerMarker(viewportY + n - baseY - cursorY);
    const d = marker && x.registerDecoration({ marker, width: x.cols, foregroundColor: '#3f4853' });
    dimmed.push(...[d, marker].filter(Boolean));
  }
}
// the row a highlight ends on: a drag often runs on to the next, taking nothing of it along
function endOf(words, [first, last], rows) {
  const end = words.trim().split('\n').pop().trim();
  for (let n = Math.min(last, rows.length - 1); n >= first; n--) {
    const row = rows[n].trim();
    if (row && (row.includes(end) || words.includes(row))) return n;
  }
  return Math.min(last, rows.length - 1);
}

let asked = 0;
async function look(where) {
  const n = ++asked;
  const [id, rows] = [st.cur, L.convRows()];
  const j = await api('/api/workshop/cut/find', { id, rows, ...where(rows) }).catch(() => null);
  if (n !== asked) return; // the bar has gone, or the screen has moved on
  at = j?.turn || null;
  button.hidden = !at;
  dim(at ? j.from : -1);
}
L.on('highlight', (words, rows) => void look((all) => ({ row: endOf(words, rows, all) })));
L.on('unhighlight', () => {
  asked++;
  at = null;
  button.hidden = true;
  undim();
});
// scrolled with the bar still up: the rows that would leave are others now
let still;
$('#cli-body').addEventListener(
  'wheel',
  () => {
    if (!at) return;
    undim();
    clearTimeout(still);
    still = setTimeout(() => at && void look(() => ({ turn: at })), 300);
  },
  { capture: true, passive: true }
);

button.onclick = L.guard(async () => {
  const [id, turn] = [st.cur, at];
  L.hideBar();
  L.leaveCli('Cutting…');
  try {
    await api('/api/workshop/cut', { id, turn });
  } finally {
    await L.loadList();
    if (id === st.cur) void L.showCli(id);
  }
});

// ---------- where it goes on ----------
const line = h('div', { className: 'cut-line', hidden: true });
$('#strip').after(line);
function mark() {
  const next = byId(byId(st.cur)?.continues);
  line.hidden = !next;
  if (next)
    L.draw(line, [next.id, next.title], () => [
      'Cut here · continues in ',
      h('button', { className: 'link', textContent: next.title, onclick: () => L.open(next.id) }),
    ]);
}
L.on('head', mark);
mark();
