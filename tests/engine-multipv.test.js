import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { createEngine, parseInfo } from '../src/services.js';

test('rank one must agree with final bestmove instead of attaching an unrelated score', async t => {
  await withEngine(t, [[
    'info depth 8 multipv 1 score cp 40 pv e2e4 e7e5',
    'bestmove d2d4',
  ]], async (engine, worker) => {
    await assert.rejects(engine.evaluate(FEN), /principal variation.*bestmove/i);
    assert.equal(worker.terminated, true);
  });
});

test('every returned PV is fully legal, not merely its first move', async t => {
  await withEngine(t, [[
    'info depth 8 multipv 1 score cp 40 pv e2e4 e7e5',
    'info depth 8 multipv 2 score cp 25 pv d2d4 d2d5',
    'bestmove e2e4',
  ]], async engine => {
    await assert.rejects(engine.evaluate(FEN, {multiPV:2}), /illegal.*variation/i);
  });
});

const FEN = new Chess().fen();

test('each search explicitly resets and clamps MultiPV, including default single-PV backsolve', async t => {
  const requests = [[{multiPV:9},5], [{multiPV:-3},1], [{multiPV:2.6},3], [{multiPV:'4'},4], [{multiPV:NaN},1], [{},1]];
  const response = ['info depth 8 score cp 40 pv e2e4 e7e5', 'info depth 8 multipv 5 score cp 20 pv d2d4 d7d5', 'bestmove e2e4'];
  await withEngine(t, requests.map(() => response), async (engine, worker) => {
    for (const [settings, expected] of requests) {
      const result = await engine.evaluate(FEN, settings);
      assert.ok(result.variations.every(v => v.multipv <= expected));
      assert.equal(worker.commands.at(-3), `setoption name MultiPV value ${expected}`);
      assert.equal(result.bestMove, 'e2e4');
    }
  });
});

test('queued searches are serial and cannot inherit another search rank', async t => {
  await withEngine(t, [], async (engine, worker) => {
    const first = engine.evaluate(FEN, {multiPV:2});
    const second = engine.evaluate(FEN);
    await Promise.resolve();
    assert.equal(worker.commands.filter(c => c.startsWith('go ')).length, 1);
    worker.emit(['info depth 5 multipv 1 score cp 40 pv e2e4', 'info depth 5 multipv 2 score cp 25 pv d2d4', 'bestmove e2e4']);
    assert.equal((await first).variations.length, 2);
    await Promise.resolve();
    assert.equal(worker.commands.filter(c => c.startsWith('go ')).length, 2);
    worker.emit(['info depth 4 score cp 10 pv g1f3', 'bestmove g1f3']);
    const result = await second;
    assert.equal(result.variations.length, 1);
    assert.equal(result.bestMove, 'g1f3');
    assert.equal(result.scoreCp, 10);
  });
});

test('a question of its own is wiped from the engine once it is answered, so later scores do not depend on it', async t => {
  const answer = ['info depth 8 score cp 40 pv e2e4', 'bestmove e2e4'];
  await withEngine(t, [answer, answer], async (engine, worker) => {
    await engine.evaluate(FEN);
    assert.ok(!worker.commands.includes('ucinewgame'));
    await engine.evaluate(FEN, { single: true });
    assert.equal(worker.commands.at(-1), 'ucinewgame');
  });
});

test('close cancels both active and queued searches without issuing another go', async t => {
  await withEngine(t, [], async (engine, worker) => {
    const first = engine.evaluate(FEN, {multiPV:5});
    const second = engine.evaluate(FEN);
    const firstRejected = assert.rejects(first, /closed|cancelled/i);
    const secondRejected = assert.rejects(second, /closed|cancelled/i);
    await Promise.resolve();
    engine.close();
    await Promise.all([firstRejected, secondRejected]);
    assert.equal(worker.terminated, true);
    assert.equal(worker.commands.filter(c => c.startsWith('go ')).length, 1);
  });
});

test('mate and stalemate stay terminal without starting a search', async t => {
  await withEngine(t, [], async (engine, worker) => {
    const mate = await engine.evaluate('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1', {multiPV:5});
    const stale = await engine.evaluate('7k/5Q2/5K2/8/8/8/8/8 b - - 0 1', {multiPV:5});
    assert.equal(mate.bestMove, null);
    assert.equal(mate.mate, 0);
    assert.equal(mate.scoreCp, -100000);
    assert.deepEqual(mate.pv, []);
    assert.equal(stale.bestMove, null);
    assert.equal(stale.scoreCp, 0);
    assert.deepEqual(stale.pv, []);
    assert.equal(worker.commands.some(c => c.startsWith('go ')), false);
  });
});

