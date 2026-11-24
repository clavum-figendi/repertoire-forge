import test from 'node:test';
import assert from 'node:assert/strict';
import { importPgn } from '../src/core.js';
import { validateGraph, validateCards, cleanMistakes, cleanCache, boundedSettings, cleanProfile, DEFAULTS } from '../src/validate.js';

test('restored graphs drop metadata and reject illegal transitions', () => {
  const g = importPgn('1. e4 e5 *');
  g.nodes[g.root].analysis = { depth: '<b>' }; g.lines[0].white = { evil: 1 };
  validateGraph(g);
  assert.equal(g.nodes[g.root].analysis, undefined); assert.equal(g.lines[0].white, undefined);
  const bad = importPgn('1. e4 *'); bad.nodes[bad.root].edges[0].uci = 'e2e5';
  assert.throws(() => validateGraph(bad), /Illegal|Invalid/);
});

test('cards, mistakes, caches and profiles are sanitised', () => {
  const g = importPgn('1. e4 *'), fen = g.nodes[g.root].fen;
  const [card] = validateCards([{ id: g.root, fen, uci: 'e2e4', san: '<img>', kind: 'evil', played: 'zz', due: 0, interval: 0, ease: 2.5, repetitions: 0, lapses: 0 }]);
  assert.equal(card.san, 'e4'); assert.equal(card.kind, undefined); assert.equal(card.played, undefined);
  assert.throws(() => validateCards([{ ...card, uci: 'e2e5' }]));
  const [m] = cleanMistakes([{ fen, uci: 'e2e4', best: 'd2d4', reply: 'e7e5', by: 'you', loss: 40, count: 2, san: '<x>', games: ['javascript:alert(1)', 'https://lichess.org/abcdefgh'] }, { fen, uci: 'bad', best: 'd2d4', by: 'you', loss: 1, count: 1 }]);
  assert.equal(m.san, 'e4'); assert.equal(m.replySan, 'e5'); assert.deepEqual(m.games, ['https://lichess.org/abcdefgh']);
  assert.deepEqual(Object.keys(cleanCache({ a: { source: 'stockfish', depth: 10, scoreCp: 5, bestMove: 'e2e4' }, b: { source: 'x', depth: 1, scoreCp: 1 }, c: { source: 'stockfish', depth: 3, scoreCp: 1, bestMove: '<b>' } })), ['a']);
  assert.equal(cleanProfile({ platform: 'lichess', username: '<img>' }), null);
  assert.equal(cleanProfile({ platform: 'chesscom', username: 'magnus_c', lastSync: 5 }).username, 'magnus_c');
});

test('settings are bounded and default to quicker analysis', () => {
  assert.equal(DEFAULTS.depth, 12);
  assert.throws(() => boundedSettings({ ...DEFAULTS, mistakeCp: '<img>' }), /mistakeCp/);
  assert.equal(boundedSettings({ ...DEFAULTS, theme: 'neon' }).theme, 'auto');
  assert.equal(boundedSettings({ ...DEFAULTS, username: ' me ' }).username, 'me');
});
