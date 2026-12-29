// The highlight in the terminal, drawn by the page. The CLI takes the mouse for itself and draws a
// highlight of its own, a round trip behind the pointer; so a drag is kept from it here, and only
// clicks and the wheel go to it. The CLI also scrolls by drawing its screen again, so the lines
// that were highlighted are looked for on each new screen and the highlight goes with them.

// ---------- the rules ----------
// Lines are numbered as the conversation has them; `top` is the number of the line the screen
// starts on. `kept`: the lines seen since the highlight began, by number. Where the screen starts
// now is where most of its lines say they are, the highlighted ones counting for more.
export function topFrom(kept, screen, top, picked = () => false) {
  const at = new Map();
  for (const [n, line] of kept)
    if (line.text.trim().length > 2) at.set(line.text, [...(at.get(line.text) ?? []), n]);
  const votes = new Map();
  screen.forEach((text, row) => {
    for (const n of at.get(text) ?? []) votes.set(n - row, (votes.get(n - row) ?? 0) + (picked(n) ? 5 : 1));
  });
  let best = null;
  for (const [t, n] of votes) {
    const more = best === null ? 1 : n - votes.get(best) || Math.abs(best - top) - Math.abs(t - top);
    if (more > 0) best = t;
  }
  return best;
}

// Where words are in what the terminal shows, whatever whitespace the lines put between them.
// `before` and `after` are what stood around them: a short word is on the screen more than once.
const reEsc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const wordsRe = (excerpt, flags = '') =>
  new RegExp(excerpt.trim().split(/\s+/).map(reEsc).join('\\s*'), flags);
export function findWords(text, { excerpt, before = '', after = '' }) {
  const [b, w, a] = [before, excerpt, after].map((x) => (x.trim() ? wordsRe(x).source : ''));
  const m = new RegExp(`${b}\\s*(${w})\\s*${a}`, 'd').exec(text);
  if (m) return { index: m.indices[1][0], length: m[1].length };
  const alone = excerpt.length >= 20 && wordsRe(excerpt).exec(text); // long enough to be the same words
  return alone ? { index: alone.index, length: alone[0].length } : null;
}

const BULLET = /^\s*(?:[●⏺•*-]|\d+[.)])\s+/;
const starts = (line) => (BULLET.exec(line) ?? /^\s*/.exec(line))[0].length;
// The highlighted lines as text to copy or ask about. `full` is the whole line, `from` where the
// highlight starts on it. A line the CLI broke only because it was full is one line again, and the
// margin the conversation is drawn with is left out.
export function wordsOf(lines, width) {
  const margin = Math.min(...lines.filter((l) => l.full.trim()).map((l) => starts(l.full)));
  return lines
    .map(({ part, full, from }, n) => {
      const text = part.replace(/^\s+/, (s) => s.slice(Math.max(0, margin - from))).trimEnd();
      const before = lines[n - 1]?.full.trimEnd();
      if (!n) return text;
      const word = /\S+/.exec(full)?.[0] ?? '';
      const broken =
        before?.trim() &&
        word &&
        !BULLET.test(full) &&
        starts(full) === starts(before) &&
        before.length + 1 + word.length > width;
      return broken ? ' ' + text.trimStart() : '\n' + text;
    })
    .join('')
    .trim();
}

