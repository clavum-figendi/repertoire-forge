import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnquiry, getTheory, sleep } from '../src/services.js';
import { cleanTheory } from '../src/validate.js';
import { positionKey } from '../src/core.js';
import { Position, START } from '../src/position.js';

const after = (...moves) => { const p = new Position(); for (const m of moves) p.move(m); return p.fen(); };
/** What waits for promises gets its turn; time itself stands still until it is told to go on. */
const turn = () => new Promise(setImmediate);
const clock = t => { t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e9 }); return async ms => { await turn(); t.mock.timers.tick(ms); await turn(); }; };
const games = (white, draws, black) => ({ white, draws, black });

test('an answer keeps what is used, and castling is written as the king moves', () => {
  const move = (uci, san) => ({ uci, san, ...games(3, 2, 1), averageRating: 2500, game: null });
  const stored = { a: { source: 'masters', ...games(9, 9, 9), topGames: [{}], moves: [move('e1h1', 'O-O'), move('e8a8', 'O-O-O+'), move('e1h1', 'Rh1'), move('e2e4', 'e4'), { uci: '<b>' }] }, b: { moves: 'x' }, c: null };
  assert.deepEqual(cleanTheory(stored), { a: { source: 'masters', ...games(9, 9, 9), moves: [['e1g1', 'O-O'], ['e8c8', 'O-O-O+'], ['e1h1', 'Rh1'], ['e2e4', 'e4']].map(([uci, san]) => ({ uci, san, ...games(3, 2, 1) })) } });
});

test('the explorer is asked one question at a time, a little over a second apart', async t => {
  const pass = clock(t), asked = [];
  t.mock.method(globalThis, 'fetch', async url => { asked.push([url.pathname, url.searchParams.get('fen'), Date.now() - 1e9]); return Response.json({ ...games(1, 2, 3), topGames: [{}], moves: [{ uci: 'e1h1', san: 'O-O', ...games(1, 0, 0) }] }); });
  const [first, second] = [getTheory(START), getTheory(after('e4'), 'lichess')];
  await pass(0);
  assert.deepEqual(await first, { source: 'masters', ...games(1, 2, 3), moves: [{ uci: 'e1g1', san: 'O-O', ...games(1, 0, 0) }] });
  await pass(1000); assert.equal(asked.length, 1);
  await pass(100); assert.equal((await second).source, 'lichess');
  assert.deepEqual(asked, [['/masters', START, 0], ['/lichess', after('e4'), 1100]]);
  await assert.rejects(getTheory('nonsense'));
});

test('an enquiry asks about each position once, and goes on after a hiccup or a busy signal', async t => {
  const pass = clock(t), tried = [], troubles = [new Error('Failed to fetch'), null, new Error('Public API returned HTTP 429 (rate limited)')];
  let answers = 0;
  const enquiry = createEnquiry(async fen => { tried.push(positionKey(fen)); const trouble = troubles.shift(); if (trouble) throw trouble; }, { signal: new AbortController().signal, onAnswer: () => answers++ });
  const [a, b] = [START, after('e4')];
  for (const fen of [a, b, a]) enquiry.ask(fen);
  await pass(0); assert.deepEqual([enquiry.asked, enquiry.heard, enquiry.open, tried.length], [2, 0, 2, 1]);
  await pass(5000); assert.deepEqual([enquiry.heard, enquiry.open, tried.length], [1, 1, 3], 'a dropped connection gets a second chance');
  await pass(59000); assert.equal(tried.length, 3, 'asked too often, it wants a minute of rest');
  await pass(1000); await enquiry.settled();
  assert.deepEqual([enquiry.heard, enquiry.open, enquiry.failure, answers], [2, 0, null, 2]);
  assert.deepEqual(tried, [a, a, b, b].map(positionKey));
});

test('an outage ends the round: nothing more is asked, and it says why', async t => {
  const pass = clock(t); let tried = 0;
  const enquiry = createEnquiry(async () => { tried++; throw new Error('Failed to fetch'); }, { signal: new AbortController().signal });
  for (const fen of [START, after('e4'), after('d4')]) enquiry.ask(fen);
  await pass(0); await pass(5000); await enquiry.settled();
  enquiry.ask(after('c4')); await pass(60000);
  assert.deepEqual([tried, enquiry.open, enquiry.failure.message], [2, 0, 'Failed to fetch']);
});

test('a refusal is not asked again', async t => {
  const pass = clock(t); let tried = 0;
  t.mock.method(globalThis, 'fetch', async () => { tried++; return new Response('', { status: 401 }); });
  const enquiry = createEnquiry(fen => getTheory(fen, 'lichess'), { signal: new AbortController().signal });
  enquiry.ask(START); await pass(1100); await enquiry.settled();
  assert.equal(tried, 1); assert.match(enquiry.failure.message, /HTTP 401 \(open to signed-in users only: sign in with Lichess in Settings\)/);
});

test('a pause ends early when the work is cancelled', async t => {
  const pass = clock(t), controller = new AbortController(), done = [];
  sleep(1000).then(() => done.push('timer')); sleep(60000, controller.signal).then(() => done.push('cancelled'));
  await pass(1000); assert.deepEqual(done, ['timer']);
  controller.abort(); await turn(); assert.deepEqual(done, ['timer', 'cancelled']);
});
