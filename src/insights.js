// Pure helpers behind the interface: identity detection, training queue, contexts, coverage.
import { Chess } from 'chess.js';
import { positionKey, reviewCard } from './core.js';

/** Most frequent player name across imported games, if it appears in most of them. */
export function detectIdentity(lines = []) {
  const games = new Map();
  for (const line of lines) if (line.game !== undefined && !games.has(line.game)) games.set(line.game, line);
  const counts = new Map();
  for (const line of games.values()) for (const name of [line.white, line.black]) {
    const key = String(name || '').trim();
    if (key && !/^\?+$/.test(key)) counts.set(key.toLowerCase(), { name: key, count: (counts.get(key.toLowerCase())?.count || 0) + 1 });
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return best && games.size >= 2 && best.count / games.size >= 0.6 ? { name: best.name, share: best.count / games.size, games: games.size } : null;
}

/** Lines the user played with a colour (all lines when the user is unknown). */
export function linesForSide(lines = [], side, username = '') {
  const user = username.trim().toLowerCase();
  if (!user || !side) return lines;
  return lines.filter(line => (side === 'w' ? line.white : line.black)?.toLowerCase() === user || line.manual);
}

const DAY = 86400000;
export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const priority = c => (c.kind === 'fix' ? 3 : c.kind === 'punish' ? 2 : 1) * 1000 + Math.min(999, c.seen || 0);

/** Due reviews first (most overdue first), then new cards by priority within today's allowance. */
export function trainingQueue(cards, { now = Date.now(), newPerDay = 20, introducedToday = 0 } = {}) {
  const fresh = c => !c.repetitions && !c.lapses && !c.reviewed;
  const due = cards.filter(c => !fresh(c) && c.due <= now).sort((a, b) => a.due - b.due || priority(b) - priority(a));
  const allowance = Math.max(0, newPerDay - introducedToday);
  const news = cards.filter(fresh).sort((a, b) => priority(b) - priority(a) || (a.id < b.id ? -1 : 1)).slice(0, allowance);
  return [...due, ...news];
}

export function formatInterval(days) {
  if (days < 1 / 24) return `${Math.max(1, Math.round(days * 1440))} min`;
  if (days < 1) return `${Math.round(days * 24)} h`;
  if (days < 30) return `${Math.round(days)} d`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}
export function intervalPreview(card, now = Date.now()) {
  return Object.fromEntries(['again', 'hard', 'good', 'easy'].map(g => [g, formatInterval(reviewCard(card, g, now).interval)]));
}

/** Moves (SAN) leading to `key` in the first line that reaches it, and its starting FEN. */
export function contextOf(lines, rootFen, key, limit = 400) {
  let checked = 0;
  for (const line of lines) {
    if (++checked > limit) break;
    const chess = new Chess(line.fen || rootFen), sans = [];
    if (positionKey(chess.fen()) === key) return { fen: chess.fen(), sans, start: line.fen || rootFen, ucis: [] };
    const ucis = [];
    for (const uci of line.moves) {
      let m;
      try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
      sans.push(m.san); ucis.push(uci);
      if (positionKey(chess.fen()) === key) return { fen: chess.fen(), sans, start: line.fen || rootFen, ucis };
    }
  }
  return null;
}

/** "1.e4 e5 2.Nf3" style text, numbering from a FEN. */
export function moveText(sans, startFen) {
  const parts = (startFen || 'x w - - 0 1').split(' ');
  let number = Number(parts[5]) || 1, white = parts[1] !== 'b';
  return sans.map((san, i) => {
    const text = white ? `${number}.${san}` : i === 0 ? `${number}…${san}` : san;
    if (!white) number++;
    white = !white;
    return text;
  }).join(' ');
}

/** Consecutive days (ending today or yesterday) with at least one review. */
export function streak(log = [], now = Date.now()) {
  const days = new Set(log.map(entry => dayKey(entry.t)));
  let count = 0, t = now;
  if (!days.has(dayKey(t))) t -= DAY;
  while (days.has(dayKey(t))) { count++; t -= DAY; }
  return count;
}

/** Repertoire size per colour from cards. */
export function coverage(cards) {
  const out = { w: { positions: 0, fixes: 0, punish: 0 }, b: { positions: 0, fixes: 0, punish: 0 } };
  for (const c of cards) {
    const side = c.fen.split(' ')[1] === 'b' ? 'b' : 'w';
    out[side].positions++;
    if (c.kind === 'fix') out[side].fixes++;
    if (c.kind === 'punish') out[side].punish++;
  }
  return out;
}
