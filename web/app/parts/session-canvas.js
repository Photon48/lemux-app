// session canvas: the open session's drawing, in the middle, with the terminal to its right. The
// editor is lemux's fork of Excalidraw (excalidraw/), in a frame of its own that reaches nothing:
// this file hands it the drawing, saves what it says changed, and passes on what is dragged out.
const L = window.lemux;
const { h, $, st, api, toast, guard } = L;

const PAGE = '/excalidraw/frame.html';
const cli = $('#cli');
const work = $('#work');
const seen = JSON.parse(localStorage.getItem('lemux-canvas-open') || '[]'); // the sessions it is open in
const isOpen = (id) => seen.includes(id);
function remember(id, on) {
  const at = seen.indexOf(id);
  if (at >= 0) seen.splice(at, 1);
  if (on) seen.push(id);
  localStorage.setItem('lemux-canvas-open', JSON.stringify(seen.slice(-200)));
}

// ---------- one session's canvas ----------
const ending = new Set(); // those that are closed and still have something to say
// `box`: where its frame goes. Kept until another session's is shown, and then until it is saved.
function canvasOf(id, box) {
  const c = { id, rev: 0, going: null, next: null, loaded: false, drawn: false }; // drawn: on it when it was opened
  const frame = h('iframe', { title: 'Canvas', src: PAGE });
  const tell = (m) => frame.contentWindow?.postMessage({ canvas: m }, location.origin);
  const state = (s) => {
    c.rev = s.rev;
    tell({ changed: s.changed, lost: s.lost });
    if (s.draw.length) tell({ draw: s.draw });
  };
  // one save at a time, and the latest drawing next
  async function save(scene) {
    const files = [...(c.next?.files ?? []), ...scene.files];
    c.next = { elements: scene.elements, files };
    if (c.going) return;
    while (c.next) {
      const now = c.next;
      c.next = null;
      c.going = api('/api/workshop/canvas', { id, rev: c.rev, ...now });
      try {
        const s = await c.going;
        if (s.behind) {
          // drawn on somewhere else as well: both are put together, and saved again
          const theirs = await api(`/api/canvas?id=${id}`);
          c.rev = theirs.rev;
          tell({ merge: theirs });
        } else {
          tell({ saved: now.files.map((f) => f.id) });
          state(s);
        }
      } catch (e) {
        toast(`The canvas could not be saved: ${e.message}`, 6000);
      }
    }
    c.going = null;
  }
  c.hear = guard(async (m) => {
    if (m.here) {
      const scene = await api(`/api/canvas?id=${id}`);
      c.rev = scene.rev;
      c.draw = scene.draw;
      c.drawn = scene.elements.length > 0;
      tell({ load: scene });
    }
    if (m.ready) {
      c.loaded = true;
      if (c.draw.length) tell({ draw: c.draw });
    }
    if (m.scene) await save(m.scene);
    if (m.picture) await api('/api/workshop/canvas/picture', { id, ...m.picture }).catch(() => {}); // its region is gone
    if ('drag' in m) hold(m.drag && { id, region: m.drag, name: m.name });
    if (m.bring) mention(id, { region: m.bring });
  });
  // changed by the app: a merge pasted into it, or cc read a region
  c.look = async () => {
    if (c.going || !c.loaded) return;
    const s = await api(`/api/canvas?id=${id}&state`);
    if (c.going) return;
    if (s.rev === c.rev) return tell({ changed: s.changed });
    const theirs = await api(`/api/canvas?id=${id}`);
    c.rev = theirs.rev;
    tell({ merge: theirs });
  };
  c.redraw = async () => {
    const s = await api(`/api/canvas?id=${id}&state`);
    if (s.rev === c.rev) tell({ draw: s.draw });
  };
  c.is = (source) => source === frame.contentWindow;
  c.flush = () => tell({ flush: true });
  c.end = () => {
    // it goes once what it still has to say was heard: the last of the drawing, and its pictures
    ending.add(c);
    frame.classList.add('away');
    c.flush();
    setTimeout(async () => {
      await c.going?.catch(() => {});
      setTimeout(() => (ending.delete(c), frame.remove()), 2500);
    }, 300);
  };
  box.append(frame);
  return c;
}

// ---------- in the page ----------
const box = h('section', { id: 'canvas', className: 'away', ariaLabel: 'Canvas' });
const edge = h('div', {
  id: 'canvas-edge',
  role: 'separator',
  ariaLabel: 'Width of the canvas',
  hidden: true,
});
edge.tabIndex = 0;
const behind = h('div', { id: 'canvas-behind', className: 'away', ariaHidden: 'true' }); // canvases drawn out of sight, for pictures
cli.before(box, edge);
document.body.append(behind);
const button = h('button', { className: 'act', id: 'canvas-open', textContent: 'Canvas' });
$('#compact').before(button);

let shown = null; // the canvas in the page
let folded = localStorage.getItem('lemux-canvas-folded') === '1'; // the bar was folded for it, not by the person
const foldedBy = (on) => {
  folded = on;
  localStorage.setItem('lemux-canvas-folded', on ? '1' : '');
};
let settling = false; // the bar is being moved from here
function bar(tab) {
  settling = true;
  L.bar.show(tab);
  settling = false;
}
const barOpen = () => ['widgets', 'specs'].find((t) => L.bar.showing(t));

