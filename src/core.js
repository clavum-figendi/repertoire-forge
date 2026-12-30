import { Position, START, cached } from './position.js';

export const DEFAULT_SETTINGS = Object.freeze({ mistakeCp: 25, depth: 14, maxPly: 40, skipPlies: 0, theoryPlies: 16, minTheoryGames: 20, maxTheoryDrop: 0.05, trainSide: 'both', username: '' });
const LIMITS = { bytes: 20_000_000, tokens: 2_000_000, nodes: 200_000, lines: 100_000 };
const nodeCounts = new WeakMap(), names = new WeakMap();
export function positionKey(fen) { return fen.trim().split(/\s+/).slice(0, 4).join(' '); }
function emptyGraph(fen = START) { return { version: 1, root: new Position(fen).key(), nodes: {}, games: 0, warnings: [], lines: [] }; }
// A fork is an independent copy that shares its positions with the original until either side changes one:
// adding a few games to a large archive costs those games, not the archive. `owned` holds the positions a
// graph no longer shares; graphs that were never forked own everything.
const owned = new WeakMap();
export function forkGraph(graph) {
  const fork = { ...graph, nodes: { ...graph.nodes }, warnings: [...graph.warnings || []], ...(graph.lines && { lines: [...graph.lines] }) };
  owned.set(graph, new Set()); owned.set(fork, new Set());
  for (const kept of [nodeCounts, names]) if (kept.has(graph)) kept.set(fork, kept.get(graph));
  return fork;
}
/** The position `key` of the graph, ready to be changed; created from `fen` when it is new. */
function node(graph, fen, key = positionKey(fen)) {
  const mine = owned.get(graph);
  let at = graph.nodes[key];
  if (!at) {
    const count = nodeCounts.get(graph) ?? Object.keys(graph.nodes).length;
    if (count >= LIMITS.nodes) throw new Error('Position limit exceeded');
    graph.nodes[key] = at = { key, fen, visits: 0, edges: [] };
    nodeCounts.set(graph, count + 1); mine?.add(at);
  } else if (mine && !mine.has(at)) {
    graph.nodes[key] = at = { ...at, edges: at.edges.map(edge => ({ ...edge })) };
    mine.add(at);
  }
  return at;
}
// Most positions have a single continuation. Pushing would reserve room for sixteen more in each.
const append = (at, edge) => { at.edges = at.edges.length ? at.edges.concat(edge) : [edge]; return edge; };
const edgeOf = (at, uci) => { for (const edge of at.edges) if (edge.uci === uci) return edge; };
/** Where a position stands: {key, fen}. */
const place = position => { const key = position.key(); return { key, fen: position.fen(key) }; };
/** Play the next move and describe where it leads: {uci, san, key, fen}. */
function step(position, move) { const { uci, san } = position.move(move), key = position.key(); return { uci, san, key, fen: position.fen(key) }; }
/** Add the move that leads from one place to the next (see `step`). */
function link(graph, at, { uci, san, key, fen }, count) {
  const from = node(graph, at.fen, at.key), to = node(graph, fen, key);
  let edge = edgeOf(from, uci);
  if (!edge) edge = append(from, { uci, san, to: to.key, count });
  else edge.count += count;
  to.visits += count;
  return edge;
}
/** Add a move played by hand. */
function connect(graph, position, uci) { const edge = link(graph, place(position), step(position, uci), 0); edge.manual = true; return edge; }
const RESULTS = new Map([['1-0', 'white'], ['1/2-1/2', 'draws'], ['0-1', 'black']]);
// Written out per outcome: an edge built from parts takes half as much memory again, and archives have 200,000.
const FIRST_SEEN = {
  '': (uci, san, to) => ({ uci, san, to, count: 1 }), white: (uci, san, to) => ({ uci, san, to, count: 1, white: 1 }),
  draws: (uci, san, to) => ({ uci, san, to, count: 1, draws: 1 }), black: (uci, san, to) => ({ uci, san, to, count: 1, black: 1 }),
};
/** Enter the lines of one game. It counts once per position and move, however often it passes there; a result belongs to the moves played. */
function enter(graph, start, lines) {
  const counted = new Set(), visit = ({ key, fen }) => { const at = node(graph, fen, key); if (!counted.has(at)) { counted.add(at); at.visits++; } return at; };
  for (const { plies, result } of lines) {
    const outcome = RESULTS.get(result) ?? '';
    let from = visit(start);
    for (const ply of plies) {
      const to = visit(ply);
      let edge = edgeOf(from, ply.uci);
      if (!edge) { edge = append(from, FIRST_SEEN[outcome](ply.uci, ply.san, to.key)); counted.add(edge); }
      else if (!counted.has(edge)) { edge.count++; for (const k of RESULTS.values()) edge[k] = (edge[k] || 0) + (k === outcome ? 1 : 0); counted.add(edge); }
      from = to;
    }
  }
}
/**
 * The positions of imported games, built again from their lines alone. Yields after every game, so that a
 * large archive can be rebuilt in turns.
 */
