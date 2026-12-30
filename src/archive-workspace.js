import {importPgn, forkGraph, positionsOf, sourceLines, bringsGames, pause} from './core.js';
import {Position} from './position.js';

/**
 * The games of a workspace. Their positions follow from the lines, and only importing, backing up and
 * browsing games that were not analysed yet need them: `nodes` builds them when they are first read,
 * `rest` lets them go again. In storage an archive is its lines (a copy has no `nodes`).
 */
export class Archive {
  #nodes; #building;
  constructor(graph) {
    const { version, root, games, warnings, lines, nodes } = graph;
    Object.assign(this, { version, root, games, warnings, lines: lines ?? sourceLines(graph) });
    this.#nodes = nodes;
  }
  /** Go on building for a while, from wherever it stands. */
  #build(until = Infinity) {
    this.#building ??= positionsOf(this);
    while (!this.#nodes && performance.now() < until) this.#nodes = this.#building.next().value;
    if (this.#nodes) this.#building = undefined;
  }
  get nodes() {
    if (!this.#nodes) this.#build();
    return this.#nodes;
  }
  /** Build the positions ahead of use, in short turns that keep the page responsive. */
  async wake(signal) {
    for (; !this.#nodes; await pause()) { signal?.throwIfAborted(); this.#build(performance.now() + 10); }
  }
  rest() { this.#nodes = this.#building = undefined; }
  /** Add downloaded games in place, skipping the ones it has. */
  async append(text, { signal, ...options } = {}) {
    if (bringsGames(this, text)) await this.wake(signal);
    return appendArchiveBatch(this, text, options);
  }
  /** The archive with a line played by hand. */
  with(line) { return new Archive({ ...this, lines: [...this.lines, { ...line, manual: true }] }); }
  /** The archive without the hand-played lines that play `uci` in the position `key`. */
  without(key, uci) {
    const plays = ({ fen, moves }) => {
      const position = new Position(fen);
      for (const move of moves) {
        if (move === uci && position.key() === key) return true;
        if (!position.advance(move)) break;
      }
      return false;
    };
    return new Archive({ ...this, lines: this.lines.filter(line => !line.manual || !plays(line)) });
  }
  /** So it is in a backup, but for the positions its games start from: earlier versions look for those. */
  toJSON() {
    const starts = new Set([this.root, ...this.lines.map(line => line.root ?? this.root)]);
    return { ...this, nodes: Object.fromEntries(Array.from(starts, key => [key, { key, fen: `${key} 0 1`, visits: 0, edges: [] }])) };
  }
}

// One game is staged atomically by the parser. Earlier completed games stay usable.
export function appendArchiveBatch(graph,text,{maxStoredPlies=80}={}) {
  try {
    importPgn(text,graph,{deduplicate:true,maxStoredPlies,mutate:true,strict:true});
    return {graph,stopped:false};
  } catch(error) {
    if(/(?:position|line|work|ply|token|input).*limit|limit exceeded/i.test(error.message))return {graph,stopped:true,reason:error.message};
    throw error;
  }
}

/** Cut a PGN file into its games: a new game starts at a tag pair that follows move text. */
export function splitPgn(text) {
  const games = [];
  let start = 0, moves = false;
  for (let at = 0; at < text.length;) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end).trim();
    if (/^\[\w+\s+"/.test(line)) { if (moves) { games.push(text.slice(start, at)); start = at; moves = false; } }
    else if (line) moves = true;
    at = end + 1;
  }
  if (text.slice(start).trim()) games.push(text.slice(start));
  return games;
}
/**
 * importPgn for large files: the same result, built a few dozen games at a time with a pause in
 * between, so the page keeps responding and can show progress or cancel. `existing` is not modified.
 */
export async function importPgnGently(text, existing, { deduplicate = false, signal, onProgress, batch = 40 } = {}) {
  const games = splitPgn(text.replace(/^\uFEFF/, ''));
  await existing?.wake?.(signal);
  let graph = existing ? forkGraph(existing) : null;
  for (let i = 0; i < games.length || !graph; i += batch) {
    signal?.throwIfAborted();
    const chunk = games.slice(i, i + batch).join('\n'), known = graph?.warnings.length ?? 0;
    graph = graph ? importPgn(chunk, graph, { deduplicate, mutate: true }) : importPgn(chunk, undefined, { deduplicate });
    // Warnings number games within their batch: renumber them within the file.
    for (let w = known; w < graph.warnings.length; w++) graph.warnings[w] = graph.warnings[w].replace(/^Game (\d+)/, (_, n) => `Game ${i + Number(n)}`);
    onProgress?.(Math.min(games.length, i + batch), games.length);
    await pause();
  }
  return graph;
}
