import {importPgn, forkGraph} from './core.js';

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
  let graph = existing ? forkGraph(existing) : null;
  for (let i = 0; i < games.length || !graph; i += batch) {
    signal?.throwIfAborted();
    const chunk = games.slice(i, i + batch).join('\n'), known = graph?.warnings.length ?? 0;
    graph = graph ? importPgn(chunk, graph, { deduplicate, mutate: true }) : importPgn(chunk, undefined, { deduplicate });
    // Warnings number games within their batch: renumber them within the file.
    for (let w = known; w < graph.warnings.length; w++) graph.warnings[w] = graph.warnings[w].replace(/^Game (\d+)/, (_, n) => `Game ${i + Number(n)}`);
    onProgress?.(Math.min(games.length, i + batch), games.length);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return graph;
}