function render() {
  const id = st.cur;
  button.hidden = !id;
  const on = !!id && !missing && isOpen(id);
  if (shown && (!on || shown.id !== id)) {
    shown.end();
    shown = null;
  }
  if (on && !shown) shown = canvasOf(id, box);
  box.classList.toggle('away', !on); // not hidden: one that is ending could not draw its pictures
  edge.hidden = !on;
  work.classList.toggle('drawn', on);
  button.ariaPressed = String(on);
  button.title = on ? 'Close the canvas' : 'Draw, and point cc at what you drew';
  const tab = barOpen();
  if (on && tab) {
    foldedBy(true);
    localStorage.setItem('lemux-canvas-tab', tab);
    bar('');
  }
  if (!on && folded) {
    foldedBy(false);
    if (!tab) bar(localStorage.getItem('lemux-canvas-tab') || 'widgets');
  }
}
let missing = '';
const toggle = guard(async () => {
  if (!st.cur) return;
  if (missing) throw new Error(missing);
  remember(st.cur, !isOpen(st.cur));
  render();
});
button.onclick = toggle;
// the bar and the canvas are not open together: the one that is opened closes the other
L.on('bar', () => {
  if (settling || !shown || !barOpen()) return;
  foldedBy(false);
  remember(st.cur, false);
  render();
});
L.on('head', () => shown?.id !== st.cur && render());

// a build of it that is not there: the rest of the app goes on without
const there = await fetch(PAGE).then(
  (r) => r.ok,
  () => false
);
const script = there && (await fetch('/excalidraw/canvas.js', { method: 'HEAD' }).then((r) => r.ok));
if (!script) missing = 'The canvas is not in this copy of lemux. Run npm run build in its excalidraw folder.';

// ---------- the line between it and the terminal ----------
const LEAST = 340; // px a terminal can be read at
const WIDTH = 'lemux-canvas-terminal';
const widen = (px) => work.style.setProperty('--terminal', `${Math.max(LEAST, Math.round(px))}px`);
widen(Number(localStorage.getItem(WIDTH)) || 460);
const keepWidth = () => localStorage.setItem(WIDTH, String(cli.offsetWidth));
edge.onpointerdown = (e) => {
  e.preventDefault();
  edge.setPointerCapture(e.pointerId);
  work.classList.add('sizing'); // the frame would take the pointer
  edge.onpointermove = (m) => widen(work.getBoundingClientRect().right - m.clientX);
  edge.onpointerup = edge.onpointercancel = () => {
    edge.onpointermove = edge.onpointerup = edge.onpointercancel = null;
    work.classList.remove('sizing');
    keepWidth();
  };
};
edge.onkeydown = (e) => {
  const by = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
  if (!by) return;
  e.preventDefault();
  widen(cli.offsetWidth + by);
  keepWidth();
};

// ---------- out of the canvas, into the chat ----------
const MENTIONED = 'lemux-region-mentioned';
function mention(id, thing) {
  if (thing.region) localStorage.setItem(MENTIONED, '1');
  // its name has to be saved before the app can be asked for it
  shown?.flush();
  setTimeout(async () => {
    await shown?.going?.catch(() => {});
    if (id === st.cur) await L.bring(id, [thing]);
  }, 60);
}
// A tag is dragged inside the frame, so the page's own dragging does not know of it.
let held = null;
function hold(what) {
  held = what || null;
  if (!held) L.hideLabel();
  cli.classList.toggle('takes', !!held);
}
cli.addEventListener(
  'dragover',
  (e) => {
    if (!held) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    L.label(e, `Put ${held.name} in the prompt`, true);
  },
  true
);
cli.addEventListener('dragleave', (e) => held && !cli.contains(e.relatedTarget) && L.hideLabel(), true);
cli.addEventListener(
  'drop',
  (e) => {
    if (!held) return;
    e.preventDefault();
    e.stopPropagation();
    const { id, region } = held;
    hold(null);
    mention(id, { region });
  },
  true
);
// the button itself stands for the whole canvas
L.carry(button, {
  name: 'Canvas',
  places: '#work',
  onto: (x) =>
    st.cur &&
    x.closest('#work') && {
      el: work,
      says: 'Put the whole canvas in the prompt',
      run: () => mention(st.cur, { canvas: true }),
    },
});

// ---------- what the app says ----------
const others = new Map(); // canvases drawn out of sight, by session
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data?.canvas) return;
  const c = [shown, ...others.values(), ...ending].find((x) => x?.is(e.source));
  if (c) void c.hear(e.data.canvas);
});
L.on('canvas', (id) => {
  if (shown?.id === id) void shown.look().catch(() => {});
  L.emit('canvas-drawn');
});
// cc is waiting for a picture: of the canvas in the page, or of one that is not on show
L.on('canvas-pictures', (id) => {
  if (missing) return;
  if (shown?.id === id) return void shown.redraw().catch(() => {});
  if (others.has(id)) return;
  others.set(id, canvasOf(id, behind));
  setTimeout(() => {
    others.get(id)?.end();
    others.delete(id);
  }, 12_000);
});
L.canvas = {
  shown: () => shown?.loaded && shown.id,
  drawn: () => !!shown?.drawn,
  mentioned: () => !!localStorage.getItem(MENTIONED),
};
render();
