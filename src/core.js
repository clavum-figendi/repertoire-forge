import { Chess } from 'chess.js';

export const DEFAULT_SETTINGS = Object.freeze({ mistakeCp: 25, depth: 14, maxPly: 40, skipPlies: 0, theoryPlies: 16, minTheoryGames: 20, maxTheoryDrop: 0.05, trainSide: 'both', username: '' });
const START = new Chess().fen();
const LIMITS = { bytes: 20_000_000, tokens: 2_000_000, nodes: 200_000, lines: 100_000 };
const nodeCounts = new WeakMap();
export function positionKey(fen) { return fen.trim().split(/\s+/).slice(0, 4).join(' '); }
function emptyGraph(fen = START) { return { version: 1, root: positionKey(fen), nodes: {}, games: 0, warnings: [], lines: [] }; }
function node(graph, fen) {
  const key = positionKey(fen);
  if (!graph.nodes[key]) {
    const count = nodeCounts.get(graph) ?? Object.keys(graph.nodes).length;
    if (count >= LIMITS.nodes) throw new Error('Position limit exceeded');
    graph.nodes[key] = { key, fen, visits: 0, edges: [] };
    nodeCounts.set(graph,count + 1);
  }
  return graph.nodes[key];
}
function move(chess, uci) { return chess.move(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) ? { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] } : uci); }
function uciOf(m) { return m.from + m.to + (m.promotion || ''); }
function connect(graph, chess, token, count = 0, manual = false) {
  const from = node(graph, chess.fen());
  const m = move(chess, token);
  const to = node(graph, chess.fen());
  let edge = from.edges.find(e => e.uci === uciOf(m));
  if (!edge) { edge = { uci: uciOf(m), san: m.san, to: to.key, count }; from.edges.push(edge); }
  else edge.count += count;
  if (manual) edge.manual = true;
  return edge;
}
function parseGame(tokens, headers) {
  const fen = headers.FEN || START;
  let chess = new Chess(fen), path = [], stack = [], lines = [];
  for (let token of tokens) {
    if (token === '(') {
      if (!path.length) throw new Error('Variation without preceding move');
      stack.push({ chess, path }); path = path.slice(0, -1); chess = new Chess(fen);
      for (const uci of path) move(chess, uci);
    } else if (token === ')') {
      if (!stack.length) throw new Error('Unmatched variation close');
      lines.push(path); ({ chess, path } = stack.pop());
    } else {
      token = token.replace(/^\d+\.(?:\.\.)?/, '').replace(/[!?]+$/g, '');
      if (!token || /^\.+$|^\$\d+$|^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(token)) continue;
      path.push(uciOf(move(chess, token)));
      if (path.length > 2048) throw new Error('Game ply limit exceeded');
    }
  }
  if (stack.length) throw new Error('Unclosed variation');
  lines.unshift(path);
  return lines.filter(p => p.length).map((moves,index) => ({ root: positionKey(fen), fen, moves, opening: (headers.Opening || '').slice(0, 250), variation: (headers.Variation || '').slice(0, 250), eco: /^[A-E][0-9]{2}$/.test(headers.ECO || '') ? headers.ECO : '', white: headers.White || '', black: headers.Black || '', result: index===0 ? (headers.Result || tokens.findLast(t=>/^(1-0|0-1|1\/2-1\/2)$/.test(t)) || '*') : '*' }));
}
// Consume each character once. A failed header must not restart a greedy
// header expression at every later '[' in an attacker-controlled suffix.
function tokenizePgn(text) {
  const tokens=[];
  for(let i=0;i<text.length;) {
    if(/\s/.test(text[i])){i++;continue;}
    const start=i,first=text[i++];
    if(first==='[') {
      let quoted=false,closed=false;
      while(i<text.length) {
        const character=text[i++];
        if(quoted&&character==='\\'){i++;continue;}
        if(character==='"')quoted=!quoted;
        else if(character===']'&&!quoted){closed=true;break;}
      }
      if(!closed)throw new Error('Unclosed PGN header');
    }else if(first==='{') {
      const end=text.indexOf('}',i);
      if(end<0)throw new Error('Unclosed PGN comment');
      i=end+1;
    }else if(first===';') {
      const end=text.indexOf('\n',i);i=end<0?text.length:end;
    }else if(first==='}')throw new Error('Unexpected PGN comment close');
    else if(first!=='('&&first!==')')while(i<text.length&&!/[\s(){};]/.test(text[i]))i++;
    tokens.push(text.slice(start,i));
    if(tokens.length>LIMITS.tokens)throw new Error('PGN token limit exceeded');
  }
  return tokens;
}
const archiveIds = new WeakMap();
function canonicalGameId(site) {
  const lichess=/^https:\/\/lichess\.org\/(?:game\/)?([a-zA-Z0-9]{8})(?:\/(?:white|black))?$/.exec(site||'');
  if(lichess)return `https://lichess.org/${lichess[1]}`;
  const chesscom=/^https:\/\/(?:www\.)?chess\.com\/game\/(live|daily)\/(\d+)$/.exec(site||'');
  return chesscom ? `https://www.chess.com/game/${chesscom[1]}/${chesscom[2]}` : undefined;
}
export function importPgn(text, existingGraph, {deduplicate=false, maxStoredPlies=2048, mutate=false, strict=false} = {}) {
  if (typeof text !== 'string' || text.length > LIMITS.bytes) throw new Error('PGN input exceeds 20 MB limit');
  const graph = existingGraph ? (mutate ? existingGraph : structuredClone(existingGraph)) : emptyGraph();
  graph.lines ||= [];
  let ids;
  if(deduplicate){ids=archiveIds.get(graph)||new Set(graph.lines.map(line=>line.gameId).filter(Boolean));archiveIds.set(graph,ids);}
  const tokens = tokenizePgn(text.replace(/^\uFEFF/, ''));
  if (tokens.length > LIMITS.tokens) throw new Error('PGN token limit exceeded');
  let headers = {}, moves = [], gameNumber = 0, variationDepth = 0, importWork = 0;
  function flush() {
    if (!moves.length) return;
    gameNumber++;
    try {
      const gameId = canonicalGameId(headers.Link)||canonicalGameId(headers.Site);
      if(gameId && ids?.has(gameId)){moves=[];headers={};variationDepth=0;return;}
      const lines = parseGame(moves, headers).map(line=>({...line,moves:line.moves.slice(0,maxStoredPlies)}));
      if (graph.lines.length + lines.length > LIMITS.lines) throw new Error('Line limit exceeded');
      const staged = emptyGraph(lines[0]?.fen);
      const seenEdges = new Set();
      importWork += lines.reduce((sum,line)=>sum+line.moves.length,0);
      if (importWork > 1_000_000) throw new Error('PGN expanded work limit exceeded');
      for (const line of lines) {
        const chess = new Chess(line.fen); node(staged, chess.fen());
        for (const uci of line.moves) {
          const from = positionKey(chess.fen()), id = from + ':' + uci;
          const fresh=!seenEdges.has(id);
          const edge=connect(staged, chess, uci, fresh ? 1 : 0);
          if(fresh && ['1-0','0-1','1/2-1/2'].includes(line.result)){
            const bucket=line.result==='1-0'?'white':line.result==='0-1'?'black':'draws';
            edge[bucket]=(edge[bucket]||0)+1;
          }
          seenEdges.add(id);
        }
      }
      const added = Object.keys(staged.nodes).filter(key=>!graph.nodes[key]).length;
      if ((nodeCounts.get(graph) ?? Object.keys(graph.nodes).length) + added > LIMITS.nodes) throw new Error('Position limit exceeded');
      for (const incoming of Object.values(staged.nodes)) {
        const target = node(graph,incoming.fen); target.visits++;
        for (const edge of incoming.edges) {
          const existing = target.edges.find(e=>e.uci===edge.uci);
          if (existing) { existing.count += edge.count; for(const k of ['white','draws','black'])existing[k]=(existing[k]||0)+(edge[k]||0); }
          else target.edges.push(edge);
        }
      }
      graph.lines.push(...lines.map(line=>({...line,game:graph.games,...(gameId?{gameId}:{})})));
      if(gameId)ids?.add(gameId);
      if (!graph.games && lines.length) graph.root = lines[0].root;
      graph.games++;
    } catch (error) { if(strict)throw error;graph.warnings.push(`Game ${gameNumber}: ${error.message}`); }
    moves = []; headers = {}; variationDepth = 0;
  }
  for (const token of tokens) {
    if (token.startsWith('{') || token.startsWith(';')) continue;
    if (token.startsWith('[')) {
      if (moves.length) flush();
      const match = token.match(/^\[(\w+)\s+"((?:\\.|[^"\\])*)"\]$/);
      if (match) headers[match[1]] = match[2].replace(/\\(["\\])/g, '$1');
    } else {
      moves.push(token);
      if (token === '(') variationDepth++;
      if (token === ')') variationDepth--;
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token) && variationDepth === 0) flush();
    }
  }
  flush();
  node(graph, graph.nodes[graph.root]?.fen || START);
  return graph;
}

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
function sourceLines(graph, maxPly) {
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
function theorySkip(data, uci, turn, settings) {
  const total = entry => entry.white + entry.draws + entry.black;
  if (!data || !Array.isArray(data.moves) || !['white','draws','black'].every(k => Number.isFinite(data[k]) && data[k] >= 0)) throw new Error('Invalid theory response');
  const candidate = data.moves.find(m => m.uci === uci);
  if (!candidate || !['white','draws','black'].every(k=>Number.isFinite(candidate[k]) && candidate[k]>=0)) return false;
  if (total(data) < settings.minTheoryGames || total(candidate) < settings.minTheoryGames) return false;
  const expected = entry => (entry[turn === 'w' ? 'white' : 'black'] + entry.draws / 2) / total(entry);
  return expected(data) - expected(candidate) <= settings.maxTheoryDrop;
}
function isUserSide(line, turn, settings) {
  const user = settings.username.trim().toLowerCase();
  if (!user) return null;
  return (turn === 'w' ? line.white : line.black)?.toLowerCase() === user;
}
/**
 * Grow a repertoire from game lines. Each line is followed until its first mistake (by either
 * side); the mistake and its best reply are kept, later moves are pruned.
 * Cards (positions where the trained side is to move) answer with the move *you* played when it
 * was sound (most frequent first), the engine's move when you erred ('fix'), and the punishing
 * move after an opponent's mistake ('punish'). `cache`/`theoryCache` (plain objects) persist
 * analysis between runs so a growing archive only analyses new positions.
 */
/** Raised inside backsolve when a run has spent its budget of new engine evaluations. */
const PAUSED = Symbol('analysis budget spent');
/**
 * `budget` caps the positions newly evaluated in one run (cached ones are free). When it is spent the
 * run does not fail: lines needing more are kept as far as they were judged, counted in `stats.pending`,
 * and finish on a later run from the cache. `settings.skipPlies` opening plies are accepted unjudged.
 */
export async function backsolve(input, { settings = {}, evaluate, theory, onProgress, onCacheChange, signal, cache: stored = {}, theoryCache: storedTheory = {}, budget = 50000 } = {}) {
  const s = settingsFor(settings);
  if (typeof evaluate !== 'function') throw new Error('A real engine evaluator is required');
  abort(signal);
  const lines = sourceLines(input, s.maxPly);
  const output = emptyGraph(input.nodes[input.root]?.fen || START);
  output.games = input.games; output.warnings = [...(input.warnings || [])];
  const cache = new Map(), theoryCache = new Map(), positions = new Map(), mistakes = new Map();
  const stats = { analyzed: 0, reused: 0, theorySkipped: 0, skipped: 0, pending: 0, mistakes: 0, yourMistakes: 0, opponentMistakes: 0, punished: 0, missed: 0, lines: 0, cards: 0, truncated: 0 };
  let work = 0;
  async function analyze(fen) {
    abort(signal);
    const key = positionKey(fen);
    if (!cache.has(key)) {
      const old = stored[key];
      let value;
      if (old && old.source === 'stockfish' && old.depth >= s.depth && (Number.isFinite(old.scoreCp) || Number.isFinite(old.mate))) { value = old; stats.reused++; }
      else if (stats.analyzed >= budget) throw PAUSED;
      else { value = await interruptible(() => evaluate(fen, s), signal); abort(signal); stats.analyzed++; }
      if (!value || value.source !== 'stockfish' || (!Number.isFinite(value.scoreCp) && !Number.isFinite(value.mate))) throw new Error('Invalid Stockfish evaluation');
      const chess = new Chess(fen);
      if (chess.moves().length) {
        if (!value.bestMove || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value.bestMove)) throw new Error('Engine omitted a legal UCI best move');
        move(chess, value.bestMove);
      }
      cache.set(key, structuredClone(value));
      if (value !== old) {
        stored[key] = structuredClone(value);
        onCacheChange?.();
      }
    }
    const evaluation = cache.get(key);
    node(output, fen).analysis = evaluation;
    return evaluation;
  }
  function position(fen) {
    const key = positionKey(fen);
    if (!positions.has(key)) positions.set(key, { key, fen, plays: new Map(), best: null, punish: false, seen: 0 });
    return positions.get(key);
  }
  function record(fen, uci, ok, extra = {}) {
    const p = position(fen), entry = p.plays.get(uci) || { uci, count: 0, ok: true };
    entry.count++; entry.ok &&= ok; Object.assign(entry, extra); p.plays.set(uci, entry); p.seen++;
  }
  for (const line of lines) {
    abort(signal);
    const chess = new Chess(line.fen || input.nodes[line.root || input.root].fen);
    const resultLine = {...line, moves:[]}, seen = new Set();
    for (const k of ['mistakePly', 'mistakeBy', 'mistakeLoss', 'punished', 'pending']) delete resultLine[k];
    node(output, chess.fen());
    try { for (const uci of line.moves.slice(0,s.maxPly)) {
      abort(signal);
      if (++work % 128 === 0) { await new Promise(resolve=>setTimeout(resolve,0)); abort(signal); }
      const fen = chess.fen(), key = positionKey(fen), ply = resultLine.moves.length, turn = chess.turn();
      if (seen.has(key)) { stats.truncated++; break; }
      seen.add(key);
      const trained = allowedSide(line, turn, s);
      if (ply < s.skipPlies) {
        resultLine.moves.push(connect(output, chess, uci, 1).uci); stats.skipped++;
        if (trained) record(fen, uci, true);
        continue;
      }
      let skip = false;
      if (theory && ply < s.theoryPlies) {
        const tkey = key;
        if (!theoryCache.has(tkey)) {
          const data = storedTheory[tkey] || await interruptible(() => theory(fen), signal); abort(signal);
          theoryCache.set(tkey, data);
          if (storedTheory[tkey] !== data) {
            storedTheory[tkey] = data;
            onCacheChange?.();
          }
        }
        const data = theoryCache.get(tkey);
        skip = theorySkip(data, uci, turn, s);
        node(output, fen).theory = structuredClone(data);
      }
      const parent = skip ? null : await analyze(fen);
      const edge = connect(output, chess, uci, 1);
      if (skip) { resultLine.moves.push(edge.uci); stats.theorySkipped++; if (trained) record(fen, edge.uci, true, { theory: true }); continue; }
      const child = await analyze(chess.fen());
      resultLine.moves.push(edge.uci);
      const loss = score(parent) + score(child);
      const mistake = edge.uci !== parent.bestMove && loss > s.mistakeCp;
      if (trained) { const p = position(fen); p.best = parent.bestMove; record(fen, edge.uci, !mistake, mistake ? { loss } : {}); }
      if (mistake) {
        stats.mistakes++;
        const you = isUserSide(line, turn, s) ?? trained;
        stats[you ? 'yourMistakes' : 'opponentMistakes']++;
        Object.assign(resultLine, { mistakePly: ply, mistakeBy: you ? 'you' : 'opponent', mistakeLoss: Math.round(Math.min(loss, 100000)) });
        const id = key + ':' + edge.uci;
        const m = mistakes.get(id) || { id, key, fen, uci: edge.uci, san: edge.san, best: parent.bestMove, bestSan: sanOf(fen, parent.bestMove), loss: Math.round(Math.min(loss, 100000)), by: you ? 'you' : 'opponent', count: 0, punished: 0, missed: 0, games: [] };
        m.count++; if (line.gameId && m.games.length < 20) m.games.push(line.gameId);
        mistakes.set(id, m);
        if (child.bestMove && chess.moves().length) {
          const replyFen = chess.fen(), replyTrained = allowedSide(line, chess.turn(), s);
          m.reply ||= child.bestMove; m.replySan ||= sanOf(replyFen, child.bestMove);
          const refutation = connect(output, chess, child.bestMove, 1);
          refutation.refutation = true;
          resultLine.moves.push(refutation.uci);
          if (replyTrained) { const p = position(replyFen); p.best = child.bestMove; p.punish = p.punish || !you; p.seen++; }
          // Did the player actually punish it? Judge the real reply against the best one.
          const actual = line.moves[ply + 1];
          if (!you && actual && replyTrained) {
            let ok = actual === child.bestMove;
            if (!ok) {
              const board = new Chess(replyFen);
              try { move(board, actual); ok = score(child) + score(await analyze(board.fen())) <= s.mistakeCp; } catch { ok = false; }
            }
            m[ok ? 'punished' : 'missed']++; stats[ok ? 'punished' : 'missed']++;
            resultLine.punished = ok;
          }
        }
        break;
      }
    } } catch (e) {
      // Budget spent: keep the line up to its last judged move and let a later run finish it.
      if (e !== PAUSED) throw e;
      resultLine.pending = true; stats.pending++;
    }
    if (line.moves.length > s.maxPly) stats.truncated++;
    output.lines.push(resultLine); stats.lines++;
    onProgress?.({...stats});
  }
  // Position identity is global; lines are the authoritative path provenance.
  // Consumers must traverse lines, not recombine edges, after pruning.
  for (const n of Object.values(output.nodes)) n.visits = input.nodes[n.key]?.visits || 0;
  const cards = [];
  for (const p of positions.values()) {
    const sound = [...p.plays.values()].filter(x => x.ok).sort((a, b) => b.count - a.count || (a.uci < b.uci ? -1 : 1));
    const errors = [...p.plays.values()].filter(x => !x.ok).sort((a, b) => b.count - a.count);
    let uci, source, kind;
    if (p.punish && p.best) { uci = p.best; source = 'stockfish'; kind = 'punish'; }
    else if (sound.length) { uci = sound[0].uci; source = sound[0].theory ? 'theory' : 'your games'; kind = 'move'; }
    else if (p.best) { uci = p.best; source = 'stockfish'; kind = 'fix'; }
    else continue;
    const chess = new Chess(p.fen), m = move(chess, uci);
    const card = { id: p.key, fen: p.fen, uci: uciOf(m), san: m.san, source, kind, seen: p.seen, due: Date.now(), interval: 0, repetitions: 0, ease: 2.5, lapses: 0 };
    if (errors.length && kind !== 'move') { card.played = errors[0].uci; card.playedSan = sanOf(p.fen, errors[0].uci); card.loss = Math.round(Math.min(errors[0].loss ?? 0, 100000)); }
    cards.push(card);
  }
  stats.cards = cards.length;
  onProgress?.({...stats});
  abort(signal);
  return {graph:output, cards, stats, mistakes:[...mistakes.values()].sort((a, b) => b.count * Math.min(b.loss, 1000) - a.count * Math.min(a.loss, 1000))};
}
function sanOf(fen, uci) { try { return move(new Chess(fen), uci).san; } catch { return uci; } }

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
  const graph = structuredClone(input), chess = new Chess(input.nodes[key].fen);
  const edge = connect(graph, chess, uci, 0, true);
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
  const graph = structuredClone(input);
  let used = false, removed = 0;
  const through = line => { let hit = false; walkLine(input, line, (at, i) => !(hit = at === key && line.moves[i] === uci)); return hit; };
  graph.lines = (graph.lines || []).filter(line => {
    if (!through(line)) return true;
    if (line.manual) { removed++; return false; }
    return used = true;
  });
  if (!removed) throw new Error('Only moves you added can be removed');
  if (used) delete graph.nodes[key].edges.find(e => e.uci === uci).manual;
  else graph.nodes[key].edges = graph.nodes[key].edges.filter(e => e.uci !== uci || e.count > 0);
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
          const chess = new Chess(at), m = move(chess, uci);
          twig = trie.get(uciOf(m));
          if (!twig) trie.set(uciOf(m), twig = { san: m.san, key: positionKey(chess.fen()), fen: chess.fen(), next: new Map() });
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
