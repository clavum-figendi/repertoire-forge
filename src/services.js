import { Position } from './position.js';
import { positionKey } from './core.js';
import { theoryAnswer } from './validate.js';
import { lichessFetch } from './lichess.js';

const BASE = import.meta.env?.BASE_URL || './';
const ENGINE = 'engine/stockfish-17.1-lite-single-03e3232.js';
export function parseInfo(line) {
  const depth = /\bdepth (\d+)/.exec(line), score = /\bscore (cp|mate) (-?\d+)/.exec(line);
  if (!depth || !score || /\b(upperbound|lowerbound)\b/.test(line)) return null;
  const n = Number(score[2]), multipv = Number(/\bmultipv (\d+)/.exec(line)?.[1] || 1);
  return { multipv, depth: Number(depth[1]), scoreCp: score[1] === 'cp' ? n : Math.sign(n || -1) * (100000 - Math.abs(n)), ...(score[1] === 'mate' ? {mate:n} : {}), pv: (/\bpv (.+)$/.exec(line)?.[1] || '').trim().split(/\s+/).filter(Boolean), source:'stockfish' };
}

export async function createEngine(onStatus = () => {}) {
  onStatus('Loading bundled Stockfish 17.1…');
  const worker = new Worker(new URL(BASE + ENGINE, globalThis.location.href));
  let closed = false, current = null, serial = Promise.resolve();
  const waiters = new Set();
  function waitFor(predicate, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {waiters.delete(handler); reject(new Error('Stockfish timed out. Reduce depth or reload the engine.'));}, timeout);
      function handler(line, error) { if (error || predicate(line)) {clearTimeout(timer); waiters.delete(handler); error ? reject(error) : resolve(line);} }
      waiters.add(handler);
    });
  }
  worker.onmessage = ({data}) => {
    for (const line of String(data).split('\n')) {
      if (current) {
        const info = parseInfo(line);
        if (info && info.multipv >= 1 && info.multipv <= current.multiPV) {
          const previous = current.lines.get(info.multipv);
          if (!previous || info.depth >= previous.depth) current.lines.set(info.multipv, info);
        }
      }
      for (const waiter of [...waiters]) waiter(line);
    }
  };
  function close() {
    closed = true; worker.terminate();
    for (const waiter of [...waiters]) waiter('', new Error('Stockfish closed or cancelled.'));
  }
  worker.onerror = e => { for (const waiter of [...waiters]) waiter('', new Error(e.message || 'Stockfish worker failed')); close(); };
  try {
    const ready = waitFor(line => line === 'uciok'); worker.postMessage('uci'); await ready;
    worker.postMessage('setoption name Hash value 32');
    const idle = waitFor(line => line === 'readyok'); worker.postMessage('isready'); await idle;
  } catch (e) { close(); throw e; }
  onStatus('Stockfish 17.1 · single-thread NNUE · ready');
  return {
    evaluate(fen, settings = {}) {
      const task = async () => {
        if (closed) throw new Error('Stockfish is closed');
        const position = new Position(fen);
        if (!position.hasMoves()) return position.isCheck() ? {bestMove:null, scoreCp:-100000,mate:0,depth:0,pv:[],source:'stockfish'} : {bestMove:null,scoreCp:0,depth:0,pv:[],source:'stockfish'};
        const depth = Math.max(1, Math.min(24, Math.round(Number(settings.depth) || 14)));
        const multiPV = Math.max(1, Math.min(5, Math.round(Number(settings.multiPV) || 1)));
        current = {lines:new Map(), multiPV};
        const done = waitFor(line => line.startsWith('bestmove '), 180000);
        worker.postMessage('setoption name MultiPV value ' + multiPV);
        worker.postMessage('position fen ' + fen);
        worker.postMessage('go depth ' + depth);
        try {
          const line = await done, info = current.lines.get(1);
          // What an engine has searched colours its next scores a little. A question of its own leaves no trace.
          if (settings.single) worker.postMessage('ucinewgame');
          if (!info) throw new Error('Stockfish returned no scored principal variation');
          const bestMove = line.split(/\s+/)[1];
          if (!position.moves(bestMove.slice(0,2)).some(m => m.from+m.to+(m.promotion || '') === bestMove)) throw new Error('Engine returned an illegal move');
          if (info.pv[0] !== bestMove) throw new Error('Stockfish principal variation does not match final bestmove');
          const variations = [...current.lines.values()].sort((a,b) => a.multipv-b.multipv).map(variation => {
            const board = new Position(fen);
            if (!variation.pv.length) throw new Error('Stockfish returned an empty principal variation');
            for (const move of variation.pv) {
              try {
                if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) throw new Error('Invalid UCI move');
                board.move(move);
              } catch { throw new Error('Stockfish returned an illegal principal variation'); }
            }
            return {...variation,bestMove:variation.pv[0]};
          });
          return {...info,bestMove,variations};
        } catch(e) { close(); throw e; } finally {current=null;}
      };
      const result = serial.then(task); serial = result.catch(() => {}); return result;
    },
    close,
  };
}