export function* positionsOf({ root, lines }) {
  const graph = { nodes: {} }, begin = line => new Position(line.fen ?? `${line.root ?? root} 0 1`);
  /** What a line played; stored lines are legal, a damaged one counts up to where it breaks. */
  const replay = line => {
    const position = begin(line), plies = [];
    try { for (const uci of line.moves) plies.push(step(position, uci)); } catch { /* the rest cannot be played */ }
    return { plies, result: line.result };
  };
  for (let i = 0; i < lines.length; yield) {
    const line = lines[i++], start = begin(line);
    if (line.manual) {
      // Played by hand: it only adds what no game has shown before.
      for (const uci of line.moves) if (edgeOf(node(graph, start.fen()), uci)) start.advance(uci); else connect(graph, start, uci);
      continue;
    }
    const played = [replay(line)];
    while (line.game !== undefined && lines[i]?.game === line.game && !lines[i].manual) played.push(replay(lines[i++]));
    enter(graph, place(start), played);
  }
  if (!graph.nodes[root]) node(graph, START);
  return graph.nodes;
}
/** A movetext token without its move number and annotation; empty when it is not a move. */
function notation(token) {
  if (token.charCodeAt(0) < 65) token = token.replace(/^\d+\.(?:\.\.)?/, '');
  if (/[!?]$/.test(token)) token = token.replace(/[!?]+$/, '');
  return token.charCodeAt(0) >= 65 || !/^$|^\.+$|^\$\d+$|^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(token) ? token : '';
}
/** Every line of a game, the moves played first. A ply holds its move and the position it leads to: {uci, san, key, fen}. */
function readGame(tokens, headers) {
  const fen = headers.FEN || START, lines = [], stack = [];
  let position = new Position(fen), plies = [];
  const start = place(position);
  for (const token of tokens) {
    if (token === '(') {
      if (!plies.length) throw new Error('Variation without preceding move');
      stack.push({ position, plies }); plies = plies.slice(0, -1); position = new Position(plies.at(-1)?.fen ?? fen);
    } else if (token === ')') {
      if (!stack.length) throw new Error('Unmatched variation close');
      lines.push(plies); ({ position, plies } = stack.pop());
    } else {
      const text = notation(token);
      if (!text) continue;
      plies.push(step(position, text));
      if (plies.length > 2048) throw new Error('Game ply limit exceeded');
    }
  }
  if (stack.length) throw new Error('Unclosed variation');
  return { start, lines: [plies, ...lines].filter(line => line.length) };
}
const SPACE = /\s/, WORD_END = /[\s(){};]/;
// Consume each character once. A failed header must not restart a greedy
// header expression at every later '[' in an attacker-controlled suffix.
function tokenizePgn(text) {
  const tokens=[],length=text.length;
  for(let i=0;i<length;) {
    const start=i,code=text.charCodeAt(i++);
    if(code<=32||code>126){if(SPACE.test(text[start]))continue;}
    if(code===91) {
      let quoted=false,closed=false;
      while(i<length) {
        const character=text.charCodeAt(i++);
        if(quoted&&character===92){i++;continue;}
        if(character===34)quoted=!quoted;
        else if(character===93&&!quoted){closed=true;break;}
      }
      if(!closed)throw new Error('Unclosed PGN header');
    }else if(code===123) {
      const end=text.indexOf('}',i);
      if(end<0)throw new Error('Unclosed PGN comment');
      i=end+1;
    }else if(code===59) {
      const end=text.indexOf('\n',i);i=end<0?length:end;
    }else if(code===125)throw new Error('Unexpected PGN comment close');
    else if(code!==40&&code!==41)for(;i<length;i++) {
      // Letters, digits and most signs of a move need no closer look.
      const next=text.charCodeAt(i);
      if((next<43||next===59||next>122)&&WORD_END.test(text[i]))break;
    }
    tokens.push(text.slice(start,i));
    if(tokens.length>LIMITS.tokens)throw new Error('PGN token limit exceeded');
  }
  return tokens;
}
/** Read a tag pair into `headers`; false when the token is not one. */
function header(token, headers) {
  if (token[0] !== '[') return false;
  const match = token.match(/^\[(\w+)\s+"((?:\\.|[^"\\])*)"\]$/);
  if (match) headers[match[1]] = match[2].replace(/\\(["\\])/g, '$1');
  return true;
}
const archiveIds = new WeakMap(), idsOf = graph => cached(archiveIds, graph, () => new Set(graph.lines.map(line => line.gameId).filter(Boolean)));
/** One copy of each name, opening and result per graph. Detached from the PGN it was cut from, which could not be freed otherwise. */
function namesOf(graph) {
  const known = cached(names, graph, () => new Map());
  return text => cached(known, text, () => (' ' + text).slice(1));
}
function canonicalGameId(site) {
  const lichess=/^https:\/\/lichess\.org\/(?:game\/)?([a-zA-Z0-9]{8})(?:\/(?:white|black))?$/.exec(site||'');
  if(lichess)return `https://lichess.org/${lichess[1]}`;
  const chesscom=/^https:\/\/(?:www\.)?chess\.com\/game\/(live|daily)\/(\d+)$/.exec(site||'');
  return chesscom ? `https://www.chess.com/game/${chesscom[1]}/${chesscom[2]}` : undefined;
}
/** Would these downloaded games add anything? Told from their links, before a single move is read. */
export function bringsGames(graph, text) { return [...text.matchAll(/^\[Site "([^"]*)"\]/gm)].some(([, site]) => !idsOf(graph).has(canonicalGameId(site))); }
export function importPgn(text, existingGraph, {deduplicate=false, maxStoredPlies=2048, mutate=false, strict=false} = {}) {
  if (typeof text !== 'string' || text.length > LIMITS.bytes) throw new Error('PGN input exceeds 20 MB limit');
  const graph = existingGraph ? (mutate ? existingGraph : forkGraph(existingGraph)) : emptyGraph(), named = namesOf(graph);
  graph.lines ||= [];
  const ids = deduplicate ? idsOf(graph) : undefined;
  const tokens = tokenizePgn(text.replace(/^\uFEFF/, ''));
  if (tokens.length > LIMITS.tokens) throw new Error('PGN token limit exceeded');
  let headers = {}, moves = [], gameNumber = 0, variationDepth = 0, importWork = 0;
  function flush() {
    if (!moves.length) return;
    gameNumber++;
    try {
      const gameId = canonicalGameId(headers.Link)||canonicalGameId(headers.Site);
      if(gameId && ids?.has(gameId)){moves=[];headers={};variationDepth=0;return;}
      const { start, lines } = readGame(moves, headers), fen = headers.FEN || START, root = named(start.key), work = lines.reduce((sum,plies)=>sum+Math.min(plies.length,maxStoredPlies),0);
      if (graph.lines.length + lines.length > LIMITS.lines) throw new Error('Line limit exceeded');
      importWork += work;
      if (importWork > 1_000_000) throw new Error('PGN expanded work limit exceeded');
      // Everything that can fail comes before the first change, so a game is added whole or not at all.
      const count = nodeCounts.get(graph) ?? Object.keys(graph.nodes).length;
      if (count + work >= LIMITS.nodes && count + new Set(lines.flatMap(plies=>[start,...plies.slice(0,maxStoredPlies)]).map(ply=>ply.key).filter(key=>!graph.nodes[key])).size > LIMITS.nodes) throw new Error('Position limit exceeded');
      const played = lines.map((plies, index) => ({ plies: plies.slice(0, maxStoredPlies), result: index ? '*' : headers.Result || moves.findLast(token=>RESULTS.has(token)) || '*' }));
      enter(graph, start, played);
      for (const { plies, result } of played) {
        graph.lines.push({ root, fen: named(fen), moves: plies.map(ply=>ply.uci), opening: named((headers.Opening || '').slice(0, 250)), variation: named((headers.Variation || '').slice(0, 250)), eco: /^[A-E][0-9]{2}$/.test(headers.ECO || '') ? named(headers.ECO) : '', white: named(headers.White || ''), black: named(headers.Black || ''), result: named(result), game: graph.games, ...(gameId?{gameId}:{}) });
      }
      if(gameId)ids?.add(gameId);
      if (!graph.games && lines.length) graph.root = root;
      graph.games++;
    } catch (error) { if(strict)throw error;graph.warnings.push(`Game ${gameNumber}: ${error.message}`); }
    moves = []; headers = {}; variationDepth = 0;
  }
  for (const token of tokens) {
    if (token.startsWith('{') || token.startsWith(';')) continue;
    if (token.startsWith('[')) {
      if (moves.length) flush();
      header(token, headers);
    } else {
      moves.push(token);
      if (token === '(') variationDepth++;
      if (token === ')') variationDepth--;
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token) && variationDepth === 0) flush();
    }
  }
  flush();
  if (!graph.nodes[graph.root]) node(graph, START);
  return graph;
}

/** Headers and number of half-moves of a single game; throws when the PGN cannot be read or played. */
export function inspectPgn(text) {
  const headers = {}, tokens = tokenizePgn(text.replace(/^\uFEFF/, '')).filter(token => !/^[{;]/.test(token) && !header(token, headers));
  return { headers, plies: readGame(tokens, headers).lines[0]?.length ?? 0 };
}

/** Let taps and painting go first during long work. A timer would add 4 ms to every turn, and a second in a hidden tab. */
export const pause = () => globalThis.scheduler?.yield ? scheduler.yield() : new Promise(resolve => setTimeout(resolve, 0));
function abort(signal) {
  if (signal?.aborted) throw new DOMException('Backsolve cancelled', 'AbortError');
}
async function interruptible(operation, signal) {
  abort(signal);
  let timer, listener;
  const boundary = new Promise((_, reject) => {
    listener = () => reject(new DOMException('Backsolve cancelled', 'AbortError'));
    signal?.addEventListener('abort', listener, {once:true});
    timer = setTimeout(() => reject(new Error('Analysis/theory request timed out after 120 seconds')),120000);
  });
  try { return await Promise.race([Promise.resolve().then(operation),boundary]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort',listener); }
}
function bounded(value, fallback, min, max) {
  return Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
}
function settingsFor(settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  s.maxPly = Math.floor(bounded(s.maxPly, 40, 1, 512));
  s.depth = Math.floor(bounded(s.depth, 14, 1, 64));
  s.mistakeCp = bounded(s.mistakeCp, 25, 0, 100000);
  s.skipPlies = Math.floor(bounded(s.skipPlies, 0, 0, 512));
  s.theoryPlies = Math.floor(bounded(s.theoryPlies, 16, 0, 512));
  s.minTheoryGames = bounded(s.minTheoryGames, 20, 1, 1e9);
  s.maxTheoryDrop = bounded(s.maxTheoryDrop, 0.05, 0, 1);
  if (!['both', 'white', 'black'].includes(s.trainSide)) throw new Error('Invalid training side');
  return s;
}
function score(evaluation) {
  if (Number.isFinite(evaluation.mate)) {
    if (evaluation.mate === 0) return -1e9;
    return Math.sign(evaluation.mate) * (1e9 - Math.min(Math.abs(evaluation.mate), 10000) * 1000);
  }
  return evaluation.scoreCp;
}
function allowedSide(line, turn, settings) {
  if (settings.trainSide !== 'both' && settings.trainSide[0] !== turn) return false;
  const user = settings.username.trim().toLowerCase();
  return !user || (turn === 'w' ? line.white : line.black)?.toLowerCase() === user;
}
/** The lines of a graph; those of early versions, which kept none, are read off its moves. */
export function sourceLines(graph, maxPly = 512) {
  if (graph.lines) return graph.lines;
  const lines = [];
  function walk(key, moves, visited, fen) {
    if (lines.length >= 10000) throw new Error('Traversal line limit exceeded');
    const edges = graph.nodes[key]?.edges || [];
    if (!edges.length || visited.has(key) || moves.length >= maxPly) { lines.push({root:graph.root, fen, moves}); return; }
    const next = new Set(visited); next.add(key);
    for (const edge of edges) walk(edge.to, [...moves, edge.uci], next, fen);
  }
  walk(graph.root, [], new Set(), graph.nodes[graph.root].fen);
  return lines;
}
/** Does the reference vouch for this move? `mine`: it is a move of the reader's, not of an opponent. */
function vouched(data, uci, turn, settings, mine) {
  const total = entry => entry.white + entry.draws + entry.black;
  if (!data || !Array.isArray(data.moves) || !['white','draws','black'].every(k => Number.isFinite(data[k]) && data[k] >= 0)) throw new Error('Invalid theory response');
  const candidate = data.moves.find(m => m.uci === uci);
  if (!candidate || !['white','draws','black'].every(k=>Number.isFinite(candidate[k]) && candidate[k]>=0)) return false;
  // Few books come with results. Where yours has too little to compare, it is enough that you put your move there.
  if (data.book && mine && total(data) < settings.minTheoryGames) return true;
  if (total(data) < settings.minTheoryGames || total(candidate) < settings.minTheoryGames) return false;
  const expected = entry => (entry[turn === 'w' ? 'white' : 'black'] + entry.draws / 2) / total(entry);
  return expected(data) - expected(candidate) <= settings.maxTheoryDrop;
}
function isUserSide(line, turn, settings) {
  const user = settings.username.trim().toLowerCase();
  if (!user) return null;
  return (turn === 'w' ? line.white : line.black)?.toLowerCase() === user;
}
/** Raised inside backsolve when a line has to wait: the budget is spent, or the reference has not been heard. */
const PAUSED = Symbol('line has to wait');
/**
 * Grow a repertoire from game lines. Each line is followed until its first mistake (by either
 * side); the mistake and its best reply are kept, later moves are pruned.
 * Cards (positions where the trained side is to move) answer with the move *you* played when it
 * was sound (most frequent first), the engine's move when you erred ('fix'), and the punishing
 * move after an opponent's mistake ('punish'). A line added by hand is no game: nothing in it is
 * counted but the move it was added for, which goes before the moves you played if it is sound.
 * `cache`/`theoryCache` (plain objects) persist analysis between runs so a growing archive only
 * analyses new positions.
 *
 * In the first `settings.theoryPlies` plies an opening reference has a say. What it is known to vouch for
 * (`theoryCache`, or `theory`, one that is at hand) is accepted without the engine. One that takes time to
 * answer is asked only about moves the engine rejects: `ask(fen)` is told where that happens, and the line
 * waits for a later run that finds the answer in `theoryCache`.
 *
 * `budget` caps the positions newly evaluated in one run (cached ones are free). A line that has to wait
 * is kept as far as it was judged and counted in `stats.pending`; a later run finishes it from the
 * caches. `settings.skipPlies` opening plies are accepted unjudged. `annotate: false` leaves the verdicts
 * in the caches only, instead of repeating them in the graph.
 */
export async function backsolve(input, { settings = {}, evaluate, theory, ask, onProgress, onCacheChange, signal, cache: stored = {}, theoryCache: storedTheory = {}, budget = 50000, annotate = true } = {}) {
  const s = settingsFor(settings);
  if (typeof evaluate !== 'function') throw new Error('A real engine evaluator is required');
  abort(signal);
  const lines = sourceLines(input, s.maxPly);
  const output = emptyGraph(lines.find(line => line.fen && (line.root || input.root) === input.root)?.fen ?? input.nodes[input.root]?.fen);
  output.games = input.games; output.warnings = [...(input.warnings || [])];
  const cache = new Map(), positions = new Map(), mistakes = new Map();
  const stats = { analyzed: 0, reused: 0, theorySkipped: 0, skipped: 0, pending: 0, mistakes: 0, yourMistakes: 0, opponentMistakes: 0, punished: 0, missed: 0, lines: 0, cards: 0, truncated: 0 };
  let work = 0, additions = 0;
  async function analyze({ key, fen }) {
    abort(signal);
    if (!cache.has(key)) {
      const old = stored[key];
      let value;
      if (old && old.source === 'stockfish' && old.depth >= s.depth && (Number.isFinite(old.scoreCp) || Number.isFinite(old.mate))) { value = old; stats.reused++; }
      else if (stats.analyzed >= budget) throw PAUSED;
      else { value = await interruptible(() => evaluate(fen, s), signal); abort(signal); stats.analyzed++; }
      if (!value || value.source !== 'stockfish' || (!Number.isFinite(value.scoreCp) && !Number.isFinite(value.mate))) throw new Error('Invalid Stockfish evaluation');
      const board = new Position(fen);
      if (board.hasMoves()) {
        if (!value.bestMove || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value.bestMove)) throw new Error('Engine omitted a legal UCI best move');
        board.move(value.bestMove);
      }
      cache.set(key, value);
      if (value !== old) {
        stored[key] = value;
        onCacheChange?.();
      }
    }
    const evaluation = cache.get(key);
    if (annotate) node(output, fen, key).analysis = evaluation;
    return evaluation;
  }
  const position = ({ key, fen }) => cached(positions, key, () => ({ key, fen, plays: new Map(), best: null, punish: false, seen: 0 }));
  for (const line of lines) {
    abort(signal);
    const chess = new Position(line.fen || input.nodes[line.root || input.root].fen);
    const resultLine = {...line, moves:[]}, seen = new Set(), games = line.manual ? 0 : 1;
    const theirs = side => [allowedSide(line, side, s), isUserSide(line, side, s)], sides = { w: theirs('w'), b: theirs('b') };
    for (const k of ['mistakePly', 'mistakeBy', 'mistakeLoss', 'punished', 'pending']) delete resultLine[k];
    let at = place(chess);
    node(output, at.fen, at.key).visits += games;
    try { for (const uci of line.moves.slice(0,s.maxPly)) {
      abort(signal);
      if (++work % 128 === 0) { await pause(); abort(signal); }
      const from = at, { key, fen } = at, ply = resultLine.moves.length, turn = chess.turn();
      const play = () => { link(output, from, at = step(chess, uci), games); return at.uci; };
      if (seen.has(key)) { stats.truncated++; break; }
      seen.add(key);
      const [trained, mine] = sides[turn], added = line.manual && ply === line.moves.length - 1;
      const record = (uci, ok, extra) => {
        const p = position(from), entry = cached(p.plays, uci, () => ({ uci, count: 0, added: 0, ok: true }));
        p.seen += games; entry.count += games; entry.ok &&= ok;
        if (added) entry.added = ++additions;
        Object.assign(entry, extra);
      };
      if (ply < s.skipPlies) {
        resultLine.moves.push(play()); stats.skipped++;
        if (trained) record(uci, true);
        continue;
      }
      const opening = ply < s.theoryPlies;
      let known = opening && storedTheory[key];
      if (opening && theory && !known) {
        known = storedTheory[key] = await interruptible(() => theory(fen), signal); abort(signal);
        onCacheChange?.();
      }
      if (opening && (theory || known)) {
        const skip = vouched(known, uci, turn, s, mine !== false);
        if (annotate) node(output, fen, key).theory = known;
        if (skip) { const played = play(); resultLine.moves.push(played); stats.theorySkipped++; if (trained) record(played, true, { theory: true }); continue; }
      }
      const parent = await analyze(from), played = play(), child = await analyze(at);
      const loss = score(parent) + score(child);
      const mistake = played !== parent.bestMove && loss > s.mistakeCp;
      if (mistake && opening && ask && !known) { ask(fen); throw PAUSED; }
      resultLine.moves.push(played);
      if (trained) { position(from).best = parent.bestMove; record(played, !mistake, mistake && { loss }); }
      if (mistake) {
        const you = mine ?? trained, count = added ? 1 : games;
        stats.mistakes += count; stats[you ? 'yourMistakes' : 'opponentMistakes'] += count;
        Object.assign(resultLine, { mistakePly: ply, mistakeBy: you ? 'you' : 'opponent', mistakeLoss: Math.round(Math.min(loss, 100000)) });
        const id = key + ':' + played;
        const m = mistakes.get(id) || { id, key, fen, uci: played, san: at.san, best: parent.bestMove, bestSan: sanOf(fen, parent.bestMove), loss: Math.round(Math.min(loss, 100000)), by: you ? 'you' : 'opponent', count: 0, punished: 0, missed: 0, games: [] };
        m.count += count; if (line.gameId && m.games.length < 20) m.games.push(line.gameId);
        mistakes.set(id, m);
        if (child.bestMove && chess.hasMoves()) {
          const [replyTrained] = sides[chess.turn()], reply = step(chess, child.bestMove);
          m.reply ||= reply.uci; m.replySan ||= reply.san;
          link(output, at, reply, games).refutation = true;
          resultLine.moves.push(reply.uci);
          if (replyTrained) { const p = position(at); p.best = child.bestMove; p.punish = p.punish || !you; p.seen += games; }
          // Did the player actually punish it? Judge the real reply against the best one.
          const actual = line.moves[ply + 1];
          if (!you && actual && replyTrained && games) {
            const board = new Position(at.fen);
            const ok = actual === child.bestMove || board.advance(actual) && score(child) + score(await analyze(place(board))) <= s.mistakeCp;
            m[ok ? 'punished' : 'missed']++; stats[ok ? 'punished' : 'missed']++;
            resultLine.punished = ok;
          }
        }
        break;
      }
    } } catch (e) {
      // The line is kept up to its last judged move, and a later run finishes it.
      if (e !== PAUSED) throw e;
      resultLine.pending = true; stats.pending++;
    }
    if (line.moves.length > s.maxPly) stats.truncated++;
    // A line added by hand is there for its last move. Cut before it, it would pass another move off as the added one.
    if (!line.manual || resultLine.mistakePly !== undefined || resultLine.moves.length >= line.moves.length) output.lines.push(resultLine);
    stats.lines++;
    onProgress?.({...stats});
  }
  // Position identity is global; lines are the authoritative path provenance.
  // Consumers must traverse lines, not recombine edges, after pruning.
  const cards = [];
  for (const p of positions.values()) {
    const sound = [...p.plays.values()].filter(x => x.ok).sort((a, b) => b.added - a.added || b.count - a.count || (a.uci < b.uci ? -1 : 1));
    const errors = [...p.plays.values()].filter(x => !x.ok).sort((a, b) => b.count - a.count);
    let uci, source, kind;
    if (p.punish && p.best) { uci = p.best; source = 'stockfish'; kind = 'punish'; }
    else if (sound.length) { uci = sound[0].uci; source = sound[0].added ? 'added' : sound[0].theory ? 'theory' : 'your games'; kind = 'move'; }
    else if (p.best) { uci = p.best; source = 'stockfish'; kind = 'fix'; }
    else continue;
    const m = new Position(p.fen).move(uci);
    const card = { id: p.key, fen: p.fen, uci: m.uci, san: m.san, source, kind, seen: p.seen, due: Date.now(), interval: 0, repetitions: 0, ease: 2.5, lapses: 0 };
    if (errors.length && kind !== 'move') { card.played = errors[0].uci; card.playedSan = sanOf(p.fen, errors[0].uci); card.loss = Math.round(Math.min(errors[0].loss ?? 0, 100000)); }
    cards.push(card);
  }
  stats.cards = cards.length;
  onProgress?.({...stats});
  abort(signal);
  return {graph:output, cards, stats, mistakes:[...mistakes.values()].sort((a, b) => b.count * Math.min(b.loss, 1000) - a.count * Math.min(a.loss, 1000))};
}
/** How a UCI move is written in SAN; the UCI text itself when it cannot be played. */
export function sanOf(fen, uci) { try { return new Position(fen).move(uci).san; } catch { return uci; } }

export function reviewCard(card, grade, now = Date.now()) {
  if (!['again','hard','good','easy'].includes(grade)) throw new Error('Invalid review grade');
  if (!Number.isFinite(now)) throw new Error('Invalid review timestamp');
  const next = {...card};
  const interval = bounded(card.interval, 0, 0, 36500), ease = bounded(card.ease, 2.5, 1.3, 4);
  next.repetitions = Math.max(0, card.repetitions || 0) + 1;
  next.lapses = Math.max(0, card.lapses || 0);
  if (grade === 'again') {
    next.interval = 1 / 144; next.repetitions = 0; next.lapses++; next.ease = Math.max(1.3, ease - 0.2);
  } else if (grade === 'hard') {
    next.interval = Math.max(0.5, interval * 1.2); next.ease = Math.max(1.3, ease - 0.15);
  } else if (grade === 'good') {
    next.interval = interval < 1 ? 1 : interval < 3 ? 3 : interval * ease; next.ease = ease;
  } else {
    next.interval = Math.max(4, interval * ease * 1.3); next.ease = Math.min(4, ease + 0.15);
  }
  next.interval = Math.min(36500, next.interval);
  next.due = now + next.interval * 86400000;
  return next;
}
/** Walk a line through graph edges (no move generation); calls visit(key, index) before each move and at the end. */
function walkLine(graph, line, visit) {
  let key = line.root || graph.root;
  for (let i = 0; ; i++) {
    if (visit(key, i) === false || i >= line.moves.length) return;
    const edge = graph.nodes[key]?.edges.find(e => e.uci === line.moves[i]);
    if (!edge) return;
    key = edge.to;
  }
}
// A hand-added line is a path, not a game: it must not inherit a game's identity or verdicts.
const pathOnly = ({ mistakePly, mistakeBy, mistakeLoss, punished, game, gameId, result, count, ...line }) => line;
const lineId = line => (line.root || '') + '|' + line.moves.join(' ');
export function addMove(input, key, uci) {
  if (typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error('Manual move must be UCI');
  if (!input.nodes[key]) throw new Error('Unknown position');
  const graph = forkGraph(input), edge = connect(graph, new Position(input.nodes[key].fen), uci);
  const lines = sourceLines(input, 512), existing = new Set(lines.map(lineId)), additions = new Map();
  let reached = false;
  for (const line of lines) walkLine(input, line, (at, i) => {
    if (at !== key) return true;
    reached = true;
    const added = { ...pathOnly(line), root: line.root || input.root, moves: [...line.moves.slice(0, i), edge.uci], manual: true }, id = lineId(added);
    if (!existing.has(id) && !additions.has(id)) additions.set(id, added);
    return false;
  });
  if (!reached && !existing.has(lineId({ root: key, moves: [edge.uci] }))) additions.set('', { root: key, fen: input.nodes[key].fen, moves: [edge.uci], manual: true });
  graph.lines = [...lines, ...additions.values()];
  return graph;
}
/**
 * Undo a hand-added move: drops every hand-added line that plays `uci` from `key` (and anything
 * added after it) and the edge itself once no remaining line uses it. Moves from games are kept.
 */
export function removeMove(input, key, uci) {
  if (!input.nodes[key]?.edges.some(e => e.uci === uci)) throw new Error('Unknown move');
  const graph = forkGraph(input);
  let used = false, removed = 0;
  const through = line => { let hit = false; walkLine(input, line, (at, i) => !(hit = at === key && line.moves[i] === uci)); return hit; };
  graph.lines = (graph.lines || []).filter(line => {
    if (!through(line)) return true;
    if (line.manual) { removed++; return false; }
    return used = true;
  });
  if (!removed) throw new Error('Only moves you added can be removed');
  const at = node(graph, input.nodes[key].fen, key);
  if (used) delete edgeOf(at, uci).manual;
  else at.edges = at.edges.filter(e => e.uci !== uci || e.count > 0);
  return graph;
}
const pgnText = value => String(value ?? '').replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ');
// Move numbers stay glued to their move ('\u00a0' until wrapped).
const wrap = (text, width = 80) => text.split(' ').reduce((rows, word) => { const last = rows.length - 1; if (rows[last] && rows[last].length + word.length + 1 > width) rows.push(word); else rows[last] += (rows[last] ? ' ' : '') + word; return rows; }, ['']).join('\n').replaceAll('\u00a0', ' ');
/**
 * Render move sequences as PGN. Lines sharing a start position fold into one game with nested
 * variations (layout 'tree', first line = main line) or become one game each (layout 'lines').
 * `headers(fen)` supplies extra tags; `comment(key, uci)` may return a text to attach to a move.
 */
export function linesToPgn(lines, { graph, layout = 'tree', headers = () => ({}), comment } = {}) {
  // Each trie entry keeps the move's SAN and the position it leads to. Both are read off the graph when it
  // knows the move, so a large tree is written without generating a single move; unknown moves are played out.
  const groups = new Map();
  let work = 0;
  for (const line of lines) {
    const fen = line.fen || graph?.nodes[line.root || graph.root]?.fen || START;
    let trie = groups.get(fen);
    if (!trie) groups.set(fen, trie = new Map());
    let key = positionKey(fen), at = fen;
    const seen = new Set();
    for (const uci of line.moves.slice(0,512)) {
      if (++work > 2000000) throw new Error('Export work limit exceeded');
      if (seen.has(key)) break;
      seen.add(key);
      let twig = trie.get(uci);
      if (!twig) {
        const edge = graph?.nodes[key]?.edges.find(e => e.uci === uci);
        if (edge && graph.nodes[edge.to]) trie.set(uci, twig = { san: edge.san, key: edge.to, next: new Map() });
        else {
          const position = new Position(at), m = position.move(uci);
          twig = trie.get(m.uci);
          if (!twig) trie.set(m.uci, twig = { san: m.san, key: position.key(), fen: position.fen(), next: new Map() });
        }
      }
      key = twig.key; at = twig.fen ?? graph.nodes[key].fen; trie = twig.next;
    }
  }
  const text = (twig, uci, key, white, number, lead) => {
    const note = comment?.(key, uci);
    return { text: (white ? number + '. ' : lead ? number + '... ' : '') + twig.san + (note ? ` {${String(note).replace(/[{}]/g, '')}}` : ''), noted: Boolean(note) };
  };
  // Iterative on the main line (depth = nesting of variations only), so long lines cannot overflow the stack.
  function render(trie, key, white, number, first = true) {
    const parts = [];
    while (trie.size) {
      const [[uci, twig], ...rest] = trie, main = text(twig, uci, key, white, number, first);
      parts.push(main.text, ...rest.map(([other, alt]) => { const b = text(alt, other, key, white, number, true), more = render(alt.next, alt.key, !white, white ? number : number + 1, b.noted); return `(${b.text}${more ? ' ' + more : ''})`; }));
      first = rest.length > 0 || main.noted; key = twig.key; trie = twig.next;
      if (!white) number++;
      white = !white;
    }
    return parts.join(' ');
  }
  function paths(trie, prefix = [], out = []) {
    if (!trie.size && prefix.length) out.push(prefix);
    for (const entry of trie) paths(entry[1].next, [...prefix, entry], out);
    return out;
  }
  const game = (fen, trie, extra = {}) => {
    const tags = { Event: 'Repertoire Forge', ...headers(fen), ...extra, Result: '*', ...(fen === START ? {} : { SetUp: '1', FEN: fen }) }, fields = fen.split(' ');
    return `${Object.entries(tags).map(([k, v]) => `[${k} "${pgnText(v)}"]`).join('\n')}\n\n${wrap(`${render(trie, positionKey(fen), fields[1] === 'w', Number(fields[5]) || 1)} *`.trim())}`;
  };
  return [...groups].flatMap(([fen, trie]) => layout === 'lines'
    ? paths(trie).map((moves, i) => game(fen, moves.reduceRight((tail, [uci, twig]) => new Map([[uci, { ...twig, next: tail }]]), new Map()), { Round: String(i + 1) }))
    : [game(fen, trie)]).join('\n\n');
}
export function exportPgn(graph, options) { return linesToPgn(sourceLines(graph,512), { graph, ...options }); }
