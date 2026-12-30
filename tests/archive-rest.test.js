import test from 'node:test';
import assert from 'node:assert/strict';
import { importPgn, backsolve, addMove, positionKey, bringsGames } from '../src/core.js';
import { Archive } from '../src/archive-workspace.js';
import { validateGraph } from '../src/validate.js';
import { Position, START } from '../src/position.js';

const game = (id, moves, result = '1-0', tags = '') => `[Site "https://lichess.org/${id}"]\n[White "Me"]\n[Black "You"]\n[Result "${result}"]\n${tags}\n${moves} ${result}`;
const PGN = [
  game('aaaaaaa1', '1. e4 e5 (1... c5 2. Nf3 (2. c3 d5) d6) 2. Nf3 Nc6 3. Bb5'),
  game('aaaaaaa2', '1. Nf3 d5 2. d4 Nf6 3. Ng1 Ng8 4. Nf3', '1/2-1/2'),
  game('aaaaaaa3', '1. d4 d5 2. Nf3 Nf6', '0-1'),
  game('aaaaaaa4', '1. e4 e5 2. Nf3 Nc6', '*'),
  game('aaaaaaa5', '27... Kd7 28. Kd2', '1-0', '[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 27"]\n'),
  game('aaaaaaa6', '1. e4', '1-0', '[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w"]\n'),
].join('\n\n');
const keyAfter = (...moves) => { const p = new Position(); for (const m of moves) p.move(m); return p.key(); };

test('an archive builds the positions it was imported with from its lines alone', async () => {
  const graph = importPgn(PGN), archive = new Archive({ ...graph, nodes: undefined });
  assert.equal(JSON.stringify(archive.nodes), JSON.stringify(graph.nodes));
  archive.rest(); await archive.wake();
  assert.deepEqual(archive.nodes, graph.nodes);
  // Asked for in the middle of building them, they are finished on the spot.
  const many = new Archive({ ...graph, nodes: undefined, lines: Array.from({ length: 4000 - 4000 % 8 }, (_, i) => ({ ...graph.lines[i % graph.lines.length], game: i })) }), waking = many.wake();
  const { nodes } = many; await waking;
  assert.equal(many.nodes, nodes); assert.equal(nodes[graph.root].visits, 4000 / graph.lines.length * graph.lines.filter(line => line.root === graph.root).length);
  assert.deepEqual(Object.keys(new Archive(importPgn('')).nodes), [positionKey(START)]);
  assert.ok(graph.nodes[graph.lines.at(-1).root], 'a shortened FEN header names a position that exists');
  const aborted = importPgn('[White "Me"]\n\n1-0\n\n' + game('aaaaaaa5', '27... Kd7 28. Kd2', '1-0', '[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 27"]\n'));
  assert.ok(aborted.nodes[aborted.root], 'so does the start, if the first game has no moves and no other begins there'); assert.doesNotThrow(() => validateGraph(structuredClone(aborted)));
  assert.deepEqual(new Archive({ ...aborted, nodes: undefined }).nodes, aborted.nodes);
});

test('an archive is stored and backed up as its lines; a backup adds the positions they start from', () => {
  const archive = new Archive(importPgn(PGN)), stored = structuredClone(archive);
  assert.deepEqual(Object.keys(stored), ['version', 'root', 'games', 'warnings', 'lines']);
  assert.doesNotThrow(() => validateGraph(structuredClone(stored), { deep: false }));
  assert.doesNotThrow(() => validateGraph(structuredClone(stored)));
  assert.deepEqual(new Archive(stored).nodes, archive.nodes);
  const backup = JSON.parse(JSON.stringify(archive)), starts = [...new Set(archive.lines.map(line => line.root))];
  assert.ok(starts.length > 1); assert.deepEqual(Object.keys(backup.nodes).sort(), starts.sort(), 'which is what earlier versions check');
  assert.doesNotThrow(() => validateGraph(backup)); assert.deepEqual(new Archive({ ...backup, nodes: undefined }).nodes, archive.nodes);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(new Archive(importPgn('')))).nodes), [positionKey(START)]);
  const renamed = structuredClone(stored); renamed.lines[0].root = 'elsewhere'; validateGraph(renamed);
  assert.equal(renamed.lines[0].root, archive.lines[0].root, 'a line starts where its FEN says');
  stored.lines[0].moves[1] = 'e2e5';
  assert.throws(() => validateGraph(structuredClone(stored)), /Invalid move/, 'without positions the lines themselves are replayed');
  assert.ok(new Archive(stored).nodes[keyAfter('e4')], 'a damaged line counts up to where it breaks');
  assert.throws(() => validateGraph({ ...stored, lines: undefined }), /Invalid repertoire graph/);
});

