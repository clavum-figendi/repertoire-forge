import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { importPgn, positionKey, backsolve } from '../src/core.js';
import { validateGraph, validateGraphGently, validateCards, cleanMistakes, boundedSettings, DEFAULTS } from '../src/validate.js';
import { buildContextIndex } from '../src/repertoire-management.js';

const keyAfter = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return positionKey(c.fen()); };
const game = (white, black, moves) => `[White "${white}"]\n[Black "${black}"]\n\n${moves} *`;
/** Every position is level, except that the side to move is `drop` centipawns worse after the listed moves. */
const evaluator = (bad = {}) => {
  const calls = [];
  const evaluate = async fen => {
    calls.push(fen);
    const best = new Chess(fen).moves({ verbose: true })[0];
    return { bestMove: best ? best.from + best.to + (best.promotion || '') : null, scoreCp: bad[positionKey(fen)] ?? 0, depth: 14, source: 'stockfish' };
  };
  return { evaluate, calls };
};

test('the first moves of every game can be skipped: accepted unjudged, never sent to the engine', async () => {
  const graph = importPgn(game('Me', 'A', '1. f3 e5 2. g4 d5 3. Nc3 Nf6'));
  // 1.f3 and 2.g4 both lose a pawn's worth for White.
  const bad = { [keyAfter('f3')]: 100, [keyAfter('f3', 'e5', 'g4')]: 100 };
  const all = evaluator(bad), full = await backsolve(graph, { settings: { username: 'Me' }, evaluate: all.evaluate });
  assert.equal(full.graph.lines[0].mistakePly, 0);
  const some = evaluator(bad), skipped = await backsolve(graph, { settings: { username: 'Me', skipPlies: 2 }, evaluate: some.evaluate });
  assert.equal(skipped.graph.lines[0].mistakePly, 2, 'the first judged move is White\'s second');
  assert.equal(skipped.stats.skipped, 2);
  assert.ok(!some.calls.some(fen => positionKey(fen) === keyAfter()), 'the start position is not evaluated');
  assert.deepEqual(skipped.cards.find(c => c.id === keyAfter()), { ...skipped.cards.find(c => c.id === keyAfter()), uci: 'f2f3', kind: 'move', source: 'your games' });
  const past = evaluator(bad), beyond = await backsolve(graph, { settings: { username: 'Me', skipPlies: 40 }, evaluate: past.evaluate });
  assert.equal(past.calls.length, 0); assert.equal(beyond.stats.mistakes, 0); assert.equal(beyond.graph.lines[0].moves.length, 6);
  assert.equal(boundedSettings({ ...DEFAULTS, skipPlies: 10 }).skipPlies, 10);
  assert.throws(() => boundedSettings({ ...DEFAULTS, skipPlies: 81 }), /skipPlies/);
});

