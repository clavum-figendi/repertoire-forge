// Pure helpers behind the interface: identity detection, training queue, contexts, coverage.
import { reviewCard } from './core.js';
import { Position } from './position.js';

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

/** How many games a line stands for. One added by hand is none; a branch of the consolidated tree has them counted. */
export const gamesIn = line => line.count ?? (line.manual ? 0 : 1);
/** Lines the user played with a colour (all lines when the user is unknown). */
export function linesForSide(lines = [], side, username = '') {
  const user = username.trim().toLowerCase();
  if (!user || !side) return lines;
  return lines.filter(line => (side === 'w' ? line.white : line.black)?.toLowerCase() === user || line.manual);
}

const pad = n => String(n).padStart(2, '0');
/** Calendar day in the user's own time zone: "today" turns over at their midnight, not at UTC's. */
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The same clock time `days` calendar days earlier (a day is not always 24 hours). */
const daysBefore = (t, days) => { const d = new Date(t); d.setDate(d.getDate() - days); return d.getTime(); };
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
    const start = line.fen || rootFen, position = new Position(start), sans = [], ucis = [];
    if (position.key() === key) return { fen: position.fen(), sans, start, ucis };
    for (const uci of line.moves) {
      try { sans.push(position.move(uci).san); } catch { break; }
      ucis.push(uci);
      if (position.key() === key) return { fen: position.fen(), sans, start, ucis };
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
  let count = 0, back = days.has(dayKey(now)) ? 0 : 1;
  while (days.has(dayKey(daysBefore(now, back)))) { count++; back++; }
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

/** Review activity for the last `span` days (oldest first), recall rate, and how far the cards have matured. */
export function reviewSummary(log = [], cards = [], now = Date.now(), span = 14) {
  const days = Array.from({ length: span }, (_, i) => ({ key: dayKey(daysBefore(now, span - 1 - i)), count: 0, correct: 0 }));
  const byKey = new Map(days.map(d => [d.key, d])), first = daysBefore(now, span);
  for (let i = log.length - 1; i >= 0 && log[i].t > first; i--) {
    const day = byKey.get(dayKey(log[i].t));
    if (day) { day.count++; if (log[i].correct) day.correct++; }
  }
  const reviews = days.reduce((n, d) => n + d.count, 0), stages = { fresh: 0, learning: 0, mature: 0 };
  for (const c of cards) stages[!c.repetitions && !c.lapses && !c.reviewed ? 'fresh' : c.interval >= 21 ? 'mature' : 'learning']++;
  return { days, reviews, recall: reviews ? days.reduce((n, d) => n + d.correct, 0) / reviews : null, ...stages };
}

/**
 * Results per opening and colour for the user's games: most played first. `analysed` lines (cut at
 * the first mistake) tell in how many of those games the user slipped first. Games whose PGN names
 * no opening are grouped by `unnamed(line)`.
 */
export function openingStats(lines = [], analysed = [], username = '', unnamed = () => 'Unclassified') {
  const user = username.trim().toLowerCase(), out = new Map();
  if (!user) return [];
  const slipped = new Map();
  for (const line of analysed) {
    if (line.game !== undefined && !line.manual && !slipped.has(line.game)) slipped.set(line.game, line.mistakeBy === 'you');
  }
  const seen = new Set();
  for (const line of lines) {
    if (line.game === undefined || seen.has(line.game)) continue;
    seen.add(line.game);
    const side = line.white?.toLowerCase() === user ? 'w' : line.black?.toLowerCase() === user ? 'b' : null;
    if (!side) continue;
    const name = line.opening?.split(':')[0].trim() || line.eco || unnamed(line), id = side + name;
    const entry = out.get(id) || { name, side, games: 0, wins: 0, draws: 0, losses: 0, slips: 0 };
    entry.games++;
    if (line.result === '1/2-1/2') entry.draws++;
    else if (line.result === '1-0' || line.result === '0-1') entry[(line.result === '1-0') === (side === 'w') ? 'wins' : 'losses']++;
    if (slipped.get(line.game)) entry.slips++;
    out.set(id, entry);
  }
  return [...out.values()].sort((a, b) => b.games - a.games || (a.name < b.name ? -1 : 1));
}

/**
 * Reviewed cards coming due on each of the next `span` calendar days. The first entry also holds
 * everything overdue. Cards never reviewed have no date yet and are left out.
 */
export function dueForecast(cards = [], now = Date.now(), span = 14) {
  const days = Array.from({ length: span }, (_, i) => ({ key: dayKey(daysBefore(now, -i)), count: 0 })), byKey = new Map(days.map(d => [d.key, d]));
  for (const c of cards) if (c.repetitions || c.lapses || c.reviewed) { const day = byKey.get(dayKey(Math.max(c.due, now))); if (day) day.count++; }
  return days;
}

/** How often games turned at each move number, yours and your opponents' first mistakes apart. Moves past `cap` share the last entry. */
export function slipsByMove(mistakes = [], cap = 20) {
  const moves = [];
  for (const m of mistakes) {
    const move = Math.min(cap, Number(m.fen?.split(' ')[5]) || 1), entry = moves[move - 1] ||= { move, you: 0, opponent: 0 };
    entry[m.by === 'you' ? 'you' : 'opponent'] += m.count || 1;
  }
  return Array.from({ length: moves.length }, (_, i) => moves[i] || { move: i + 1, you: 0, opponent: 0 });
}

/** The cards forgotten most often (most lapses first, then lowest ease). */
export function hardestCards(cards = [], limit = 5) {
  return cards.filter(c => c.lapses > 0).sort((a, b) => b.lapses - a.lapses || a.ease - b.ease).slice(0, limit);
}