let clock;
/**
 * Resolves after `ms`, or as soon as `signal` aborts. The timers of a page that stays in the background end up
 * going off once a minute; those of a worker keep time.
 */
export function sleep(ms, signal) {
  return new Promise(resolve => {
    const wake = () => { clearTimeout(timer); signal?.removeEventListener('abort', wake); resolve(); }, timer = setTimeout(wake, ms);
    signal?.addEventListener('abort', wake);
    if (!globalThis.document?.hidden) return;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); wake(); };
    clock ??= new Worker(new URL('./clock-worker.js', import.meta.url), { type: 'module' });
    clock.postMessage(ms, [port2]);
  });
}

const REFUSALS = { 401: ' (open to signed-in users only: sign in with Lichess in Settings)', 429: ' (rate limited; please retry later)' };
async function boundedResponse(response, limit, signal) {
  if (!response.ok) throw new Error(`Public API returned HTTP ${response.status}${REFUSALS[response.status] || ''}`);
  const reader=response.body.getReader(); const chunks=[]; let size=0;
  try { while(true) {signal?.throwIfAborted(); const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>limit)throw new Error('Import exceeds size limit. Use a smaller PGN export.'); chunks.push(value);} }
  catch(e) {await reader.cancel();throw e;}
  const result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}return new TextDecoder().decode(result);
}
async function request(url, {signal,limit=30*1024*1024,accept='application/json'}={}) {
  const timed = AbortSignal.timeout(90000);
  const combined = signal ? AbortSignal.any([signal,timed]) : timed;
  return boundedResponse(await lichessFetch(url,{signal:combined,headers:{Accept:accept}}),limit,combined);
}
let asking = Promise.resolve(), lastAsked = 0;
/** What an online database has on a position. One question at a time, at least 1.1 seconds after the last. */
export async function getTheory(fen, source = 'masters', signal) {
  if (!['masters','lichess'].includes(source)) throw new Error('Unknown theory source');
  new Position(fen);
  const answer = asking.then(async () => {
    const early = Math.min(1100, lastAsked + 1100 - Date.now()); // no longer than that, even if the clock was set back
    if (early > 0) await sleep(early, signal);
    signal?.throwIfAborted();
    lastAsked = Date.now();
    const url = new URL('https://explorer.lichess.org/' + source), ask = { fen, moves: 30, topGames: 0, ...(source === 'lichess' && { ratings: '2200,2500', speeds: 'blitz,rapid,classical', recentGames: 0 }) };
    for (const [name, value] of Object.entries(ask)) url.searchParams.set(name, value);
    const data = JSON.parse(await request(url, { signal, limit: 2 * 1024 * 1024 }));
    if (!Array.isArray(data.moves) || !['white','draws','black'].every(k => Number.isFinite(data[k]) && data[k] >= 0)) throw new Error('Invalid opening explorer response');
    return theoryAnswer({ ...data, source });
  });
  asking = answer.catch(() => {});
  return answer;
}
/**
 * Questions about positions, put one after the other in the background: `put(fen)` asks one. A failure that lasts
 * ends the round. An outage says nothing about a line, and a server that is down is best left alone.
 */
export function createEnquiry(put, { signal, onAnswer }) {
  const asked = new Set();
  let queue = Promise.resolve(), heard = 0, failure = null;
  async function next(fen) {
    for (let tries = 1; !failure; tries++) {
      try { await put(fen); heard++; return onAnswer?.(); } catch (error) {
        // Asked too often, Lichess wants a minute's rest. A connection that dropped gets a second chance, a refusal none.
        const busy = /HTTP 429/.test(error.message);
        if (signal.aborted || tries > (busy ? 3 : /HTTP 4/.test(error.message) ? 0 : 1)) failure = error; else await sleep(busy ? 60000 : 5000, signal);
      }
    }
  }
  return {
    ask(fen) {
      const key = positionKey(fen);
      if (failure || asked.has(key)) return;
      asked.add(key); queue = queue.then(() => next(fen));
    },
    /** Resolves when everything asked so far has been answered, or the round is over. */
    settled: () => queue,
    get asked() { return asked.size; }, get heard() { return heard; }, get failure() { return failure; },
    get open() { return failure ? 0 : asked.size - heard; },
  };
}
export { fetchArchive as fetchGames } from './archive.js';
