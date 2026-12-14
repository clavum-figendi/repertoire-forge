// PGN variations share the game number. Only the first line represents the played game.
export function indexGames(source, graph, username) {
  const seen = new Set(), list = [], analysed = new Map();
  const me = username.trim().toLowerCase();
  for (const line of graph.lines || []) {
    if (line.game !== undefined && !line.manual && !analysed.has(line.game)) analysed.set(line.game, line);
  }
  for (const g of source.lines || []) {
    if (g.game === undefined || g.manual || seen.has(g.game)) continue;
    seen.add(g.game);
    const color = !me ? '' : g.white?.toLowerCase() === me ? 'w' : g.black?.toLowerCase() === me ? 'b' : '';
    const outcome = g.result === '1/2-1/2' ? 'draw'
      : !color || !['1-0', '0-1'].includes(g.result) ? ''
      : (g.result === '1-0') === (color === 'w') ? 'win' : 'loss';
    const line = analysed.get(g.game);
    list.push({ g, color, outcome, line, text: null });
  }
  return { list: list.reverse(), analysed };
}

export function filterGames(list, query, side, result, slip) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length && !side && !result && !slip) return list;
  return list.filter(row => {
    if (side && row.color !== side) return false;
    if (result && row.outcome !== result) return false;
    if (slip && row.line?.mistakeBy !== slip) return false;
    if (!terms.length) return true;
    // Only build search text for games that reach a text query, once per index.
    const { g } = row;
    row.text ??= [g.white, g.black, g.eco, g.opening, g.variation, g.result].join(' ').toLowerCase();
    for (const term of terms) if (!row.text.includes(term)) return false;
    return true;
  });
}
