import test from 'node:test';
import assert from 'node:assert/strict';
import { importPgn } from '../src/core.js';
import { detectIdentity, linesForSide, trainingQueue, intervalPreview, contextOf, moveText, streak, coverage } from '../src/insights.js';

test('identity is the player present in most games', () => {
  const g = importPgn('[White "Ann"]\n[Black "Bob"]\n\n1. e4 *\n\n[White "Cid"]\n[Black "ann"]\n\n1. d4 *\n\n[White "Ann"]\n[Black "Dee"]\n\n1. c4 *');
  assert.equal(detectIdentity(g.lines).name.toLowerCase(), 'ann');
  assert.equal(detectIdentity(importPgn('[White "A"]\n[Black "B"]\n\n1. e4 *\n\n[White "C"]\n[Black "D"]\n\n1. e4 *').lines), null);
  assert.equal(linesForSide(g.lines, 'b', 'Ann').length, 1);
  assert.equal(linesForSide(g.lines, 'w', '').length, 3);
});

test('training queue puts due reviews first, then a daily allowance of new cards by priority', () => {
  const now = 1e12, base = { fen: '8/8/8/8/8/8/8/K6k w - - 0 1', interval: 0, ease: 2.5, lapses: 0 };
  const cards = [
    { ...base, id: 'new-move', kind: 'move', seen: 9, repetitions: 0, due: 0 },
    { ...base, id: 'new-fix', kind: 'fix', seen: 1, repetitions: 0, due: 0 },
    { ...base, id: 'due', kind: 'move', repetitions: 2, due: now - 1 },
    { ...base, id: 'later', kind: 'move', repetitions: 2, due: now + 1e6 },
  ];
  assert.deepEqual(trainingQueue(cards, { now, newPerDay: 1 }).map(c => c.id), ['due', 'new-fix']);
  assert.deepEqual(trainingQueue(cards, { now, newPerDay: 5, introducedToday: 5 }).map(c => c.id), ['due']);
  const p = intervalPreview({ ...base, repetitions: 0 }, now);
  assert.equal(p.again, '10 min'); assert.equal(p.good, '1 d'); assert.equal(p.easy, '4 d');
});

test('contexts, move text, streaks and coverage', () => {
  const g = importPgn('1. e4 e5 2. Nf3 Nc6 *');
  const key = Object.keys(g.nodes).find(k => k.startsWith('r1bqkbnr/pppp1ppp/2n5'));
  const ctx = contextOf(g.lines, g.nodes[g.root].fen, key);
  assert.deepEqual(ctx.sans, ['e4', 'e5', 'Nf3', 'Nc6']);
  assert.equal(moveText(ctx.sans, ctx.start), '1.e4 e5 2.Nf3 Nc6');
  assert.equal(moveText(['e5', 'Nf3'], 'x b - - 0 1'), '1…e5 2.Nf3');
  const day = 86400000, now = Date.parse('2026-03-10T12:00:00Z');
  assert.equal(streak([{ t: now }, { t: now - day }, { t: now - 3 * day }], now), 2);
  assert.equal(streak([{ t: now - day }], now), 1);
  assert.equal(streak([], now), 0);
  const cov = coverage([{ fen: 'x w', kind: 'fix' }, { fen: 'x b', kind: 'punish' }, { fen: 'x b', kind: 'move' }]);
  assert.deepEqual(cov, { w: { positions: 1, fixes: 1, punish: 0 }, b: { positions: 2, fixes: 0, punish: 1 } });
});