// ---------- on a terminal ----------
const LABEL = / *(?:Jump to bottom|\d+ new messages?) \(click\) ↓ */; // the CLI's own, over whatever line is under it
const passed = new WeakSet(); // clicks that are the CLI's
// `inputTop()`: the row the input box starts on. `onPick(text, { input })`: something was
// highlighted, in the input box or in what cc wrote.
export function selecting(x, box, { inputTop, onPick }) {
  const screen = box.querySelector('.xterm-screen');
  const kept = new Map();
  let top = 0;
  let sel = null; // from and to: { n, col }, both ends in it; input: it is in the input box
  let drag = null;
  let drawn = null;
  const taken = () => x.modes.mouseTrackingMode !== 'none'; // else the terminal selects by itself
  const line = (row) => x.buffer.active.getLine(x.buffer.active.viewportY + row);
  const textAt = (row) => line(row)?.translateToString(true) ?? '';
  const end = (input = sel?.input) => (input ? x.rows : Math.min(x.rows, inputTop()));
  const rows = () => Array.from({ length: end() }, (_, r) => textAt(r));
  const ends = () => {
    const { from: a, to: b } = sel;
    return a.n < b.n || (a.n === b.n && a.col <= b.col) ? [a, b] : [b, a];
  };
  const picked = (n) => {
    if (!sel) return false;
    const [a, b] = ends();
    return n >= a.n && n <= b.n;
  };
  const cells = (row) =>
    Array.from({ length: x.cols }, (_, c) => {
      const cell = line(row)?.getCell(c);
      return cell?.getWidth() === 0 ? '' : cell?.getChars() || ' ';
    });
  const keep = (texts) =>
    texts.forEach((text, row) => {
      const n = top + row;
      const had = kept.get(n);
      const label = LABEL.exec(text);
      if (had?.text === text || (had && !had.label && (label || (picked(n) && !drag)))) return;
      const all = cells(row);
      if (label) all.fill(' ', label.index, label.index + label[0].length);
      kept.set(n, { text, cells: all, label: !!label });
    });

  // the part of it that is on the screen; nothing if cc has drawn something else there
  function draw() {
    const was = drawn;
    drawn = null;
    if (sel) {
      const [a, b] = ends();
      const [r1, r2] = [Math.max(0, a.n - top), Math.min(end() - 1, b.n - top)];
      let same = false;
      for (let r = r1; r <= r2 && !same; r++) same = textAt(r) === kept.get(top + r)?.text;
      if (same) {
        const c1 = top + r1 === a.n ? a.col : 0;
        const c2 = top + r2 === b.n ? b.col : x.cols - 1;
        drawn = { r1, c1, r2, c2 };
        x.select(c1, x.buffer.active.viewportY + r1, (r2 - r1) * x.cols + c2 - c1 + 1);
      }
    }
    if (was && !drawn) x.clearSelection();
  }
  function clear() {
    if (!sel) return x.clearSelection();
    sel = null;
    kept.clear();
    draw();
  }
  function text() {
    if (!sel) return x.getSelection();
    const [a, b] = ends();
    const all = [];
    for (let n = a.n; n <= b.n; n++) {
      const l = kept.get(n) ?? { text: '', cells: [] };
      const from = n === a.n ? a.col : 0;
      const part = l.cells.slice(from, n === b.n ? b.col + 1 : x.cols).join('');
      all.push({ part, full: l.text, from });
    }
    return wordsOf(all, x.cols - 2);
  }

  // where the pointer is, on the nearest line there is to highlight; `out`: above or below them
  function cellAt(e, input) {
    const r = screen.getBoundingClientRect();
    const row = Math.floor(((e.clientY - r.top) / r.height) * x.rows);
    const last = end(input) - 1;
    const at = Math.max(0, Math.min(last, row));
    let col = Math.floor(((e.clientX - r.left) / r.width) * x.cols);
    col = Math.max(0, Math.min(x.cols - 1, col));
    while (col > 0 && line(at)?.getCell(col)?.getWidth() === 0) col--; // the second half of a wide letter
    return { n: top + at, col, row, out: row < 0 ? -1 : row > last ? 1 : 0 };
  }
  // held past the first or last line, the conversation scrolls on under it
  function pull() {
    if (!drag?.moved || drag.whole || sel?.input) return;
    const { out } = cellAt(drag.last);
    if (!out) return;
    const r = screen.getBoundingClientRect();
    screen.dispatchEvent(
      new WheelEvent('wheel', {
        ...{ bubbles: true, cancelable: true, deltaMode: 1, deltaY: out },
        ...{ clientX: r.left + r.width / 2, clientY: r.top + r.height / 3 },
      })
    );
  }
  function begin(from, to, input) {
    sel = { from, to, input };
    keep(rows());
    draw();
  }
  // the word under a double click, the line under a triple one
  function whole({ n, col }, input, times) {
    let [a, b] = [0, x.cols - 1];
    if (times === 2) {
      const all = cells(n - top);
      if (all[col] === ' ') return;
      [a, b] = [col, col];
      while (a > 0 && all[a - 1] !== ' ') a--;
      while (b < x.cols - 1 && all[b + 1] !== ' ') b++;
    }
    begin({ n, col: a }, { n, col: b }, input);
  }

  function down(e) {
    if (passed.has(e) || !taken() || e.button || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    letGo();
    clear();
    x.focus();
    top = 0;
    const input = cellAt(e, true).row >= inputTop();
    const cell = cellAt(e, input);
    if (e.detail > 1) whole(cell, input, e.detail);
    drag = { target: e.target, first: e, last: e, cell, input, moved: !!sel, whole: !!sel };
    drag.timer = setInterval(pull, 50);
    document.addEventListener('mousemove', move, true);
    document.addEventListener('mouseup', up, true);
  }
  function move(e) {
    e.stopPropagation();
    drag.last = e;
    if (drag.whole) return;
    const { first, cell, input } = drag;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) < 4) return;
      drag.moved = true;
      return begin(cell, cellAt(e, input), input);
    }
    if (!sel) return;
    const to = cellAt(e);
    if (sel.to.n === to.n && sel.to.col === to.col) return;
    sel.to = to;
    draw();
  }
  function letGo() {
    clearInterval(drag?.timer);
    drag = null;
    document.removeEventListener('mousemove', move, true);
    document.removeEventListener('mouseup', up, true);
  }
  function up(e) {
    if (e.button) return;
    e.stopPropagation();
    const { target, first, moved, input } = drag;
    letGo();
    if (moved) {
      // what the drag ended on was not clicked
      const not = (c) => c.stopPropagation();
      addEventListener('click', not, { once: true, capture: true });
      setTimeout(() => removeEventListener('click', not, true));
      const words = text();
      return void (words ? onPick(words, { input }) : clear());
    }
    // a click, then, and the CLI's
    for (const [type, buttons] of [
      ['mousedown', 1],
      ['mouseup', 0],
    ]) {
      const { clientX, clientY, screenX, screenY } = first;
      const click = new MouseEvent(type, {
        ...{ bubbles: true, cancelable: true, view: window, detail: 1, button: 0, buttons },
        ...{ clientX, clientY, screenX, screenY },
      });
      passed.add(click);
      (target.isConnected ? target : screen).dispatchEvent(click);
    }
  }
  box.addEventListener('mousedown', down, true);
  box.addEventListener('mouseup', () => {
    // the terminal's own selection, where the CLI leaves the mouse alone
    if (!taken()) setTimeout(() => x.hasSelection() && onPick(x.getSelection(), { input: false }));
  });

  x.onWriteParsed(() => {
    if (!sel) return;
    const now = rows();
    const t = topFrom(kept, now, top, picked);
    if (t === null) return draw();
    top = t;
    if (drag && !drag.whole) sel.to = cellAt(drag.last);
    keep(now);
    draw();
  });
  // the terminal forgets a selection whenever something is sent to the CLI, the wheel included
  x.onSelectionChange(() => drawn && !x.hasSelection() && draw());
  x.onResize(clear);

  return {
    clear,
    text,
    stop: letGo,
    // the rest of the lines it starts and ends on
    around() {
      if (!sel) return { before: '', after: '' };
      const [a, b] = ends();
      const cellsOf = (n) => kept.get(n)?.cells ?? [];
      const before = cellsOf(a.n).slice(0, a.col).join('').replace(BULLET, '').trim();
      const after = cellsOf(b.n)
        .slice(b.col + 1)
        .join('')
        .trim();
      return { before: before.slice(-60), after: after.slice(0, 60) };
    },
    // where the words are on the page, to put something under them
    place() {
      const own = x.getSelectionPosition();
      if (!own) return null;
      const r = screen.getBoundingClientRect();
      const [w, h] = [r.width / x.cols, r.height / x.rows];
      const y = x.buffer.active.viewportY;
      const { r1, c1, r2 } = drawn ?? { r1: own.start.y - y, c1: own.start.x, r2: own.end.y - y };
      const left = r1 === r2 ? c1 : starts(textAt(r2));
      return { left: r.left + left * w, top: r.top + r1 * h, bottom: r.top + (r2 + 1) * h };
    },
  };
}
