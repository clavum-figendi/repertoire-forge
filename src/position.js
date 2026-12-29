// A chess position made for bulk work: importing, analysing and checking whole archives of games.
//
// It follows chess.js to the letter (SAN spelling, lenient move notation, error messages, when a FEN names
// an en-passant square), but where chess.js names every legal move, writes two FENs and hashes the board
// for each move played, this only does what the caller asks for. tests/position.test.js plays both side by
// side. Squares are numbered as in chess.js (0x88: a8 = 0, h1 = 119), so moves come in the same order.
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6, BLACK = 8; // piece = kind | colour
const KINDS = '.pnbrqk', LETTERS = '.PNBRQK..pnbrqk';
const CAPTURE = 1, DOUBLE = 2, EN_PASSANT = 4, SHORT = 8, LONG = 16; // move flags
const JUMPS = [-18, -33, -31, -14, 18, 33, 31, 14], DIAGONALS = [-17, -15, 17, 15], STRAIGHTS = [-16, 1, 16, -1], ALL = [-17, -16, -15, 1, 17, 16, 15, -1];
const REACH = [null, null, JUMPS, DIAGONALS, STRAIGHTS, ALL, ALL];
const E1 = 116, E8 = 4;
// Castling rights are four bits, K Q k q. A rook's home square holds the bit that is lost with it.
const HOME = new Uint8Array(128); HOME[119] = 1; HOME[112] = 2; HOME[7] = 4; HOME[0] = 8;
const RIGHTS = Array.from({ length: 16 }, (_, bits) => [...'KQkq'].filter((_, i) => bits >> i & 1).join('') || '-');
const NAMES = Array.from({ length: 128 }, (_, square) => square & 0x88 ? '' : 'abcdefgh'[square & 7] + (8 - (square >> 4)));
const squareAt = (text, i) => (56 - text.charCodeAt(i + 1) << 4) | text.charCodeAt(i) - 97;
const onBoard = square => !(square & 0x88);
// A move packs into one number: from, to, promotion kind and flags.
const pack = (from, to, flags = 0, promotion = 0) => from | to << 7 | promotion << 14 | flags << 17;
const fromOf = move => move & 127, toOf = move => move >> 7 & 127, promotionOf = move => move >> 14 & 7, flagsOf = move => move >> 17;

// An archive repeats the same few thousand moves: each spelling exists once.
const ucis = new Map(), texts = new Map(), rows = new Map(), clocks = new Map();
/** The value of `key`, made on first use. */
export const cached = (map, key, make) => { let value = map.get(key); if (value === undefined) map.set(key, value = make()); return value; };
const uciOf = move => { const key = move & 0x1ffff; return cached(ucis, key, () => spelled(NAMES[fromOf(move)] + NAMES[toOf(move)] + (promotionOf(move) ? KINDS[promotionOf(move)] : ''))); };
/** The one copy of a move's spelling, for graphs that come out of storage with a copy per edge. */
export const spelled = text => cached(texts, text, () => text);

// In storage a move is one character: 6 bits each for its squares, 3 for a promotion. Lines come back with
// the shared spellings, without a string per move being read, checked and looked up.
const squareNumber = (text, i) => text.charCodeAt(i) - 97 | text.charCodeAt(i + 1) - 49 << 3, squareName = n => 'abcdefgh'[n & 7] + ((n >> 3 & 7) + 1);
const unpacked = new Array(6 << 12);
export const packMoves = moves => String.fromCharCode(...moves.map(uci => squareNumber(uci, 0) | squareNumber(uci, 2) << 6 | ' nbrq'.indexOf(uci[4] ?? ' ') << 12));
export function unpackMoves(text) {
  const moves = new Array(text.length);
  for (let i = 0; i < text.length; i++) { const code = text.charCodeAt(i); moves[i] = unpacked[code] ??= spelled(squareName(code) + squareName(code >> 6) + ' nbrq'[code >> 12].trim()); }
  return moves;
}

