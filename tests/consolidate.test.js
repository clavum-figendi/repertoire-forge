import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { importPgn, positionKey, addMove, removeMove, linesToPgn, exportPgn } from '../src/core.js';
import { consolidate, repertoirePgn } from '../src/consolidate.js';

const keyAfter = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return positionKey(c.fen()); };
const fenAfter = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return c.fen(); };
const card = (moves, uci, extra = {}) => ({ id: keyAfter(...moves), fen: fenAfter(...moves), uci, kind: 'move', ...extra });
const game = (white, black, moves) => `[White "${white}"]\n[Black "${black}"]\n\n${moves} *`;
/** An analysed workspace: every line already ends in "first mistake + refutation" where it has one. */
function analysed() {
  const graph = importPgn([
    game('Me', 'A', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6'),   // A errs with 3...a6; 4.Bxc6 is the refutation
    game('Me', 'B', '1. e4 e5 2. Nf3 Nf6 3. Nc3 Nc6'),           // I err with 3.Nc3; 3...Nc6 is the refutation
    game('Me', 'C', '1. d4 d5'),                                 // a sound sideline I rarely play
    game('D', 'Me', '1. e4 c5 2. Nf3 d6'),                       // a Black game
    game('Me', 'E', '1. e4 e6'),                                 // ends on a reply I have no answer to
  ].join('\n\n'));
  Object.assign(graph.lines[0], { mistakePly: 5, mistakeBy: 'opponent' });
  Object.assign(graph.lines[1], { mistakePly: 4, mistakeBy: 'you' });
  const cards = [card([], 'e2e4'), card(['e4', 'e5'], 'g1f3'), card(['e4', 'e5', 'Nf3', 'Nc6'], 'f1b5'),
    card(['e4', 'e5', 'Nf3', 'Nf6'], 'f3e5', { kind: 'fix', played: 'b1c3', playedSan: 'Nc3' }),
    card(['e4'], 'c7c5'), card(['e4', 'c5', 'Nf3'], 'd7d6')];
  return { graph, cards };
}
const sequences = tree => tree.graph.lines.map(l => l.moves.join(' ')).sort();

test('consolidated tree keeps correct moves only: no mistake, no refutation, one move per position', () => {
  const { graph, cards } = analysed(), snapshot = JSON.stringify(graph);
  const white = consolidate(graph, cards, { side: 'w', username: 'me' });
  assert.deepEqual(sequences(white), ['e2e4 e7e5 g1f3 b8c6 f1b5', 'e2e4 e7e5 g1f3 g8f6 f3e5']);
  assert.deepEqual({ ...white.stats }, { sourceLines: 4, lines: 2, moves: 7, positions: 4, fixes: 1, cut: 1, rare: 0 });
  assert.equal(JSON.stringify(graph), snapshot, 'input graph is not mutated');
  const black = consolidate(graph, cards, { side: 'b', username: 'Me' });
  assert.deepEqual(sequences(black), ['e2e4 c7c5 g1f3 d7d6']);
  // The result is a real graph: the fix move has an edge and a position even though no game played it.
  const fix = white.graph.nodes[keyAfter('e4', 'e5', 'Nf3', 'Nf6')].edges[0];
  assert.equal(fix.san, 'Nxe5');
  assert.ok(white.graph.nodes[fix.to]);
});

test('rare replies are skipped and branches never end on an unanswered opponent move', () => {
  const { graph, cards } = analysed();
  const tree = consolidate(graph, cards, { side: 'w', username: 'Me', minReplies: 2 });
  assert.deepEqual(sequences(tree), ['e2e4 e7e5 g1f3']);
  assert.equal(tree.stats.rare, 3);
  assert.ok(sequences(consolidate(graph, cards, { side: 'w', username: 'Me' })).every(s => !s.includes('e7e6')));
});

test('a move added by hand outranks the card until analysis calls it a mistake', () => {
  const { graph, cards } = analysed();
  const edited = addMove(graph, keyAfter('e4', 'e5'), 'f1c4');
  assert.deepEqual(sequences(consolidate(edited, cards, { side: 'w', username: 'Me' })), ['e2e4 e7e5 f1c4']);
  edited.lines.find(l => l.manual).mistakePly = 2;
  assert.equal(sequences(consolidate(edited, cards, { side: 'w', username: 'Me' })).length, 2);
});

test('an added line is kept in the tree but not counted as a game', () => {
  const { graph, cards } = analysed(), edited = addMove(graph, keyAfter('e4', 'e5', 'Nf3'), 'd7d6'), count = tree => tree.graph.nodes[tree.graph.root].edges.map(e => [e.san, e.count]);
  const options = { side: 'w', username: 'Me' }, tree = consolidate(edited, [...cards, card(['e4', 'e5', 'Nf3', 'd6'], 'd2d4')], options);
  assert.deepEqual(count(tree), count(consolidate(graph, cards, options)));
  assert.deepEqual(tree.graph.lines.map(l => [l.moves[3], l.count]), [['b8c6', 1], ['g8f6', 1], ['d7d6', 0]]);
});

test('consolidated PGN is legal, wrapped, annotated on request and available one line per game', () => {
  const { graph, cards } = analysed(), date = new Date('2026-12-09T00:00:00Z');
  const { pgn, stats } = repertoirePgn(graph, cards, { username: 'Me', annotate: true, date });
  assert.match(pgn, /\[Event "Me · White repertoire"\]\n\[Site "Repertoire Forge"\]\n\[Date "2026\.12\.09"\]\n\[White "Me"\]\n\[Black "Opponents"\]\n\[Result "\*"\]/);
  assert.match(pgn, /1\. e4 e5 2\. Nf3 Nc6 \(2\.\.\. Nf6 3\. Nxe5 \{Fix: replaces Nc3\}\) 3\. Bb5 \*/);
  assert.match(pgn, /\[Black "Me"\][\s\S]*1\. e4 c5 2\. Nf3 d6 \*/);
  for (const bad of ['a6', 'Bxc6', 'Nc3 Nc6', 'd4', 'e6']) assert.ok(!pgn.replace(/\{[^}]*\}/g, '').includes(bad), bad);
  assert.equal(stats.w.lines, 2); assert.equal(stats.b.lines, 1);
  const roundtrip = importPgn(pgn);
  assert.deepEqual(roundtrip.warnings, []); assert.equal(roundtrip.games, 2);
  const perLine = repertoirePgn(graph, cards, { username: 'Me', layout: 'lines', sides: ['w'], date }).pgn;
  assert.equal(perLine.match(/\[Event /g).length, 2);
  assert.match(perLine, /\[Round "2"\]/);
  assert.equal(importPgn(perLine).games, 2);
  const branch = repertoirePgn(graph, cards, { username: 'Me', prefix: ['e2e4', 'e7e5', 'g1f3', 'g8f6'], date });
  assert.match(branch.pgn, /1\. e4 e5 2\. Nf3 Nf6 3\. Nxe5 \*/); assert.ok(!branch.pgn.includes('Bb5')); assert.ok(!branch.pgn.includes('c5'));
  assert.equal(branch.stats.w.exported, 1); assert.equal(branch.stats.b.exported, 0);
  const full = repertoirePgn(graph, cards, { username: 'Me', content: 'full', sides: ['w'], date }).pgn;
  assert.match(full, /a6\s4\. Bxc6/); assert.match(full, /with mistakes/);
});

test('PGN move text wraps at 80 columns, escapes tags and survives very long lines', () => {
  const chess = new Chess(), moves = [];
  for (let i = 0; i < 60; i++) for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8']) { const m = chess.move(san); moves.push(m.from + m.to); }
  const long = linesToPgn([{ moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7', 'f1e1', 'b7b5', 'a4b3', 'd7d6', 'c2c3', 'e8g8', 'h2h3', 'c6a5', 'b3c2', 'c7c5', 'd2d4', 'd8c7'] }], { headers: () => ({ White: 'a "quoted" \\ name' }) });
  assert.ok(long.split('\n').every(row => row.length <= 80 || row.startsWith('[')));
  assert.match(long, /\[White "a \\"quoted\\" \\\\ name"\]/);
  assert.equal(importPgn(long).lines[0].moves.length, 22);
  assert.equal(importPgn(long).lines[0].white, 'a "quoted" \\ name');
  assert.doesNotThrow(() => linesToPgn([{ moves }]));
});

test('hand-added moves are plain paths, are not duplicated, and can be removed again', () => {
  const { graph } = analysed(), at = keyAfter('e4', 'e5');
  const once = addMove(graph, at, 'f1c4'), twice = addMove(once, at, 'f1c4');
  const added = once.lines.filter(l => l.manual);
  assert.equal(added.length, 1, 'two games reach the position by the same moves: one added line');
  assert.deepEqual(Object.keys(added[0]).filter(k => ['mistakePly', 'mistakeBy', 'game', 'gameId', 'result'].includes(k)), []);
  assert.equal(twice.lines.length, once.lines.length);
  const deeper = addMove(once, keyAfter('e4', 'e5', 'Bc4'), 'g8f6');
  const undone = removeMove(deeper, at, 'f1c4');
  assert.equal(undone.lines.length, graph.lines.length);
  assert.ok(!undone.nodes[at].edges.some(e => e.uci === 'f1c4'));
  assert.equal(JSON.stringify(deeper.lines.length), JSON.stringify(graph.lines.length + 2));
  assert.throws(() => removeMove(graph, at, 'g1f3'), /Only moves you added/);
  assert.throws(() => removeMove(graph, at, 'a2a3'), /Unknown move/);
  assert.match(exportPgn(once), /Bc4/);
});