test('bound-only output and missing rank one are never presented as a scored result', async t => {
  await withEngine(t, [[
    'info depth 8 multipv 1 score cp 40 lowerbound pv e2e4',
    'info depth 8 multipv 2 score cp 25 pv d2d4',
    'bestmove e2e4',
  ]], async engine => {
    await assert.rejects(engine.evaluate(FEN, {multiPV:2}), /no scored principal variation/i);
  });
});

// The worker transport is faked, not the parser or chess legality checks.
async function withEngine(t, searches, run) {
  let worker;
  class UciWorker {
    commands = [];
    terminated = false;
    constructor() { worker = this; }
    emit(lines) { this.onmessage?.({ data: lines.join('\n') }); }
    postMessage(command) {
      this.commands.push(command);
      if (command === 'uci') queueMicrotask(() => this.emit(['uciok']));
      if (command === 'isready') queueMicrotask(() => this.emit(['readyok']));
      if (command.startsWith('go ')) {
        const response = searches.shift();
        if (response) queueMicrotask(() => this.emit(response));
      }
    }
    terminate() { this.terminated = true; }
  }
  const originalWorker = globalThis.Worker;
  globalThis.Worker = UciWorker;
  t.after(() => { globalThis.Worker = originalWorker; });
  const engine = await createEngine();
  try { await run(engine, worker); } finally { engine.close(); }
}

// Supply the browser location for Worker URL construction in Node.
if (!('Worker' in globalThis)) globalThis.Worker = function () {};
if (!('location' in globalThis)) globalThis.location = { href: 'http://localhost/' };

test('UCI parser retains ranked exact scores and full PV, defaulting to rank one', () => {
  const second = parseInfo('info depth 12 multipv 2 score cp 25 nodes 7 pv d2d4 d7d5 c2c4');
  assert.equal(second?.multipv, 2);
  assert.equal(second.scoreCp, 25);
  assert.deepEqual(second.pv, ['d2d4', 'd7d5', 'c2c4']);
  assert.equal(parseInfo('info depth 9 score mate -2 pv e2e4').multipv, 1);
  for (const bound of ['lowerbound', 'upperbound']) {
    assert.equal(parseInfo(`info depth 15 multipv 1 score cp 50 ${bound} pv e2e4`), null);
  }
});

test('search returns latest exact scored variations in rank order without depth regression', async t => {
  await withEngine(t, [[
    'info depth 8 multipv 3 score cp 10 pv g1f3 g8f6',
    'info depth 8 multipv 1 score cp 40 pv e2e4 e7e5 g1f3',
    'info depth 8 multipv 2 score cp 25 pv d2d4 d7d5',
    'info depth 8 multipv 2 score cp 28 pv d2d4 g8f6 c2c4',
    'info depth 7 multipv 1 score cp -99 pv a2a3',
    'info depth 7 multipv 2 score cp -99 pv a2a4',
    'info depth 9 multipv 1 score cp 999 lowerbound pv a2a3',
    'bestmove e2e4 ponder e7e5',
  ]], async (engine, worker) => {
    const result = await engine.evaluate(FEN, { depth: 8, multiPV: 3 });
    assert.deepEqual(result.variations?.map(v => v.multipv), [1, 2, 3]);
    assert.deepEqual(result.variations.map(v => v.bestMove), ['e2e4', 'd2d4', 'g1f3']);
    assert.deepEqual(result.variations.map(v => v.scoreCp), [40, 28, 10]);
    assert.deepEqual(result.variations[1].pv, ['d2d4', 'g8f6', 'c2c4']);
    const { variations, ...best } = result;
    assert.deepEqual(best, variations[0]);
    for (const variation of variations) {
      const board = new Chess(FEN);
      for (const uci of variation.pv) assert.ok(board.move({ from: uci.slice(0,2), to: uci.slice(2,4), promotion: uci[4] }));
    }
    assert.deepEqual(worker.commands.slice(-3), [
      'setoption name MultiPV value 3', 'position fen ' + FEN, 'go depth 8',
    ]);
  });
});