test('a spent analysis budget pauses the run instead of failing it, and the next run finishes from the cache', async () => {
  const graph = importPgn([game('Me', 'A', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'), game('Me', 'B', '1. d4 d5 2. c4 e6 3. Nc3 Nf6'), game('Me', 'C', '1. c4 e5 2. Nc3 Nf6 3. g3 d5')].join('\n\n'));
  const cache = {}, first = evaluator();
  const partial = await backsolve(graph, { settings: { username: 'Me' }, evaluate: first.evaluate, cache, budget: 9 });
  assert.equal(partial.stats.analyzed, 9);
  assert.equal(partial.stats.pending, 2);
  assert.deepEqual(partial.graph.lines.map(l => [l.moves.length, Boolean(l.pending)]), [[6, false], [2, true], [0, true]]);
  assert.equal(partial.graph.lines.length, 3, 'unfinished games are kept, cut where judging stopped');
  const second = evaluator(), done = await backsolve(graph, { settings: { username: 'Me' }, evaluate: second.evaluate, cache });
  assert.equal(done.stats.pending, 0);
  assert.equal(done.stats.reused, 9, 'cached positions cost nothing');
  assert.equal(done.stats.analyzed, 10);
  assert.ok(done.graph.lines.every(l => l.moves.length === 6 && !l.pending));
});

test('a budget that runs out while a reply is judged leaves the game pending, not the reply "missed"', async () => {
  const graph = importPgn(game('Me', 'A', '1. e4 f6 2. d4 e6'));
  const bad = { [keyAfter('e4', 'f6')]: 150, [keyAfter('e4', 'f6', 'd4')]: -150 }, cache = {};
  const run = budget => backsolve(graph, { settings: { username: 'Me' }, evaluate: evaluator(bad).evaluate, cache, budget });
  const cut = await run(3);
  assert.deepEqual([cut.stats.pending, cut.stats.punished, cut.stats.missed, cut.graph.lines[0].pending], [1, 0, 0, true]);
  const done = await run(10);
  assert.deepEqual([done.stats.pending, done.stats.punished, done.stats.missed, done.stats.analyzed], [0, 1, 0, 1]);
});

test('archives beyond the old 200,000-ply work limit are analysed', async () => {
  const one = game('Me', 'A', '1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6');
  const graph = importPgn(one);
  // The same six plies 40,000 times over: 240,000 plies of work, six positions to evaluate.
  graph.lines = Array.from({ length: 40000 }, () => ({ ...graph.lines[0] }));
  const { evaluate } = evaluator(), result = await backsolve(graph, { settings: { username: 'Me' }, evaluate });
  assert.equal(result.stats.lines, 40000);
});

test('stored data is checked for shape only; backups are replayed move by move, in slices', async () => {
  const graph = importPgn(game('Me', 'A', '1. e4 e5 2. Nf3 Nc6'));
  const broken = structuredClone(graph);
  broken.nodes[broken.root].edges[0].uci = 'e2e5';
  assert.doesNotThrow(() => validateGraph(broken, { deep: false }));
  assert.throws(() => validateGraph(broken), /Invalid move|Illegal/);
  await assert.rejects(validateGraphGently(broken), /Invalid move|Illegal/);
  const dangling = structuredClone(graph); dangling.nodes[dangling.root].edges[0].to = 'nowhere';
  assert.throws(() => validateGraph(dangling, { deep: false }), /Broken graph link/);
  const big = structuredClone(graph), seen = [];
  for (let i = 0; i < 4500; i++) big.nodes['x' + i] = { key: 'x' + i, fen: graph.nodes[graph.root].fen, visits: 0, edges: [] };
  validateGraph(big, { deep: false });
  await validateGraphGently(structuredClone(graph), p => seen.push(p));
  const fen = graph.nodes[graph.root].fen, card = { id: positionKey(fen), fen, uci: 'e2e4', due: 0, interval: 0, ease: 2.5, repetitions: 0, lapses: 0 };
  assert.equal(validateCards([{ ...card }], { deep: false })[0].san, 'e4', 'a missing move name is filled in');
  assert.equal(validateCards([{ ...card, san: 'kept' }], { deep: false })[0].san, 'kept');
  assert.equal(validateCards([{ ...card, san: 'kept' }])[0].san, 'e4');
  assert.throws(() => validateCards([{ ...card, uci: 'zz' }], { deep: false }), /Invalid review card/);
  const slip = { id: 'custom', key: positionKey(fen), fen, uci: 'f2f3', san: 'f3', best: 'e2e4', bestSan: 'e4', by: 'you', loss: 80, count: 2, games: [] };
  assert.equal(cleanMistakes([slip], { deep: false })[0].id, 'custom');
  assert.equal(cleanMistakes([slip])[0].id, positionKey(fen) + ':f2f3');
  assert.equal(cleanMistakes([{ ...slip, bestSan: undefined }], { deep: false })[0].bestSan, 'e4', 'incomplete entries are rebuilt');
});

test('position contexts read off the graph match a full replay', () => {
  const graph = importPgn([game('Me', 'A', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'), '[White "B"]\n[Black "Me"]\n[ECO "D06"]\n[Opening "Queen\'s Gambit"]\n\n1. d4 d5 2. c4 e6 *'].join('\n\n'));
  const start = graph.nodes[graph.root].fen, replayed = buildContextIndex(graph.lines, start), walked = buildContextIndex(graph.lines, start, graph);
  const spelledOut = index => [...index].map(([key, { fen, start, sans, ucis, opening, variation }]) => ({ key, fen, start, sans, ucis, opening, variation }));
  assert.deepEqual(spelledOut(walked), spelledOut(replayed));
  assert.deepEqual(walked.get(keyAfter('e4', 'e5')).sans, ['e4', 'e5'], 'a position on a longer line only names the moves that reach it');
  assert.equal(walked.get(keyAfter('d4', 'd5', 'c4')).opening, 'D06 · Queen\'s Gambit');
});

test('a PGN file is split into games and imported in slices with the same result', async () => {
  const { splitPgn, importPgnGently } = await import('../src/archive-workspace.js');
  const games = ['[Event "a"]\n[White "Me"]\n\n1. e4 {[%clk 0:05:00]\n[%eval 0.3] comment} e5 2. Nf3 *', '[Event "b"]\n[White "Me"]\n\n1. d4 d5\n2. c4 1-0', '[Event "broken"]\n\n1. e4 Qh9 *', '[Event "c"]\n\n1. c4 *'];
  const text = '﻿' + games.join('\n\n') + '\n';
  assert.equal(splitPgn(text.slice(1)).length, 4);
  assert.deepEqual(splitPgn('1. e4 e5 *\n\n1. d4 d5 *'), ['1. e4 e5 *\n\n1. d4 d5 *'], 'games without tags stay together and still parse');
  const whole = importPgn(text), seen = [];
  const sliced = await importPgnGently(text, undefined, { batch: 2, onProgress: (done, total) => seen.push([done, total]) });
  assert.deepEqual(sliced.lines, whole.lines); assert.deepEqual(sliced.nodes, whole.nodes); assert.equal(sliced.games, 3);
  assert.deepEqual(sliced.warnings, whole.warnings); assert.match(sliced.warnings[0], /^Game 3:/);
  assert.deepEqual(seen, [[2, 4], [4, 4]]);
  const more = await importPgnGently('[Event "d"]\n\n1. g3 *', whole);
  assert.equal(more.games, 4); assert.equal(whole.games, 3, 'the existing graph is left alone');
  assert.equal((await importPgnGently('', undefined)).games, 0);
  await assert.rejects(importPgnGently(text, undefined, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('deeper evaluations invalidate saved caches even when the position count stays fixed', async () => {
  const graph = importPgn(game('Me', 'A', '1. e4 e5'));
  const cache = {};
  let writes = 0;
  const run = () => backsolve(graph, {
    settings: { depth: 12 }, cache, evaluate: evaluator().evaluate,
    onCacheChange: () => { writes++; },
  });
  await run();
  const count = Object.keys(cache).length;
  assert.ok(count > 0);
  assert.equal(writes, count);
  await run();
  assert.equal(writes, count);
  cache[graph.root].depth = 6;
  await run();
  assert.equal(writes, count + 1);
  assert.equal(Object.keys(cache).length, count);
  assert.equal(cache[graph.root].depth, 14);
});
