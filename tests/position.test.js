import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Position, START, packMoves, unpackMoves } from '../src/position.js';

// chess.js is the reference: both play the same random games and must agree on every word.
let seed = 20261229;
const random = n => { seed = Math.imul(seed ^ seed >>> 15, 1 | seed) + 0x6D2B79F5 | 0; return ((seed ^ seed >>> 14) >>> 0) % n; };
const pick = list => list[random(list.length)];
const attempt = run => { try { return run(); } catch (error) { return error.message; } };
const uciOf = m => m.from + m.to + (m.promotion || '');
const POSITIONS = [START,
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1', '4k3/8/8/2Q1Q3/8/2Q1Q3/8/4K3 w - - 5 40', '4k3/8/3N1N2/8/3N1N2/8/8/4K3 w - - 0 1',
  'r6r/8/4k3/8/r6r/8/8/4K3 b - - 0 1', '8/8/8/K2pP2r/8/8/8/7k w - d6 0 2', 'k7/8/8/3pP3/8/8/8/4K3 w - d6 0 2', '8/6bb/8/8/R1pP2k1/4P3/P7/K7 b - d3 0 1'];

test('Position agrees with chess.js move by move: FEN, check, move order, SAN and UCI', () => {
  let plies = 0;
  for (let game = 0; game < 48; game++) {
    const fen = POSITIONS[game % POSITIONS.length], reference = new Chess(fen), position = new Position(fen);
    for (let ply = 0; ply < 70; ply++) {
      assert.equal(position.fen(), reference.fen());
      assert.equal(position.key(), reference.fen().split(' ').slice(0, 4).join(' '));
      assert.equal(position.turn(), reference.turn()); assert.equal(position.isCheck(), reference.isCheck());
      assert.equal(new Position(position.fen()).fen(), position.fen());
      const moves = reference._moves(), names = reference.moves();
      assert.deepEqual(position.moves().map(uciOf), moves.map(m => uciOf({ from: square(m.from), to: square(m.to), promotion: m.promotion })), reference.fen());
      assert.equal(position.hasMoves(), moves.length > 0);
      if (!moves.length) break;
      const i = random(moves.length), uci = uciOf({ from: square(moves[i].from), to: square(moves[i].to), promotion: moves[i].promotion });
      assert.deepEqual(position.move(random(2) ? names[i] : uci), { uci, san: names[i] });
      reference.move(names[i]); plies++;
    }
  }
  assert.ok(plies > 2000);
});
const square = at => 'abcdefgh'[at & 7] + (8 - (at >> 4));

test('Position reads and refuses the same loose notation as chess.js', () => {
  const respell = [san => san.replace('x', ''), san => san.replace('=', ''), san => san.toLowerCase(), san => san + pick(['+', '#', '!', '?!', '!!', '+!', '++']), san => san.replace(/[+#]/, ''),
    san => san.replaceAll('O', '0'), (san, m) => m.piece.toUpperCase() + m.from + m.to, (san, m) => m.from + '-' + m.to, (san, m) => m.piece.toUpperCase() + m.from + 'x' + m.to + (m.promotion || ''),
    (san, m) => m.piece.toUpperCase() + m.from[0] + m.to, (san, m) => m.piece.toUpperCase() + m.from[1] + 'x' + m.to, (san, m) => m.to, (san, m) => m.to + 'Q', (san, m) => m.from + m.to + pick(['', 'q', 'k', 'n']),
    san => san.slice(1), san => san.slice(0, -1), san => pick([...'abcdefghNBRQK']) + san, () => pick(['--', '', 'e9', 'Z0', 'O-O-O', 'O-O', 'Kxe1', 'exd', 'a1', 'P@e4', 'ok', '12'])];
  let read = 0, refused = 0;
  for (let game = 0; game < 24; game++) {
    const reference = new Chess(POSITIONS[game % POSITIONS.length]);
    for (let ply = 0; ply < 40; ply++) {
      const moves = reference.moves({ verbose: true });
      if (!moves.length) break;
      const fen = reference.fen(), m = pick(moves);
      for (const spell of respell) {
        const text = spell(m.san, m), uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text), other = new Chess(fen);
        if (text === '--') continue; // chess.js passes the turn, which no game does
        const expected = attempt(() => { const played = other.move(uci ? { from: text.slice(0, 2), to: text.slice(2, 4), promotion: text[4] } : text); return [uciOf(played), played.san, other.fen()]; });
        const actual = attempt(() => { const position = new Position(fen), played = position.move(text); return [played.uci, played.san, position.fen()]; });
        assert.deepEqual(actual, expected, `${text} in ${fen}`);
        if (Array.isArray(actual)) read++; else refused++;
      }
      reference.move(m.san);
    }
  }
  assert.ok(read > 2500 && refused > 2500);
});

test('Position validates a FEN with the words of chess.js', () => {
  const fens = [...POSITIONS, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq', ' ' + START, START + ' ', '', 'x', '8/8/8/8/8/8/8/8 w - - 0 1', 'K7/8/8/8/8/8/8/8 w - - 0 1', 'kK5k/8/8/8/8/8/8/8 w - - 0 1', 'kP6/8/8/8/8/8/8/K7 w - - 0 1', 'k7/8/8/8/8/8/8/K7 w - e3 0 1', 'k7/8/8/8/8/8/8/K7 b - e6 0 1'];
  let refused = 0;
  for (let i = 0; i < 1500; i++) {
    let fen = pick(fens);
    if (i >= fens.length) for (let edits = 1 + random(2); edits--;) { const at = random(fen.length + 1); fen = fen.slice(0, at) + pick(['', ' ', '/', '1', '0', '9', 'k', 'K', 'p', 'P', '-', 'w', 'b', 'e3', 'e6', 'x']) + fen.slice(at + random(3)); }
    const expected = attempt(() => new Chess(fen).fen());
    if (!expected.startsWith('Invalid')) { const [board, , castling] = expected.split(' '), row = board.split('/'); if (/[KQ]/.test(castling) && !kingAtHome(row[7], 'K') || /[kq]/.test(castling) && !kingAtHome(row[0], 'k')) continue; }
    assert.equal(attempt(() => new Position(fen).fen()), expected, JSON.stringify(fen));
    if (expected.startsWith('Invalid')) refused++;
  }
  assert.ok(refused > 400);
});
const kingAtHome = (row, king) => row.replace(/\d/g, n => '.'.repeat(n))[4] === king;

test('a stored move is one character and comes back as the shared spelling', () => {
  const squares = [...'abcdefgh'].flatMap(file => [...'12345678'].map(rank => file + rank)), moves = squares.flatMap(from => squares.flatMap(to => ['', 'n', 'b', 'r', 'q'].map(promotion => from + to + promotion)));
  assert.equal(packMoves(moves).length, moves.length);
  assert.deepEqual(unpackMoves(packMoves(moves)), moves);
  assert.deepEqual(unpackMoves(packMoves([])), []);
});
