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

test('review summary counts recent days, recall and card stages', async () => {
  const { reviewSummary } = await import('../src/insights.js');
  const day = 86400000, now = new Date(2026, 2, 10, 12).getTime();
  const log = [{ t: now - 20 * day, correct: true }, { t: now - 2 * day, correct: true }, { t: now - 2 * day, correct: false }, { t: now, correct: true }];
  const cards = [{ repetitions: 0, lapses: 0 }, { repetitions: 2, interval: 3 }, { repetitions: 5, interval: 30 }, { repetitions: 0, lapses: 1, interval: 0.01 }];
  const s = reviewSummary(log, cards, now, 14);
  assert.equal(s.days.length, 14);
  assert.deepEqual(s.days.slice(-3).map(d => d.count), [2, 0, 1]);
  assert.equal(s.reviews, 3); assert.equal(s.recall, 2 / 3);
  assert.deepEqual([s.fresh, s.learning, s.mature], [1, 2, 1]);
  assert.equal(reviewSummary([], [], now).recall, null);
});

test('opening results are grouped by family and colour, with first slips counted', async () => {
  const { openingStats } = await import('../src/insights.js');
  const game = (w, b, opening, result, moves = '1. e4') => `[White "${w}"]\n[Black "${b}"]\n${opening ? `[Opening "${opening}"]\n` : ''}[Result "${result}"]\n\n${moves} ${result}`;
  const g = importPgn([game('Me', 'A', 'Sicilian Defense: Najdorf', '1-0'), game('Me', 'B', 'Sicilian Defense: Dragon', '0-1'), game('C', 'me', 'Sicilian Defense', '0-1'), game('D', 'E', 'Italian Game', '1-0'), game('Me', 'F', '', '1/2-1/2', '1. d4 d5')].join('\n\n'));
  const stats = openingStats(g.lines, [{ game: 1, mistakeBy: 'you' }, { game: 0, mistakeBy: 'opponent' }], 'ME', () => 'Other');
  assert.deepEqual(stats.map(o => [o.side, o.name, o.games, o.wins, o.draws, o.losses, o.slips]), [['w', 'Sicilian Defense', 2, 1, 0, 1, 1], ['w', 'Other', 1, 0, 1, 0, 0], ['b', 'Sicilian Defense', 1, 1, 0, 0, 0]]);
  assert.deepEqual(openingStats(g.lines, [], ''), []);
});

test('due forecast, slips by move and hardest cards', async () => {
  const { dueForecast, slipsByMove, hardestCards } = await import('../src/insights.js');
  const day = 86400000, now = new Date(2026, 2, 10, 12).getTime();
  const cards = [{ due: now - 5 * day, repetitions: 1 }, { due: now + day, repetitions: 2 }, { due: now + day + 1000, lapses: 1 }, { due: now + 40 * day, repetitions: 4 }, { due: 0 }];
  assert.deepEqual(dueForecast(cards, now, 3).map(d => d.count), [1, 2, 0]);
  const at = move => `8/8/8/8/8/8/8/8 w - - 0 ${move}`;
  assert.deepEqual(slipsByMove([{ fen: at(2), by: 'you', count: 3 }, { fen: at(4), by: 'opponent', count: 1 }, { fen: at(30), by: 'you', count: 2 }, { fen: at(4), by: 'you' }], 5),
    [{ move: 1, you: 0, opponent: 0 }, { move: 2, you: 3, opponent: 0 }, { move: 3, you: 0, opponent: 0 }, { move: 4, you: 1, opponent: 1 }, { move: 5, you: 2, opponent: 0 }]);
  assert.deepEqual(slipsByMove([]), []);
  assert.deepEqual(hardestCards([{ id: 'a', lapses: 1, ease: 2 }, { id: 'b', lapses: 3, ease: 2 }, { id: 'c', lapses: 0 }, { id: 'd', lapses: 1, ease: 1.5 }], 2).map(c => c.id), ['b', 'd']);
});
