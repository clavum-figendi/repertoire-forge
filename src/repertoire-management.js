import { positionKey } from './core.js';
import { Position } from './position.js';
import { moveText } from './insights.js';
export const cleanDismissals = value => [...new Set((Array.isArray(value) ? value : []).filter(x => typeof x === 'string' && x.length > 0 && x.length <= 256))];
export function mistakePosition(m) {
  if (m.by !== 'opponent') return m.key;
  try { return positionAfter(m).key(); } catch { return null; }
}
/** The position a mistake leads to. */
export function positionAfter(m) { const position = new Position(m.fen); position.move(m.uci); return position; }
export function recallCards(cards, mistakes, dismissed, positions = {}) {
  const ids = new Set(dismissed), excluded = new Set([...dismissed.map(id => positions?.[id]).filter(x => typeof x === 'string'), ...mistakes.filter(m => ids.has(m.id)).map(mistakePosition)]);
  return cards.filter(c => !excluded.has(c.id));
}
/** How a position was first reached. The moves are those of its line, shared with every other position on it. */
class Context {
  #line; #depth;
  constructor(line, depth, fen) { this.#line = line; this.#depth = depth; this.fen = fen; }
  get start() { return this.#line.start; }
  get sans() { return this.#line.sans.slice(0, this.#depth); }
  get ucis() { return this.#line.ucis.slice(0, this.#depth); }
  get opening() { return this.#line.opening; }
  get variation() { return this.#line.variation; }
}
/**
 * For every position on the given lines: how it was first reached and under which opening. The first
 * occurrence represents transpositions. With the graph the moves are read off its edges; without it
 * each line is replayed.
 */
export function buildContextIndex(lines, rootFen, graph) {
  const index = new Map();
  for (const line of lines) {
    const start = line.fen || rootFen, sans = [], ucis = [], reached = {start, sans, ucis};
    const position = graph ? null : new Position(start);
    let key = graph ? line.root || graph.root : positionKey(start), fen = start;
    const remember = () => { if (!index.has(key)) index.set(key, new Context(reached, ucis.length, fen)); };
    remember();
    for (const u of line.moves || []) {
      if (graph) { const edge = graph.nodes[key]?.edges.find(e => e.uci === u), next = edge && graph.nodes[edge.to]; if (!next) break; sans.push(edge.san); key = edge.to; fen = next.fen; }
      else { try { sans.push(position.move(u).san); } catch { break; } key = position.key(); fen = position.fen(key); }
      ucis.push(u); remember();
    }
    const prefix = moveText(sans.slice(0,6),start) || 'starting position';
    reached.opening = [line.eco,line.opening].filter(Boolean).join(' · ') || `Move prefix: ${prefix}`;
    reached.variation = line.variation || `Move prefix: ${moveText(sans.slice(0,12),start) || 'starting position'}`;
  }
  return index;
}
export function archiveOptions(value = {}) {
  const a = value && typeof value === 'object' ? value : {};
  const speeds = ['bullet','blitz','rapid','classical'];
  const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) ? v : '';
  return {history:['100','300','1000','all'].includes(a.history) ? a.history : 'all',minMoves:Math.max(0,Math.min(1024,Number(a.minMoves) || 0)), timeControls:Array.isArray(a.timeControls) ? speeds.filter(s => a.timeControls.includes(s)) : speeds, from:date(a.from),to:date(a.to)};
}
export function selectMistakes(mistakes, index, { sort = 'cost', search = '' } = {}) {
  const label = (m,k) => index.get(m.key)?.[k] || 'Context unavailable';
  const cost = m => (m.loss || 0) * (m.count || 0);
  const query = search.trim().toLowerCase();
  return mistakes.filter(m => !query || [label(m,'opening'),label(m,'variation'),m.san,m.bestSan,m.replySan,moveText(index.get(m.key)?.sans || [],index.get(m.key)?.start)].join(' ').toLowerCase().includes(query))
    .sort((a,b) => (sort === 'opening' || sort === 'variation' ? label(a,sort).localeCompare(label(b,sort)) : sort === 'frequency' ? b.count-a.count : cost(b)-cost(a)) || cost(b)-cost(a) || String(a.id).localeCompare(String(b.id)));
}
