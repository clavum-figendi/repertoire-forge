import { Chess } from 'chess.js';
import { positionKey } from './core.js';
import { moveText } from './insights.js';
export const cleanDismissals = value => [...new Set((Array.isArray(value) ? value : []).filter(x => typeof x === 'string' && x.length > 0 && x.length <= 256))];
export function mistakePosition(m) {
  if (m.by !== 'opponent') return m.key;
  try { const c = new Chess(m.fen); c.move({from:m.uci.slice(0,2),to:m.uci.slice(2,4),promotion:m.uci[4]}); return positionKey(c.fen()); } catch { return null; }
}
export function recallCards(cards, mistakes, dismissed, positions = {}) {
  const ids = new Set(dismissed), excluded = new Set([...dismissed.map(id => positions?.[id]).filter(x => typeof x === 'string'), ...mistakes.filter(m => ids.has(m.id)).map(mistakePosition)]);
  return cards.filter(c => !excluded.has(c.id));
}
/** Complete replay once per graph; first occurrence represents transpositions. */
export function buildContextIndex(lines, rootFen) {
  const index = new Map();
  for (const line of lines) {
    const start = line.fen || rootFen, chess = new Chess(start), sans = [], ucis = [], added = [];
    const remember = () => {
      const key = positionKey(chess.fen());
      if (!index.has(key)) { const ctx = {fen:chess.fen(),start,sans:[...sans],ucis:[...ucis]}; index.set(key,ctx); added.push(ctx); }
    };
    remember();
    for (const u of line.moves || []) {
      try { const m = chess.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]}); sans.push(m.san); ucis.push(u); remember(); } catch { break; }
    }
    const prefix = moveText(sans.slice(0,6),start) || 'starting position';
    const opening = [line.eco,line.opening].filter(Boolean).join(' · ') || `Move prefix: ${prefix}`;
    for (const ctx of added) { ctx.opening = opening; ctx.variation = line.variation || `Move prefix: ${moveText(sans.slice(0,12),start) || 'starting position'}`; }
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
