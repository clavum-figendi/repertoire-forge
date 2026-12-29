import { Position } from './position.js';

const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const BASE = import.meta.env?.BASE_URL || './';
export const pieceSrc = (color, type) => `${BASE}pieces/${color}${type}.svg`;
const FILES = 'abcdefgh';

function squareXY(square, flipped) {
  let x = FILES.indexOf(square[0]), y = 8 - Number(square[1]);
  if (flipped) { x = 7 - x; y = 7 - y; }
  return [x + 0.5, y + 0.5];
}

function arrowSvg(arrows, flipped) {
  return arrows.map(({ from, to, kind = 'good', weight = 1 }) => {
    const [x1, y1] = squareXY(from, flipped), [x2, y2] = squareXY(to, flipped);
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const width = 0.08 + 0.1 * weight, head = 0.3 + 0.12 * weight, half = 0.2 + 0.08 * weight;
    const bx = x2 - ux * (head + 0.1), by = y2 - uy * (head + 0.1);
    const tip = [[x2 - ux * 0.1, y2 - uy * 0.1], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]].map(p => p.map(n => n.toFixed(3)).join(',')).join(' ');
    return `<g class="arrow arrow-${kind}"><line x1="${(x1 + ux * 0.2).toFixed(3)}" y1="${(y1 + uy * 0.2).toFixed(3)}" x2="${bx.toFixed(3)}" y2="${by.toFixed(3)}" stroke-width="${width.toFixed(3)}"/><polygon points="${tip}"/></g>`;
  }).join('');
}

/**
 * Interactive board. options: fen, flipped, interactive, onMove(uci) (may return a promise),
 * arrows [{from,to,kind,weight}], last {from,to}, marks {square: 'good'|'bad'}.
 * Supports tap-to-move and drag-and-drop, legal-move dots and promotion choice.
 */
export function mountBoard(root, options) {
  // `cursor` is the square the arrow keys moved to. `looks` holds what each square shows, so that a move
  // redraws the two squares it touches and not the other 62.
  let o, selected, cursor, drag = null;
  root.innerHTML = `<div class="board-grid" role="grid" aria-label="Chess board">${'<button type="button"></button>'.repeat(64)}</div><svg class="board-arrows" viewBox="0 0 8 8" aria-hidden="true"></svg>`;
  const [grid, svg] = root.children, squares = [...grid.children], looks = squares.map(() => ({}));
  const change = (look, name, value, apply) => { if (look[name] !== value) apply(look[name] = value); };
  const elementAt = square => root.querySelector(`[data-square="${square}"]`);
  let arrows = '';
  function draw() {
    const position = new Position(o.fen), turn = position.turn(), check = position.isCheck(), targets = new Set(selected ? position.moves(selected).map(m => m.to) : []);
    const focus = selected || cursor || (o.flipped ? 'e7' : 'e2');
    squares.forEach((el, i) => {
      const column = i & 7, row = i >> 3, file = FILES[o.flipped ? 7 - column : column], rank = o.flipped ? row + 1 : 8 - row, sq = file + rank, p = position.get(sq), look = looks[i];
      change(look, 'class', ['sq', (row + column) % 2 ? 'dark' : 'light', selected === sq && 'selected', targets.has(sq) && 'target', p && 'occupied', (o.last?.from === sq || o.last?.to === sq) && 'last',
        o.marks[sq] && 'mark-' + o.marks[sq], check && p?.type === 'k' && p.color === turn && 'check', drag?.ghost && drag.from === sq && 'lifted'].filter(Boolean).join(' '), value => { el.className = value; });
      change(look, 'name', `${sq} ${p ? `${p.color === 'w' ? 'white' : 'black'} ${NAMES[p.type]}` : 'empty'}`, value => { el.dataset.square = sq; el.setAttribute('aria-label', value); });
      change(look, 'tab', sq === focus ? 0 : -1, value => { el.tabIndex = value; });
      change(look, 'html', (column ? '' : `<span class="coord rank">${rank}</span>`) + (row < 7 ? '' : `<span class="coord file">${file}</span>`) + (p ? `<img src="${pieceSrc(p.color, p.type)}" alt="" draggable="false">` : ''), value => { el.innerHTML = value; });
    });
    grid.classList.toggle('interactive', o.interactive);
    const lines = arrowSvg(o.arrows, o.flipped);
    if (lines !== arrows) svg.innerHTML = arrows = lines;
  }
  function update(next) {
    // A repaint of the same position, by work in the background for example, leaves a picked-up piece alone.
    if (next.fen !== o?.fen || next.flipped !== o.flipped || !next.interactive) selected = cursor = null;
    o = { interactive: false, flipped: false, arrows: [], marks: {}, ...next };
    draw();
  }
  async function attempt(from, to) {
    const chess = new Position(o.fen);
    const moves = chess.moves(from).filter(m => m.to === to);
    if (!moves.length) return false;
    let promotion = '';
    if (moves.some(m => m.promotion)) {
      promotion = await choosePromotion(chess.turn());
      if (!promotion) { selected = null; draw(); return true; }
    }
    selected = null;
    await o.onMove?.(from + to + promotion);
    return true;
  }
  const movable = square => { const position = new Position(o.fen); return position.get(square)?.color === position.turn(); };
  async function tap(square) {
    if (!o.interactive) return;
    if (selected && selected !== square && await attempt(selected, square)) return;
    selected = movable(square) && selected !== square ? square : null;
    draw();
    elementAt(square)?.focus({ preventScroll: true });
  }
  root.onpointerdown = e => {
    const b = e.target.closest('[data-square]');
    if (!b || !o.interactive || e.button > 0) return;
    drag = { from: b.dataset.square, x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null, movable: movable(b.dataset.square) };
    if (drag.movable) root.setPointerCapture(e.pointerId);
  };
  root.onpointermove = e => {
    if (!drag?.movable || drag.id !== e.pointerId) return;
    if (!drag.ghost && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    if (!drag.ghost) {
      const p = new Position(o.fen).get(drag.from);
      drag.ghost = document.createElement('img');
      drag.ghost.src = pieceSrc(p.color, p.type); drag.ghost.className = 'drag-ghost'; drag.ghost.alt = '';
      drag.ghost.style.width = drag.ghost.style.height = elementAt(drag.from).getBoundingClientRect().width + 'px';
      document.body.append(drag.ghost);
      selected = drag.from; draw();
    }
    drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px';
  };
  root.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag; drag = null;
    if (d.ghost) {
      d.ghost.remove();
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-square]');
      if (target && target.dataset.square !== d.from) attempt(d.from, target.dataset.square).then(ok => { if (!ok) { selected = null; draw(); } });
      else draw();
      return;
    }
    tap(d.from);
  };
  root.onpointercancel = () => { drag?.ghost?.remove(); drag = null; draw(); };
  root.onclick = e => { const b = e.target.closest('[data-square]'); if (b && e.detail === 0) tap(b.dataset.square); };
  root.onkeydown = e => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    const b = e.target.closest('[data-square]');
    if (!delta || !b) return;
    e.preventDefault(); e.stopPropagation();
    const sign = o.flipped ? -1 : 1;
    const f = FILES.indexOf(b.dataset.square[0]) + delta[0] * sign, r = Number(b.dataset.square[1]) + delta[1] * sign;
    if (f < 0 || f > 7 || r < 1 || r > 8) return;
    cursor = FILES[f] + r; draw();
    elementAt(cursor).focus();
  };
  update(options);
  return { root, update };
}