/** SAN without the = of a promotion and without check signs or annotations; castling may be written with zeros. */
function bareSan(text) {
  let san = text.includes('=') ? text.replace('=', '') : text;
  if (/[+#?!]$/.test(san)) san = san.replace(/[+#]?[?!]*$/, '');
  return san === '0-0' ? 'O-O' : san === '0-0-0' ? 'O-O-O' : san;
}
function fenError(fields) {
  if (fields.length !== 6) return 'must contain six space-delimited fields';
  const [board, turn, castling, enPassant, halfMoves, number] = fields, lines = board.split('/');
  if (!(parseInt(number, 10) > 0)) return 'move number must be a positive integer';
  if (!(parseInt(halfMoves, 10) >= 0)) return 'half move counter number must be a non-negative integer';
  if (!/^(-|[abcdefgh][36])$/.test(enPassant)) return 'en-passant square is invalid';
  if (/[^kKqQ-]/.test(castling)) return 'castling availability is invalid';
  if (!/^(w|b)$/.test(turn)) return 'side-to-move is invalid';
  if (lines.length !== 8) return "piece data does not contain 8 '/'-delimited rows";
  for (const line of lines) {
    let width = 0, afterNumber = false;
    for (const c of line) {
      const digit = c >= '0' && c <= '9';
      if (digit && afterNumber) return 'piece data is invalid (consecutive number)';
      if (!digit && !/^[prnbqkPRNBQK]$/.test(c)) return 'piece data is invalid (invalid piece)';
      width += digit ? Number(c) : 1; afterNumber = digit;
    }
    if (width !== 8) return 'piece data is invalid (too many squares in rank)';
  }
  if (enPassant[1] === (turn === 'w' ? '3' : '6')) return 'illegal en-passant square';
  for (const [colour, king] of [['white', 'K'], ['black', 'k']]) {
    const count = board.split(king).length - 1;
    if (count !== 1) return `${count ? 'too many' : 'missing'} ${colour} king${count ? 's' : ''}`;
  }
  return /p/i.test(lines[0] + lines[7]) ? 'some pawns are on the edge rows' : '';
}

export class Position {
  #board = new Int8Array(128); #rows = new Array(8); #kings = [0, 0];
  #colour = 0; #castling = 0; #enPassant = -1; #halfMoves = 0; #number = 1;

  constructor(fen = START) {
    let fields = fen.split(/\s+/);
    if (fields.length >= 2 && fields.length < 6) fields = [...fields, ...['-', '-', '0', '1'].slice(fields.length - 6)].join(' ').split(/\s+/);
    const error = fenError(fields);
    if (error) throw new Error(`Invalid FEN: ${error}`);
    const [board, turn, castling, enPassant, halfMoves, number] = fields;
    let square = 0;
    for (let i = 0; i < board.length; i++) {
      const c = board.charCodeAt(i);
      if (c === 47) square += 8;
      else if (c < 58) square += c - 48;
      else {
        const piece = LETTERS.indexOf(board[i]);
        if ((piece & 7) === KING) this.#kings[piece >> 3] = square;
        this.#board[square++] = piece;
      }
    }
    for (let i = 0; i < 4; i++) if (castling.includes('KQkq'[i])) this.#castling |= 1 << i;
    if (turn === 'b') this.#colour = BLACK;
    if (enPassant !== '-') this.#enPassant = squareAt(enPassant, 0);
    this.#halfMoves = parseInt(halfMoves, 10); this.#number = parseInt(number, 10);
    for (let row = 0; row < 8; row++) this.#writeRow(row);
  }

  turn() { return this.#colour ? 'b' : 'w'; }
  /** The piece on a square such as 'e4': {color, type}, or undefined. */
  get(square) { const piece = this.#board[squareAt(square, 0)]; return piece ? { color: piece & BLACK ? 'b' : 'w', type: KINDS[piece & 7] } : undefined; }
  isCheck() { return this.#attacked(this.#kings[this.#colour >> 3], this.#colour ^ BLACK); }
  /** The first four fields of the FEN: what makes two positions the same. */
  key() { return this.#rows.join('/') + `${this.#colour ? ' b ' : ' w '}${RIGHTS[this.#castling]} ${this.#canPassEn() ? NAMES[this.#enPassant] : '-'}`; }
  /** Pass the `key` when it is at hand already. */
  fen(key = this.key()) { return key + cached(clocks, this.#halfMoves * 8192 + this.#number, () => ` ${this.#halfMoves} ${this.#number}`); }
  /** Every legal move, or those from one square, as {from, to, promotion}. */
  moves(square) {
    return this.#pseudo(0, square ? squareAt(square, 0) : -1).filter(move => this.#legal(move))
      .map(move => ({ from: NAMES[fromOf(move)], to: NAMES[toOf(move)], promotion: promotionOf(move) ? KINDS[promotionOf(move)] : undefined }));
  }
  hasMoves() {
    // The king usually has a step, which saves looking at everything else.
    const king = this.#kings[this.#colour >> 3];
    return this.#pseudo(0, king).some(move => this.#legal(move)) || this.#pseudo().some(move => this.#legal(move));
  }
  /** Play a move given in UCI or SAN and return how it is written in both: {uci, san}. */
  move(text) {
    const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text), bare = uci ? '' : bareSan(text), exact = uci ? 0 : this.#strict(bare);
    const move = exact || (uci ? this.#byUci(text) : this.#lenient(bare));
    if (!move) throw new Error(`Invalid move: ${uci ? JSON.stringify({ from: text.slice(0, 2), to: text.slice(2, 4), promotion: text[4] }) : text}`);
    // A move found by its standard notation is spelled already, but for the = of a promotion.
    const san = exact && !promotionOf(exact) ? bare : this.#name(move);
    this.#play(move);
    return { uci: uciOf(move), san: spelled(this.isCheck() ? san + (this.hasMoves() ? '+' : '#') : san) };
  }

  /** Play a UCI move without spelling it out; false when it is not legal. */
  advance(uci) {
    const move = this.#byUci(uci);
    if (move) this.#play(move);
    return move !== 0;
  }

  #writeRow(row) {
    const board = this.#board, at = row << 4;
    let id = 0;
    for (let i = 0; i < 8; i++) id = id * 16 + board[at + i];
    this.#rows[row] = cached(rows, id, () => {
      let text = '', empty = 0;
      for (let i = 0; i < 8; i++) {
        const piece = board[at + i];
        if (!piece) { empty++; continue; }
        text += (empty || '') + LETTERS[piece]; empty = 0;
      }
      return text + (empty || '');
    });
  }
  /** Is a square attacked by the pieces of `colour`? Looks outwards from the square; off the board nothing stands. */
  #attacked(square, colour) {
    const board = this.#board, behind = square + (colour ? -16 : 16);
    if (board[behind - 1] === (colour | PAWN) || board[behind + 1] === (colour | PAWN)) return true;
    for (let i = 0; i < 8; i++) if (board[square + JUMPS[i]] === (colour | KNIGHT)) return true;
    for (let i = 0; i < 8; i++) {
      const step = ALL[i], slider = i & 1 ? ROOK : BISHOP; // ALL alternates between diagonals and straights
      let at = square + step;
      if (board[at] === (colour | KING)) return true;
      while (onBoard(at)) {
        const piece = board[at];
        if (piece) { if (piece === (colour | slider) || piece === (colour | QUEEN)) return true; break; }
        at += step;
      }
    }
    return false;
  }
  /** Would this pseudo-legal move leave the own king safe? Castling was checked when it was found. */
  #legal(move) {
    if (flagsOf(move) & (SHORT | LONG)) return true;
    const board = this.#board, from = fromOf(move), to = toOf(move), piece = board[from], taken = board[to];
    const passed = flagsOf(move) & EN_PASSANT ? to + (this.#colour ? -16 : 16) : to, pawn = board[passed];
    board[passed] = 0; board[from] = 0; board[to] = piece;
    const safe = !this.#attacked((piece & 7) === KING ? to : this.#kings[this.#colour >> 3], this.#colour ^ BLACK);
    board[to] = taken; board[passed] = pawn; board[from] = piece;
    return safe;
  }
  /** A FEN names the en-passant square only when a pawn can legally capture there. */
  #canPassEn() {
    const target = this.#enPassant;
    if (target < 0) return false;
    const beside = target + (this.#colour ? -16 : 16), pawn = this.#colour | PAWN;
    return [beside + 1, beside - 1].some(from => onBoard(from) && this.#board[from] === pawn && this.#legal(pack(from, target, EN_PASSANT)));
  }
  /** Pseudo-legal moves in the order of chess.js, optionally of one kind of piece or from one square. */
  #pseudo(kind = 0, only = -1) {
    const board = this.#board, us = this.#colour, forward = us ? 16 : -16, king = this.#kings[us >> 3], moves = [];
    const pawnMove = (from, to, flags) => {
      if (to >> 4 === 0 || to >> 4 === 7) for (let promotion = KNIGHT; promotion <= QUEEN; promotion++) moves.push(pack(from, to, flags, promotion));
      else moves.push(pack(from, to, flags));
    };
    for (let from = only < 0 ? 0 : only, last = only < 0 ? 119 : only; from <= last; from++) {
      if (!onBoard(from)) { from += 7; continue; }
      const piece = board[from], type = piece & 7;
      if (!piece || (piece & BLACK) !== us || kind && kind !== type) continue;
      if (type === PAWN) {
        const to = from + forward;
        if (!board[to]) { pawnMove(from, to, 0); if (from >> 4 === (us ? 1 : 6) && !board[to + forward]) moves.push(pack(from, to + forward, DOUBLE)); }
        for (const side of us ? [to + 1, to - 1] : [to - 1, to + 1]) {
          if (!onBoard(side)) continue;
          if (board[side] && (board[side] & BLACK) !== us) pawnMove(from, side, CAPTURE);
          else if (side === this.#enPassant) moves.push(pack(from, side, EN_PASSANT));
        }
        continue;
      }
      for (const step of REACH[type]) for (let to = from + step; onBoard(to); to += step) {
        if (board[to]) { if ((board[to] & BLACK) !== us) moves.push(pack(from, to, CAPTURE)); break; }
        moves.push(pack(from, to));
        if (type === KNIGHT || type === KING) break;
      }
    }
    if ((!kind || kind === KING) && (only < 0 || only === king)) for (const flag of [SHORT, LONG]) if (this.#canCastle(flag)) moves.push(pack(king, king + (flag === SHORT ? 2 : -2), flag));
    return moves;
  }
  #canCastle(flag) {
    const board = this.#board, us = this.#colour, king = us ? E8 : E1, step = flag === SHORT ? 1 : -1;
    return Boolean(this.#castling & (flag === SHORT ? 1 : 2) << (us ? 2 : 0)) && this.#kings[us >> 3] === king
      && !board[king + step] && !board[king + 2 * step] && (flag === SHORT || !board[king - 3])
      && [king, king + step, king + 2 * step].every(square => !this.#attacked(square, us ^ BLACK));
  }
  /** Squares of the pieces of one kind that may legally move to `to`. */
  #movers(kind, to) {
    const board = this.#board, piece = this.#colour | kind, flags = board[to] ? CAPTURE : 0, found = [];
    if (board[to] && (board[to] & BLACK) === this.#colour) return found;
    for (const step of REACH[kind]) {
      let from = to + step;
      if (kind !== KNIGHT && kind !== KING) while (onBoard(from) && !board[from]) from += step;
      if (board[from] === piece && this.#legal(pack(from, to, flags))) found.push(from);
    }
    return found;
  }
  /** What tells this mover apart from the others that could go to the same square. */
  #disambiguator(from, movers) {
    const others = movers.filter(square => square !== from);
    if (!others.length) return '';
    const sameRow = others.some(square => square >> 4 === from >> 4), sameFile = others.some(square => (square & 7) === (from & 7));
    return sameFile ? sameRow ? NAMES[from] : NAMES[from][1] : NAMES[from][0];
  }
  /** SAN without check or mate sign. */
  #name(move) {
    const flags = flagsOf(move), from = fromOf(move), to = toOf(move), kind = this.#board[from] & 7;
    if (flags & SHORT) return 'O-O';
    if (flags & LONG) return 'O-O-O';
    const takes = flags & (CAPTURE | EN_PASSANT) ? 'x' : '';
    if (kind === PAWN) return (takes && NAMES[from][0]) + takes + NAMES[to] + (promotionOf(move) ? '=' + LETTERS[promotionOf(move)] : '');
    return LETTERS[kind] + (kind === KING ? '' : this.#disambiguator(from, this.#movers(kind, to))) + takes + NAMES[to];
  }
  #byUci(text) {
    const from = squareAt(text, 0), to = squareAt(text, 2), piece = this.#board[from];
    if (!piece || (piece & BLACK) !== this.#colour) return 0;
    // As in chess.js, a promotion piece only matters for a promotion.
    return this.#pseudo(0, from).find(move => toOf(move) === to && (!promotionOf(move) || KINDS[promotionOf(move)] === text[4]) && this.#legal(move)) || 0;
  }
  /** A move in standard notation, found from its target square without listing the others. */
  #strict(san) {
    const us = this.#colour, board = this.#board;
    if (san[0] === 'O') { const flag = san === 'O-O' ? SHORT : san === 'O-O-O' ? LONG : 0, king = this.#kings[us >> 3]; return flag && this.#canCastle(flag) ? pack(king, king + (flag === SHORT ? 2 : -2), flag) : 0; }
    const kind = '.PNBRQK'.indexOf(san[0]);
    if (kind > PAWN) {
      const match = /^.([a-h]?[1-8]?)(x?)([a-h][1-8])$/.exec(san);
      if (!match) return 0;
      const to = squareAt(match[3], 0), movers = this.#movers(kind, to);
      if (Boolean(match[2]) !== Boolean(board[to])) return 0;
      const from = movers.find(square => this.#disambiguator(square, movers) === match[1]);
      return from === undefined ? 0 : pack(from, to, board[to] ? CAPTURE : 0);
    }
    const match = /^(?:([a-h])x)?([a-h][1-8])([NBRQ]?)$/.exec(san);
    if (!match) return 0;
    const to = squareAt(match[2], 0), promotion = match[3] ? LETTERS.indexOf(match[3]) : 0, back = us ? -16 : 16, last = to >> 4 === (us ? 7 : 0);
    if (Boolean(promotion) !== last) return 0;
    let from = to + back, flags = 0;
    if (match[1]) {
      from += match[1].charCodeAt(0) - 97 - (to & 7);
      if (Math.abs((from & 15) - (to & 7)) !== 1) return 0;
      if (board[to] && (board[to] & BLACK) !== us) flags = CAPTURE;
      else if (to === this.#enPassant) flags = EN_PASSANT;
      else return 0;
    } else if (board[to]) return 0;
    else if (!board[from] && to >> 4 === (us ? 3 : 4)) { from += back; flags = DOUBLE; }
    const move = pack(from, to, flags, promotion);
    return board[from] === (us | PAWN) && this.#legal(move) ? move : 0;
  }
  /** Notations chess.js also understands: Pe2-e4, Rc1c4, f7f8q, Nge7 without need, a missing x. */
  #lenient(san) {
    const [, piece, from, to, promotion] = /([pnbrqkPNBRQK])?([a-h][1-8])x?-?([a-h][1-8])([qrbnQRBN])?/.exec(san) || /([pnbrqkPNBRQK])?([a-h]?[1-8]?)x?-?([a-h][1-8])([qrbnQRBN])?/.exec(san) || [];
    if (!to) return 0;
    const first = san[0].toLowerCase(), kind = KINDS.indexOf(piece ? piece.toLowerCase() : /^[a-h]/.test(san) ? /[a-h]\d.*[a-h]\d/.test(san) ? '.' : 'p' : first === 'o' ? 'k' : first);
    if (kind < 0) return 0;
    for (const move of this.#pseudo(kind)) {
      if (!this.#legal(move)) continue;
      if (!from) { if (san === this.#name(move).replace('=', '').replace('x', '')) return move; continue; }
      const start = NAMES[fromOf(move)];
      if ((from === start || from.length === 1 && start.includes(from)) && to === NAMES[toOf(move)] && (!promotion || KINDS[promotionOf(move)] === promotion.toLowerCase())) return move;
    }
    return 0;
  }
  #play(move) {
    const board = this.#board, us = this.#colour, from = fromOf(move), to = toOf(move), flags = flagsOf(move), piece = board[from], pawn = (us ^ BLACK) | PAWN;
    board[to] = promotionOf(move) ? us | promotionOf(move) : piece; board[from] = 0;
    if (flags & EN_PASSANT) board[to + (us ? -16 : 16)] = 0;
    if (flags & SHORT) { board[to - 1] = board[to + 1]; board[to + 1] = 0; }
    if (flags & LONG) { board[to + 1] = board[to - 2]; board[to - 2] = 0; }
    const own = us ? 12 : 3;
    if ((piece & 7) === KING) { this.#kings[us >> 3] = to; this.#castling &= ~own; }
    this.#castling &= ~(HOME[from] & own | HOME[to] & ~own);
    this.#enPassant = flags & DOUBLE && (board[to - 1] === pawn || board[to + 1] === pawn) ? to + (us ? -16 : 16) : -1;
    this.#halfMoves = (piece & 7) === PAWN || flags & (CAPTURE | EN_PASSANT) ? 0 : this.#halfMoves + 1;
    if (us) this.#number++;
    this.#colour ^= BLACK;
    this.#writeRow(from >> 4);
    if (to >> 4 !== from >> 4) this.#writeRow(to >> 4);
  }
}
