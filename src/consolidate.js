// The consolidated tree: a repertoire reduced to correct moves only.
//
// Analysed lines end at their first mistake followed by its refutation. That is what you train
// on, but it is not what you want to hand to a study, a coach or another trainer. Consolidation
// keeps, for one colour:
//   - one move for you in every position: a move you added by hand, else your repertoire card
//     (your sound move, or the engine's fix where you erred);
//   - every sound reply your opponents played (optionally only those met often enough);
// and drops the mistake + refutation endings. Branches always end on a move of yours.
import { positionKey, linesToPgn } from './core.js';
import { Position } from './position.js';
import { gamesIn, linesForSide } from './insights.js';

const other = turn => (turn === 'w' ? 'b' : 'w');
const twig = () => ({ children: new Map(), count: 0, games: 0 });

/**
 * @param graph analysed graph (lines carry `mistakePly`)
 * @param cards repertoire cards (position → your move)
 * @param options side 'w' | 'b', username (to pick your games), minReplies (opponent replies seen
 *   in fewer games are skipped)
 * @returns {{graph, stats}} a self-contained graph whose lines are the consolidated branches
 */
export function consolidate(graph, cards = [], { side = 'w', username = '', minReplies = 1 } = {}) {
  const lines = linesForSide(graph.lines || [], side, username);
  const choice = new Map();
  for (const card of cards) if (card.fen.split(' ')[1] === side) choice.set(card.id, card.uci);
  const edgeOf = (key, uci) => graph.nodes[key]?.edges.find(e => e.uci === uci);
  const turnAt = key => key.split(' ')[1];
  // Your own additions outrank cards, unless analysis has since marked them as mistakes.
  for (const line of lines) {
    if (!line.manual || !line.moves.length || line.mistakePly !== undefined) continue;
    let key = line.root || graph.root, reached = true;
    for (const uci of line.moves.slice(0, -1)) { const edge = edgeOf(key, uci); if (!edge) { reached = false; break; } key = edge.to; }
    if (reached && turnAt(key) === side) choice.set(key, line.moves.at(-1));
  }
  const stats = { sourceLines: lines.length, lines: 0, moves: 0, positions: 0, fixes: 0, cut: 0, rare: 0 };
  const roots = new Map(), fixed = new Set(), decisions = new Set();
  for (const line of lines) {
    const root = line.root || graph.root;
    if (!graph.nodes[root]) continue;
    const path = [], seen = new Set(), cut = line.mistakePly ?? Infinity, games = gamesIn(line);
    let key = root, open = true;
    for (let i = 0; i < line.moves.length && open && !seen.has(key); i++) {
      seen.add(key);
      const uci = line.moves[i], mine = turnAt(key) === side, want = mine ? choice.get(key) : undefined;
      if (i >= cut) {
        if (!mine) stats.cut += games;
        else if (want && want !== uci) { path.push(want); fixed.add(key); }
        open = false;
      } else if (want && want !== uci) { path.push(want); open = false; }
      else {
        const edge = edgeOf(key, uci);
        if (!edge) break;
        path.push(uci); key = edge.to;
      }
    }
    if (open && turnAt(key) === side && choice.has(key) && !seen.has(key)) path.push(choice.get(key));
    if (!roots.has(root)) roots.set(root, twig());
    let at = roots.get(root);
    for (const uci of path) { if (!at.children.has(uci)) at.children.set(uci, twig()); at = at.children.get(uci); at.count++; at.games += games; }
  }
  stats.fixes = fixed.size;
  const out = { version: 1, root: graph.root, nodes: {}, games: graph.games, warnings: [], lines: [] };
  const place = fen => (out.nodes[positionKey(fen)] ||= { key: positionKey(fen), fen, visits: 0, edges: [] });
  place(graph.nodes[graph.root].fen);
  // Prune rare replies and dangling opponent moves bottom-up, then emit branches, most played first.
  for (const [root, top] of roots) {
    const fen = graph.nodes[root].fen;
    const keep = (at, turn) => {
      for (const [uci, child] of at.children) {
        const theirs = turn !== side;
        if (theirs && child.count < minReplies) { stats.rare++; at.children.delete(uci); continue; }
        keep(child, other(turn));
        if (theirs && !child.children.size) at.children.delete(uci);
      }
    };
    keep(top, turnAt(root));
    const emit = (at, key, moves) => {
      const node = place(graph.nodes[key]?.fen || out.nodes[key].fen);
      if (!at.children.size) { if (moves.length) out.lines.push({ root, fen, moves, count: at.games }); return; }
      if (turnAt(key) === side) decisions.add(key);
      for (const [uci, child] of [...at.children].sort((a, b) => b[1].games - a[1].games)) {
        let edge = node.edges.find(e => e.uci === uci);
        if (!edge) {
          const known = edgeOf(key, uci);
          if (known) { edge = { uci, san: known.san, to: known.to, count: child.games }; place(graph.nodes[known.to].fen); }
          else {
            const position = new Position(node.fen), { san } = position.move(uci);
            edge = { uci, san, to: place(position.fen()).key, count: child.games };
          }
          node.edges.push(edge); stats.moves++;
        }
        emit(child, edge.to, [...moves, uci]);
      }
    };
    emit(top, root, []);
  }
  stats.lines = out.lines.length; stats.positions = decisions.size;
  return { graph: out, stats };
}

const SIDE = { w: 'White', b: 'Black' };
/**
 * PGN of the repertoire for the chosen colours.
 * content 'consolidated' (correct moves only) or 'full' (analysed lines with first mistakes and refutations).
 * `prefix` (UCI moves from the start) keeps only the lines that run through that position.
 * @returns {{pgn, stats}} stats per colour (consolidated only)
 */
export function repertoirePgn(graph, cards, { content = 'consolidated', sides = ['w', 'b'], layout = 'tree', username = '', minReplies = 1, annotate = false, prefix = [], date = new Date() } = {}) {
  const stamp = date.toISOString().slice(0, 10).replaceAll('-', '.'), stats = {}, played = new Map(cards.filter(c => c.kind === 'fix' && c.playedSan).map(c => [c.id + ':' + c.uci, c.playedSan]));
  const pgn = (content === 'full' && !username ? sides.slice(0, 1) : sides).map(side => {
    const headers = () => ({ Event: `${username ? `${username} · ${SIDE[side]} repertoire` : content === 'full' ? 'Repertoire' : `${SIDE[side]} repertoire`}${content === 'full' ? ' (with mistakes)' : ''}`, Site: 'Repertoire Forge', Date: stamp, White: side === 'w' ? username || 'Repertoire' : 'Opponents', Black: side === 'b' ? username || 'Repertoire' : 'Opponents' });
    const through = lines => prefix.length ? lines.filter(line => prefix.every((uci, i) => line.moves[i] === uci)) : lines;
    if (content === 'full') return linesToPgn(through(linesForSide(graph.lines || [], side, username)), { graph, layout, headers });
    const tree = consolidate(graph, cards, { side, username, minReplies });
    const lines = through(tree.graph.lines);
    stats[side] = { ...tree.stats, exported: lines.length };
    return linesToPgn(lines, { graph: tree.graph, layout, headers, comment: annotate ? (key, uci) => played.has(key + ':' + uci) && `Fix: replaces ${played.get(key + ':' + uci)}` : undefined });
  }).filter(Boolean).join('\n\n');
  return { pgn, stats };
}