function choosePromotion(color) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'promotion';
    dialog.setAttribute('aria-label', 'Promote to');
    dialog.innerHTML = `<p>Promote to</p><div>${['q', 'r', 'b', 'n'].map(t => `<button type="button" data-piece="${t}" aria-label="${NAMES[t]}"><img src="${pieceSrc(color, t)}" alt=""></button>`).join('')}</div>`;
    document.body.append(dialog);
    const finish = value => { dialog.close(); dialog.remove(); resolve(value); };
    dialog.addEventListener('click', e => { const b = e.target.closest('[data-piece]'); if (b) finish(b.dataset.piece); else if (e.target === dialog) finish(''); });
    dialog.addEventListener('cancel', e => { e.preventDefault(); finish(''); });
    dialog.showModal();
  });
}

/** The pieces of a FEN, eighth rank first: {color, type} or null per square. */
export const boardOf = fen => fen.slice(0, fen.indexOf(' ')).split('/').map(row => [...row].flatMap(c => c > '9' ? { color: c < 'a' ? 'w' : 'b', type: c.toLowerCase() } : Array(Number(c)).fill(null)));
const DARK = Array.from({ length: 32 }, (_, i) => `M${2 * (i & 3) + (i >> 2 & 1 ^ 1)} ${i >> 2}h1v1h-1z`).join('');
/** Static SVG thumbnail of a position (for lists). */
export function miniBoard(fen, { flipped = false, arrows = [] } = {}) {
  let pieces = '';
  boardOf(fen).forEach((row, r) => row.forEach((p, f) => { if (p) pieces += `<image href="${pieceSrc(p.color, p.type)}" x="${flipped ? 7 - f : f}" y="${flipped ? 7 - r : r}" width="1" height="1"/>`; }));
  return `<svg class="mini-board" viewBox="0 0 8 8" role="img" aria-label="Position thumbnail"><path class="l" d="M0 0h8v8H0z"/><path class="d" d="${DARK}"/>${pieces}${arrowSvg(arrows, flipped)}</svg>`;
}