test('games are appended in place, and positions are only built when a game is new', async () => {
  const graph = importPgn(PGN), archive = new Archive({ ...structuredClone(graph), nodes: undefined });
  assert.equal(bringsGames(archive, PGN), false);
  const same = await archive.append(PGN);
  assert.equal(same.stopped, false); assert.equal(archive.games, 6); assert.equal(structuredClone(archive).lines.length, graph.lines.length);
  const more = game('bbbbbbb1', '1. e4 e5 2. Bc4') + '\n\n' + game('aaaaaaa1', '1. e4 e5');
  assert.equal(bringsGames(archive, more), true);
  await archive.append(more);
  assert.equal(archive.games, 7);
  assert.deepEqual(archive.nodes, importPgn(PGN + '\n\n' + game('bbbbbbb1', '1. e4 e5 2. Bc4')).nodes);
  await assert.rejects(new Archive({ ...graph, nodes: undefined }).append(more, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('a move of your own is a line in the archive, with or without its positions', () => {
  const graph = importPgn(PGN), own = { root: graph.root, fen: START, moves: ['e2e4', 'e7e5', 'f1c4', 'f8c5'], white: 'Me', black: '' };
  const archive = new Archive({ ...graph, nodes: undefined }), added = archive.with(own);
  assert.equal(archive.lines.length, graph.lines.length, 'the archive before the move is left alone');
  const after = added.nodes[keyAfter('e4', 'e5')].edges.find(e => e.uci === 'f1c4');
  assert.deepEqual(after, { uci: 'f1c4', san: 'Bc4', to: keyAfter('e4', 'e5', 'Bc4'), count: 0, manual: true });
  assert.equal(added.nodes[keyAfter('e4')].edges.find(e => e.uci === 'e7e5').manual, undefined, 'moves the games know stay theirs');
  assert.equal(added.without(keyAfter('e4'), 'e7e5').lines.length, graph.lines.length, 'taking back an earlier move drops the line that needs it');
  assert.equal(added.without(keyAfter('e4'), 'c7c5').lines.length, graph.lines.length + 1);
  assert.equal(added.without(keyAfter('e4', 'e5'), 'f1c4').nodes[keyAfter('e4', 'e5', 'Bc4')], undefined);
});

test('analysis reads the lines only and counts the lines through each position', async () => {
  const archive = new Archive({ ...importPgn(PGN), nodes: undefined });
  Object.defineProperty(archive, 'nodes', { get: () => assert.fail('positions were built') });
  const evaluate = async fen => { const [m] = new Position(fen).moves(); return { bestMove: m ? m.from + m.to + (m.promotion || '') : null, scoreCp: 0, depth: 14, source: 'stockfish' }; };
  const { graph } = await backsolve(archive, { evaluate });
  assert.equal(graph.root, archive.root); assert.equal(graph.nodes[graph.root].visits, 6);
  assert.equal(graph.nodes[keyAfter('e4', 'e5')].visits, 2);
});

test('graphs of early versions, which kept no lines, still open', () => {
  const { lines, ...early } = importPgn('1. e4 e5 (1... c5) 2. Nf3 *'), archive = new Archive(early);
  assert.deepEqual(archive.lines.map(l => l.moves.join(' ')).sort(), ['e2e4 c7c5', 'e2e4 e7e5 g1f3']);
  archive.rest();
  assert.deepEqual(Object.keys(archive.nodes).sort(), Object.keys(early.nodes).sort());
  assert.ok(addMove(archive, keyAfter('e4'), 'd7d5').nodes[keyAfter('e4', 'd5')], 'and can be extended');
});
