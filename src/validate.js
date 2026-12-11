// Validation and sanitising of everything loaded from storage or a backup file.
// Restored text is never trusted: it is checked here and escaped again when rendered.
//
// Two depths. A backup file is checked in full: every position is parsed and every move replayed
// (`deep`, the default). The app's own storage was written from data that already passed that check,
// so start-up only verifies its shape; replaying a large archive there kept the page blank for a
// long time on every launch.
import { Chess } from 'chess.js';
import { DEFAULT_SETTINGS, positionKey } from './core.js';
import { MAIA_RATING } from './maia.js';
import { cloudBase, DEFAULT_CLOUD_URL } from './cloud-client.js';

export const BOARD_THEMES = Object.freeze(['slate', 'wood', 'green']);
export const DEFAULTS = Object.freeze({ ...DEFAULT_SETTINGS, depth: 12, newPerDay: 20, theme: 'auto', boardTheme: BOARD_THEMES[0] });
export const EXPORT_DEFAULTS = Object.freeze({ content: 'consolidated', side: 'both', layout: 'tree', minReplies: 1, annotate: false });
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const sanOf = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; } };

/** Deep validation in slices, so a large backup can be checked without freezing the page. */
export async function validateGraphGently(g, onProgress) {
  for (const done of graphChecks(g, true)) { onProgress?.(done); await new Promise(resolve => setTimeout(resolve, 0)); }
}
export function validateGraph(g, { deep = true } = {}) { for (const done of graphChecks(g, deep)) void done; }
/** Yields the fraction checked every few thousand positions. */
function* graphChecks(g, deep) {
  if (!g || g.version !== 1 || !g.nodes || !g.nodes[g.root] || !Number.isInteger(g.games) || g.games < 0) throw new Error('Invalid repertoire graph.');
  const entries = Object.entries(g.nodes); if (entries.length > 200000) throw new Error('Backup exceeds the 200,000-position limit.');
  if (g.lines !== undefined && (!Array.isArray(g.lines) || g.lines.length > 100000)) throw new Error('Invalid repertoire lines.');
  for (const line of g.lines || []) {
    if (!line || !g.nodes[line.root || g.root] || !Array.isArray(line.moves) || line.moves.length > 2048 || line.moves.some(uci => typeof uci !== 'string' || !UCI.test(uci))) throw new Error('Invalid repertoire line.');
    if (!Number.isInteger(line.mistakePly) || line.mistakePly < 0 || line.mistakePly >= line.moves.length) { delete line.mistakePly; delete line.mistakeBy; }
    if (line.mistakeBy !== undefined && !['you', 'opponent'].includes(line.mistakeBy)) delete line.mistakeBy;
    for (const k of ['opening', 'variation']) line[k] = typeof line[k] === 'string' ? line[k].slice(0,250) : '';
    line.eco = typeof line.eco === 'string' && /^[A-E][0-9]{2}$/.test(line.eco) ? line.eco : '';
    for (const k of ['white', 'black', 'result', 'gameId']) if (line[k] !== undefined && typeof line[k] !== 'string') delete line[k];
  }
  let checked = 0;
  for (const [key, n] of entries) {
    delete n.analysis; delete n.theory; delete n.maia;
    if (typeof n.fen !== 'string' || !Array.isArray(n.edges)) throw new Error('Invalid position key or edges.');
    if (deep) { new Chess(n.fen); if (key !== positionKey(n.fen)) throw new Error('Invalid position key or edges.'); }
    for (const e of n.edges) {
      if (!Number.isInteger(e.count) || e.count < 0 || typeof e.san !== 'string' || !UCI.test(e.uci)) throw new Error('Invalid move data.');
      if (!g.nodes[e.to]) throw new Error('Broken graph link.');
      if (!deep) continue;
      const c = new Chess(n.fen); c.move({ from: e.uci.slice(0, 2), to: e.uci.slice(2, 4), promotion: e.uci[4] });
      if (positionKey(c.fen()) !== e.to) throw new Error('Illegal graph transition.');
    }
    if (++checked % 2000 === 0) yield checked / entries.length;
  }
}
export function validateCards(cards, { deep = true } = {}) {
  if (!Array.isArray(cards) || cards.length > 100000) throw new Error('Invalid cards.');
  for (const c of cards) {
    if (typeof c?.fen !== 'string' || typeof c.id !== 'string') throw new Error('Invalid review card.');
    if (!UCI.test(c.uci) || !['due', 'interval', 'ease', 'repetitions', 'lapses'].every(k => Number.isFinite(c[k]))) throw new Error('Invalid review card.');
    // Shape-only checks keep what is stored; a missing move name is still filled in.
    if (!deep && typeof c.san === 'string' && c.san) continue;
    new Chess(c.fen);
    if (c.id !== positionKey(c.fen)) throw new Error('Invalid card position identity.');
    const chess = new Chess(c.fen), m = chess.move({ from: c.uci.slice(0, 2), to: c.uci.slice(2, 4), promotion: c.uci[4] });
    c.san = m.san;
    if (c.kind !== undefined && !['move', 'fix', 'punish'].includes(c.kind)) delete c.kind;
    if (c.played !== undefined) { if (!UCI.test(c.played)) { delete c.played; delete c.playedSan; } else c.playedSan = sanOf(c.fen, c.played); }
    for (const k of ['seen', 'loss']) if (c[k] !== undefined && !Number.isFinite(c[k])) delete c[k];
    if (typeof c.source !== 'string') c.source = 'stockfish';
  }
  return cards;
}
export function cleanMistakes(list, { deep = true } = {}) {
  if (!Array.isArray(list)) return [];
  const text = v => typeof v === 'string';
  return list.slice(0, 20000).filter(m => m && UCI.test(m.uci) && UCI.test(m.best) && ['you', 'opponent'].includes(m.by) && Number.isFinite(m.loss) && Number.isFinite(m.count)).map(m => {
    // Entries this app stored are complete already; anything else is rebuilt from the position.
    if (!deep && [m.id, m.key, m.fen, m.san, m.bestSan].every(text) && Array.isArray(m.games) && (m.reply === undefined || text(m.replySan))) return m;
    new Chess(m.fen);
    const after = new Chess(m.fen); after.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
    const reply = UCI.test(m.reply || '') ? m.reply : undefined;
    return { id: positionKey(m.fen) + ':' + m.uci, key: positionKey(m.fen), fen: m.fen, uci: m.uci, san: sanOf(m.fen, m.uci), best: m.best, bestSan: sanOf(m.fen, m.best), loss: m.loss, by: m.by, count: m.count,
      ...(reply ? { reply, replySan: sanOf(after.fen(), reply) } : {}),
      punished: Number(m.punished) || 0, missed: Number(m.missed) || 0, games: Array.isArray(m.games) ? m.games.filter(g => typeof g === 'string' && /^https:\/\/(lichess\.org|www\.chess\.com)\//.test(g)).slice(0, 20) : [] };
  });
}
export function cleanCache(cache) {
  const out = {};
  if (!cache || typeof cache !== 'object') return out;
  for (const [key, v] of Object.entries(cache).slice(0, 400000)) {
    if (typeof key !== 'string' || key.length > 100 || !v || v.source !== 'stockfish' || !Number.isInteger(v.depth)) continue;
    if (!Number.isFinite(v.scoreCp) && !Number.isFinite(v.mate)) continue;
    if (v.bestMove !== null && v.bestMove !== undefined && !UCI.test(v.bestMove)) continue;
    out[key] = { bestMove: v.bestMove ?? null, scoreCp: Number.isFinite(v.scoreCp) ? v.scoreCp : undefined, ...(Number.isFinite(v.mate) ? { mate: v.mate } : {}), depth: v.depth, source: 'stockfish' };
  }
  return out;
}
export function cleanTheory(cache) {
  const out = {};
  if (!cache || typeof cache !== 'object') return out;
  const n = v => Number.isFinite(v) && v >= 0 ? v : 0;
  for (const [key, v] of Object.entries(cache).slice(0, 20000)) {
    if (!v || !Array.isArray(v.moves)) continue;
    out[key] = { source: String(v.source || ''), white: n(v.white), draws: n(v.draws), black: n(v.black),
      moves: v.moves.slice(0, 60).filter(m => m && UCI.test(m.uci)).map(m => ({ uci: m.uci, san: String(m.san || m.uci), white: n(m.white), draws: n(m.draws), black: n(m.black) })) };
  }
  return out;
}
export function boundedSettings(s) {
  const out = { ...DEFAULTS, cloudUrl: s.cloudUrl?.trim() ? cloudBase(s.cloudUrl.trim()) : DEFAULT_CLOUD_URL, maiaRating: Number(s.maiaRating || MAIA_RATING) };
  if (!Number.isInteger(out.maiaRating) || out.maiaRating < 1000 || out.maiaRating > 2000 || out.maiaRating % 100) throw new Error('Invalid Maia Elo');
  const bounds = { mistakeCp: [1, 500], depth: [4, 20], maxPly: [2, 160], skipPlies: [0, 80], theoryPlies: [0, 40], minTheoryGames: [1, 1000000], maxTheoryDrop: [0, 0.5], newPerDay: [0, 500] };
  for (const [k, [min, max]] of Object.entries(bounds)) {
    const v = Number(s[k] ?? DEFAULTS[k]);
    if (!Number.isFinite(v) || v < min || v > max || (k !== 'maxTheoryDrop' && !Number.isInteger(v))) throw new Error(`Invalid setting: ${k}. Expected ${min}–${max}.`);
    out[k] = v;
  }
  if (!['both', 'white', 'black'].includes(s.trainSide)) throw new Error('Invalid training side.');
  out.trainSide = s.trainSide; out.username = String(s.username || '').trim().slice(0, 40);
  out.theme = ['auto', 'light', 'dark'].includes(s.theme) ? s.theme : 'auto';
  out.boardTheme = BOARD_THEMES.includes(s.boardTheme) ? s.boardTheme : BOARD_THEMES[0];
  return out;
}
export function cleanProfile(p) {
  if (!p || !['lichess', 'chesscom'].includes(p.platform) || typeof p.username !== 'string' || !/^[\w-]{1,40}$/.test(p.username)) return null;
  return { platform: p.platform, username: p.username, lastSync: Number.isFinite(p.lastSync) ? p.lastSync : 0 };
}

export function cleanLog(log) {
  if (!Array.isArray(log)) return [];
  return log.slice(-5000).filter(e => Number.isFinite(e?.t)).map(e => ({ t: e.t, ...(typeof e.id === 'string' && e.id.length <= 100 ? { id: e.id } : {}), ...(['again', 'hard', 'good', 'easy'].includes(e.grade) ? { grade: e.grade } : {}), correct: Boolean(e.correct), fresh: Boolean(e.fresh) }));
}
export function cleanExportOptions(o) {
  const pick = (k, allowed) => allowed.includes(o?.[k]) ? o[k] : EXPORT_DEFAULTS[k], replies = Math.round(Number(o?.minReplies));
  return { content: pick('content', ['consolidated', 'full']), side: pick('side', ['both', 'w', 'b']), layout: pick('layout', ['tree', 'lines']), minReplies: replies >= 1 && replies <= 1000 ? replies : 1, annotate: Boolean(o?.annotate) };
}
