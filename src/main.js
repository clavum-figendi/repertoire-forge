import { indexGames, filterGames } from './game-search.js';
import { Position, START, cached, packMoves } from './position.js';
import { positionKey, sanOf, backsolve, reviewCard, addMove, removeMove, pause } from './core.js';
import { consolidate, repertoirePgn } from './consolidate.js';
import { createEngine, createEnquiry, getTheory, fetchGames, sleep } from './services.js';
import { exportAnki, exportCsv, download } from './export.js';
import { startDrill, advanceDrill, drillChoices, chooseDrillReply } from './drill.js';
import { helpMarkup, searchHelp } from './help.js';
import { predictMaia, releaseMaia, maiaRatings, models, modelFor, ratingLabel, MAIA_RUNTIME_BYTES, MAIA_RATING } from './maia.js';
import { Archive, importPgnGently } from './archive-workspace.js';
import { cloudBase, cloudRequest, DEFAULT_CLOUD_URL } from './cloud-client.js';
import { account, signIn, completeSignIn, signOut } from './lichess.js';
import { mountBoard, miniBoard } from './board.js';
import { paint } from './dom.js';
import { wdlPercentages, variationText } from './analysis-display.js';
import { cleanDismissals, recallCards, mistakePosition, positionAfter, buildContextIndex, selectMistakes, archiveOptions } from './repertoire-management.js';
import { DEFAULTS, EXPORT_DEFAULTS, BOARD_THEMES, validateGraph, validateGraphGently, validateCards, cleanMistakes, cleanCache, cleanTheory, cleanLog, cleanExportOptions, boundedSettings, cleanProfile } from './validate.js';
import { detectIdentity, gamesIn, linesForSide, trainingQueue, intervalPreview, moveText, streak, coverage, dayKey, reviewSummary, openingStats, dueForecast, slipsByMove, hardestCards } from './insights.js';
import './style.css';

const dismissalPositions = (data, cleaned) => {
  const mistakes = new Map(cleaned.map(m => [m.id,m]));
  return Object.fromEntries(cleanDismissals(data.dismissed).map(id => {
    const saved = data.dismissedPositions?.[id];
    return [id, typeof saved === 'string' && saved.length <= 256 ? saved : mistakes.has(id) ? mistakePosition(mistakes.get(id)) : null];
  }).filter(([,key]) => key));
};
const SAMPLE = `[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "0-1"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1\n\n[Event "Sample"]\n[White "Rival"]\n[Black "You"]\n[Result "0-1"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 0-1\n\n[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 1/2-1/2\n\n[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 f6 3. Nxe5 fxe5 4. Qh5+ Ke7 5. Qxe5+ Kf7 6. Bc4+ d5 7. Bxd5+ Kg6 8. h4 h5 9. Bxb7 1-0\n\n[Event "Sample"]\n[White "Rival"]\n[Black "You"]\n[Result "1-0"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Be3 Bg7 7. f3 O-O 8. Qd2 Nc6 9. Bc4 Nxd4 10. Bxd4 Be6 1-0`;
const $ = s => document.querySelector(s);
/** True while any blocking task OR a background import/analysis owns shared state. */
const occupied = () => state.busy || state.background;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEMO_FEN = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
function blankGraph() { const key = positionKey(START); return { version: 1, root: key, nodes: { [key]: { key, fen: START, visits: 0, edges: [] } }, games: 0, warnings: [], lines: [] }; }

const gameDefaults = { gameSearch: '', gameSide: '', gameResult: '', gameSlip: '', gameLimit: 60 };
const state = {
  view: 'home', graph: blankGraph(), sourceGraph: null, cards: [], mistakes: [], book: null, settings: { ...DEFAULTS }, source: 'masters', draft: '',
  dismissed: [], dismissedPositions: {}, showDismissed: false, leakSort: 'cost', leakSearch: '', leakLimit: 100,
  profile: null, analysisCache: {}, theoryCache: {}, reviewLog: [], grownAt: 0, grownGames: 0,
  side: 'w', flipped: false, tree: 'all', path: [], inspection: null, leaksTab: 'you',
  trainMode: 'review', trainFocus: 'all', reviewId: null, answer: null, hint: false, undo: null, cram: null, session: { done: 0, right: 0 }, drill: null, drillSide: 'w', drillTree: 'all', outline: true,
  ...gameDefaults, exportOptions: { ...EXPORT_DEFAULTS }, backupAt: 0, revision: 0, reforge: false, unfinished: 0,
  busy: false, task: '', controller: null, engine: null, progress: null, notice: '', error: '', storageError: '',
  background: false, backgroundController: null,
  cloudJob: null, maiaAllowed: new Set(), archive: null, autoAnalyseRemote: true, autoAnalysePgn: false,
};
let db, board = null, routed = false, returning = false, stale = false, shown = '', noticeTimer, exported = null, branch = [];

// ---------- persistence ----------
const openStore = () => new Promise((resolve, reject) => { const req = indexedDB.open('repertoire-forge', 1); req.onupgradeneeded = () => req.result.createObjectStore('state'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
/** What an ordinary change can touch. The games and the look-ups are stored apart. */
const everyday = () => ({ draft: state.draft, cards: state.cards, mistakes: state.mistakes, settings: state.settings, source: state.source, dismissed: state.dismissed, dismissedPositions: state.dismissedPositions, archive: state.archive, profile: state.profile,
  reviewLog: state.reviewLog.slice(-5000), grownAt: state.grownAt, grownGames: state.grownGames, exportOptions: state.exportOptions, backupAt: state.backupAt, unfinished: state.unfinished, reforge: state.reforge });
// The workspace is stored as three records so that everyday saves stay small: `workspace` (cards, review
// log, settings: written on every change), `graphs` (the games and the repertoire) and `caches` (engine
// and opening look-ups). The last two are rewritten only when their fingerprint changes; a fingerprint is
// the objects' identity plus the sizes that grow when they are extended in place. Games and the reference
// book are stored without their positions, which made up most of a workspace (see Archive).
let cacheRevision = 0; // goes up with every change to a look-up
const fingerprints = () => ({
  graphs: [state.graph, state.sourceGraph, state.book, state.graph.games, state.graph.lines?.length, state.sourceGraph?.games, state.sourceGraph?.lines?.length],
  caches: [cacheRevision],
});
/** Graphs in storage hold the moves of a line in one string. Two that are one stay one. */
function packed(graphs) {
  const seen = new Map();
  return Object.fromEntries(Object.entries(graphs).map(([name, graph]) => [name, graph && cached(seen, graph, () => ({ ...graph, lines: graph.lines?.map(line => ({ ...line, moves: packMoves(line.moves) })) }))]));
}
/** Look-ups come out of storage when something reads them, which most sessions never do. */
function readLater(name, read) {
  Object.defineProperty(state, name, { configurable: true, enumerable: true, get: () => state[name] = read(),
    set: value => { Object.defineProperty(state, name, { value, writable: true, configurable: true, enumerable: true }); } });
}
const unchanged = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
let written = { graphs: [], caches: [] };
/** The stored workspace, whichever layout it was written in (one record before 0.4, three since). */
async function stored() {
  const store = db.transaction('state').objectStore('state');
  // The result of a request takes shape when it is read, so the look-ups cost nothing until then.
  const [main, graphs, caches] = await Promise.all(['workspace', 'graphs', 'caches'].map(key => new Promise((resolve, reject) => { const req = store.get(key); req.onsuccess = () => resolve(req); req.onerror = () => reject(req.error); })));
  const data = main.result;
  return data && { ...data, ...(data.split && graphs.result), lookUps: () => data.split ? caches.result || {} : data };
}
async function persist() {
  if (!db) throw new Error('IndexedDB is unavailable');
  const marks = fingerprints(), before = written;
  // Claimed before the write completes, so saves that overlap do not each rewrite the heavy records.
  written = marks;
  await new Promise((resolve, reject) => {
    const tx = db.transaction('state', 'readwrite'), store = tx.objectStore('state');
    store.put({ ...everyday(), split: true }, 'workspace');
    if (!unchanged(marks.graphs, before.graphs)) store.put(packed({ graph: state.graph, sourceGraph: state.sourceGraph, book: state.book }), 'graphs');
    if (!unchanged(marks.caches, before.caches)) store.put({ analysisCache: state.analysisCache, theoryCache: state.theoryCache }, 'caches');
    tx.oncomplete = resolve; tx.onerror = tx.onabort = () => { written = { graphs: [], caches: [] }; reject(tx.error); };
    // Sealed at once, not after a round trip to the page, so that leaving the app right away loses nothing.
    tx.commit?.();
  });
}
async function save() {
  try { await persist(); state.storageError = ''; } catch (e) { state.storageError = `Could not save on this device: ${e.message}. Download a backup from Settings.`; renderNotice(); }
  settle();
}
/** Until the games are analysed the explorer shows them all. After that only tasks need their positions. */
function settle() { if (!occupied() && state.graph !== state.sourceGraph) state.sourceGraph?.rest(); }
/** Paint first, then write: a slow disk must never let a late repaint wipe what the user has typed since. */
function commit() { render(); return save(); }
/** Checkpoints during long work: at least `least` ms apart, and never more than about a tenth of the time spent writing. */
function checkpointer(least) {
  let next = 0, writing = false;
  return force => {
    const started = Date.now();
    if (writing || (!force && started < next)) return;
    writing = true;
    persist().catch(() => {}).finally(() => { writing = false; next = Date.now() + Math.max(least, 10 * (Date.now() - started)); });
  };
}
/** Recompute only when an argument changes identity: derived data survives the many repaints in between. */
const memo = compute => { let deps = [], value; return (...next) => { if (next.length !== deps.length || next.some((d, i) => d !== deps[i])) { value = compute(...next); deps = next; } return value; }; };

// ---------- derived data ----------
const you = () => state.settings.username || state.profile?.username || '';
const recalled = memo((cards, mistakes, dismissed, positions) => recallCards(cards, mistakes, dismissed, positions));
const activeCards = () => recalled(state.cards, state.mistakes, state.dismissed, state.dismissedPositions, state.dismissed.length);
const FOCUS = { all: ['Everything', () => true], fix: ['Fixes', c => c.kind === 'fix'], punish: ['Punishments', c => c.kind === 'punish'], w: ['White', c => c.fen.split(' ')[1] === 'w'], b: ['Black', c => c.fen.split(' ')[1] === 'b'] };
// One cached queue per focus: sorting every card is too much to repeat several times per repaint. The
// last argument makes the cache expire every quarter minute, as cards come due with time alone.
const queues = Object.fromEntries(Object.keys(FOCUS).map(focus => [focus, memo((cards, log, newPerDay) => trainingQueue(cards.filter(FOCUS[focus][1]), { newPerDay, introducedToday: log.filter(e => e.fresh && dayKey(e.t) === dayKey()).length }))]));
const dueCards = (focus = 'all') => queues[focus](activeCards(), state.reviewLog, state.settings.newPerDay, state.reviewLog.length, Math.floor(Date.now() / 15000));
const queue = () => dueCards(state.trainFocus);
const cardFor = key => state.cards.find(c => c.id === key);
const mistakeMap = () => new Map(state.mistakes.map(m => [m.id, m]));
const rootFen = () => state.graph.nodes[state.graph.root]?.fen || START;
const consolidated = memo((graph, cards, side, username) => consolidate(graph, cards, { side, username }));
// `lines.length` is a dependency because a running import appends to the graph in place.
const tree = (side = state.side) => consolidated(state.graph, state.cards, side, you(), state.graph.lines?.length);
/** The graph the explorer walks: every analysed line, or the consolidated tree of correct moves. */
const explored = () => state.tree === 'consolidated' ? tree().graph : state.graph;
const fromRoot = memo((graph, lines, side, username, root) => { const rooted = (graph.lines || []).filter(l => (l.root || root) === root); return side ? linesForSide(rooted, side, username) : rooted; });
const sideLines = () => state.tree === 'consolidated' ? fromRoot(tree().graph, 0, '', '', state.graph.root) : fromRoot(state.graph, state.graph.lines?.length, state.side, you(), state.graph.root);
function pathUcis(path = state.path) {
  const ucis = [], graph = explored(); let previous = graph.root;
  for (const target of path) { const edge = graph.nodes[previous]?.edges.find(e => e.to === target); if (!edge) return null; ucis.push(edge.uci); previous = target; }
  return ucis;
}
function currentKey() { return state.path.at(-1) || state.graph.root; }
function currentFen() { return explored().nodes[currentKey()]?.fen || rootFen(); }
/** Keep as much of the browsing path as the current tree and colour still contain. */
function clampPath() {
  const graph = explored(), ucis = []; let key = graph.root, lines = sideLines();
  for (const target of state.path) {
    const edge = graph.nodes[key]?.edges.find(e => e.to === target), depth = ucis.length;
    if (!edge || !(lines = lines.filter(line => line.moves[depth] === edge.uci)).length) break;
    ucis.push(edge.uci); key = target;
  }
  state.path = state.path.slice(0, ucis.length);
}
/** Continuations from the current path that actually occur in (pruned) lines for this side. */
function continuations() {
  const ucis = pathUcis();
  if (!ucis) return [];
  const counts = new Map();
  for (const line of sideLines()) {
    if (!ucis.every((u, i) => line.moves[i] === u) || line.moves.length <= ucis.length) continue;
    const uci = line.moves[ucis.length];
    const entry = counts.get(uci) || { uci, count: 0, refutation: false, mistake: false, manual: true };
    entry.count += gamesIn(line);
    if (line.mistakePly === ucis.length) entry.mistake = line.mistakeBy || true;
    if (line.mistakePly === ucis.length - 1) entry.refutation = true;
    // Of a line added by hand, the moves of games are not the addition, and neither is the engine's reply.
    entry.manual &&= Boolean(line.manual) && !entry.refutation;
    counts.set(uci, entry);
  }
  const node = explored().nodes[currentKey()];
  return [...counts.values()].map(e => ({ ...e, san: node?.edges.find(x => x.uci === e.uci)?.san || sanOf(currentFen(), e.uci), to: node?.edges.find(x => x.uci === e.uci)?.to })).filter(e => e.to).sort((a, b) => b.count - a.count);
}
const plural = (n, word, many = word + 's') => `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
let count = { by: [] };
/** Count on for a few milliseconds; true when every new game has been read. */
function countOn(mine) {
  const [lines, grownGames, maxPly, skipPlies] = mine.by;
  for (const until = performance.now() + 10; mine.read < lines.length && mine.keys.size <= 100000; mine.read++) {
    if (performance.now() > until) return false;
    const line = lines[mine.read];
    if (line.game < grownGames) continue;
    const position = new Position(line.fen);
    for (let ply = 0; ply < Math.min(line.moves.length, maxPly); ply++) {
      if (ply >= skipPlies) { const key = position.key(); if (!state.analysisCache[key]) mine.keys.add(key); }
      if (!position.advance(line.moves[ply])) break;
    }
  }
  return true;
}
/**
 * Positions still to analyse in games added since the last analysis. A large archive is counted in turns:
 * the answer is undefined until the page is repainted with it. Lines are only ever appended, so during an
 * import the count goes on where it stopped.
 */
function estimatePositions() {
  const { games, lines } = state.sourceGraph || state.graph, by = [lines, state.grownGames, state.settings.maxPly, state.settings.skipPlies, cacheRevision];
  if (games <= state.grownGames) { count = { by: [] }; return 0; }
  if (!unchanged(by, count.by)) count = { by, keys: new Set(), read: 0 };
  const mine = count;
  if (countOn(mine)) return mine.keys.size;
  mine.turns ??= (async () => { do await pause(); while (mine === count && !countOn(mine)); mine.turns = null; if (mine === count) refresh(); })();
}
const movePairs = new Map();
// A PGN without opening tags still groups usefully by its first move pair.
const firstMoves = ({ fen, moves }) => cached(movePairs, [fen, ...moves.slice(0, 2)].join(), () => {
  const position = new Position(fen), sans = [];
  try { for (const uci of moves.slice(0, 2)) sans.push(position.move(uci).san); } catch { /* a damaged line is named by what can be played */ }
  return moveText(sans, fen) || 'Unclassified';
});
const openings = memo((source, games, graph, username) => openingStats(source.lines, graph.lines, username, firstMoves));
const gameIndex = memo(indexGames);
const matchingGames = memo(filterGames);
function indexedGames() {
  const source = state.sourceGraph || state.graph;
  return gameIndex(source, state.graph, you(), source.games, state.graph.lines?.length, state.revision);
}
function gameMatches() {
  return matchingGames(indexedGames().list, state.gameSearch, state.gameSide, state.gameResult, state.gameSlip);
}

// ---------- shell ----------
const ICONS = {
  home: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/>',
  repertoire: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M6 13c0-3 4-3 6-3h4"/>',
  leaks: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/><path d="M10 15a2 2 0 0 0 2 2"/>',
  train: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  games: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M9 4v16"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  flip: '<path d="M7 4v16M7 4 4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3"/>',
  first: '<path d="M6 5v14M18 6l-7 6 7 6"/>', back: '<path d="M15 6l-6 6 6 6"/>', next: '<path d="M9 6l6 6-6 6"/>', last: '<path d="M18 5v14M6 6l7 6-7 6"/>',
  check: '<path d="M5 12.5 10 17l9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>', book: '<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h14v-4"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a2 2 0 0 0-3-1zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>', flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-2 2-3 5-3 8a6 6 0 0 0 6 6z"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/>', bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.5"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>', undo: '<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>', bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>', trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const VIEWS = [['home', 'Home'], ['repertoire', 'Repertoire'], ['leaks', 'Leaks'], ['train', 'Train'], ['games', 'Games']];
// Insights is reached from Home and shares its place in the navigation.
const PAGES = [...VIEWS, ['insights', 'Insights']], isPage = view => PAGES.some(([id]) => id === view);

/** Bring the page in line with the state. Whatever had the focus or was open is done with: the shortcuts work again. */
function render() {
  stale = false;
  const app = $('#app'), { dataset } = document.documentElement;
  if (dataset.theme !== state.settings.theme) dataset.theme = state.settings.theme;
  if (dataset.board !== state.settings.boardTheme) dataset.board = state.settings.boardTheme;
  document.querySelectorAll('.sheet, .mini').forEach(dialog => dialog.remove());
  if (app.contains(document.activeElement)) document.activeElement.blur();
  // Each section has an address: Back and Forward move between sections and a reload stays put.
  // (Embedded shells that refuse history changes simply keep one address.)
  if (location.hash !== '#/' + state.view) try { history[routed ? 'pushState' : 'replaceState'](null, '', '#/' + state.view); } catch { /* address unchanged */ }
  routed = true;
  document.title = `${PAGES.find(([id]) => id === state.view)[1]} · Repertoire Forge`;
  const at = state.view === 'insights' ? 'home' : state.view;
  const badge = { train: dueCards().length, leaks: state.mistakes.filter(m => m.by === 'you' && !state.dismissed.includes(m.id)).length };
  paint(app, `
  <div class="shell">
    <aside class="rail">
      <a class="brand" href="#/home" data-view="home" aria-label="Repertoire Forge home">${logo()}<span>Repertoire<br><b>Forge</b></span></a>
      <nav class="nav" aria-label="Sections">${VIEWS.map(([id, label]) => `<button type="button" data-view="${id}" class="${at === id ? 'active' : ''}" aria-current="${at === id ? 'page' : 'false'}">${icon(id)}<span>${label}</span>${badge[id] ? `<em class="count" aria-label="${badge[id]} ${id === 'train' ? 'due' : 'leaks'}">${badge[id] > 99 ? '99+' : badge[id]}</em>` : ''}</button>`).join('')}</nav>
      <div class="rail-foot">
        ${state.profile ? `<div class="who" title="${esc(state.profile.platform === 'lichess' ? 'Lichess' : 'Chess.com')}"><span class="avatar">${esc(state.profile.username[0].toUpperCase())}</span><span>${esc(state.profile.username)}</span></div>` : ''}
        <button type="button" class="ghost-icon" data-action="export-dialog" aria-label="Export" title="Export">${icon('share')}</button>
        <button type="button" class="ghost-icon help-button" data-action="help" aria-label="Help" title="Help (?)">?</button>
        <button type="button" class="ghost-icon" data-action="settings" aria-label="Settings" title="Settings">${icon('gear')}</button>
        <button type="button" class="link reset-link" data-action="reset" ${occupied() ? 'disabled' : ''}>Reset workspace</button>
      </div>
    </aside>
    <main id="main" data-key="${state.view}" data-page="${state.view}" class="${shown === state.view ? '' : 'enter'}">
      ${state.busy || state.background ? taskBar() : ''}
      ${({ home: viewHome, repertoire: viewRepertoire, leaks: viewLeaks, train: viewTrain, games: viewGames, insights: viewInsights })[state.view]()}
    </main>
    <div id="notification" aria-live="polite" data-live></div>
  </div>
  <div class="drop-veil" hidden>${icon('upload', 'big')}<b>Drop PGN files to add their games</b><span>A Repertoire Forge backup (.json) is restored instead.</span></div>`);
  shown = state.view;
  renderNotice(); mountViewBoard(); markOutline(); fillLeaks();
}
const interacting = () => Boolean(document.querySelector('dialog[open]')) || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
/** Repaint after background work, but never pull a dialog or a half-typed field from under the user. */
function refresh() {
  if (!interacting()) return render();
  stale = true;
  paintTaskbar(); renderNotice();
}
function logo() {
  return '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 23h22l-2 4H7z" fill="var(--ink)"/><path d="M9 21c0-6 3-9 7-12 1.5-1.2 2-3 2-5 3 2 5 5 5 9 0 4-2 6-3 8z" fill="var(--steel)"/><circle cx="16.5" cy="11.5" r="1.3" fill="var(--paper)"/><path d="M23 6l3-2M25 9l3-1" stroke="var(--ember)" stroke-width="1.8" stroke-linecap="round"/></svg>';
}
const taskBar = () => `<div class="taskbar" role="status">${taskStatus()}</div>`;
function taskStatus() {
  const p = state.progress;
  const text = p?.text || (p ? `${plural(p.lines ?? 0, 'line')} · ${p.analyzed ?? 0} analysed${p.reused ? ` · ${p.reused} remembered` : ''} · ${p.yourMistakes ?? 0} of your mistakes · ${p.opponentMistakes ?? 0} opponent slips${p.asked ? ` · ${p.heard} of ${p.asked} look-ups` : ''}` : 'Starting…');
  const total = p?.totalLines && p.totalLines + p.asked, done = total && p.lines + p.heard;
  return `<span class="spinner" aria-hidden="true"></span><div><b>${esc(state.task || 'Working')}</b><span id="progress">${esc(text)}</span>${total ? `<i class="meter"><i style="width:${Math.min(100, (100 * done) / total).toFixed(1)}%"></i></i>` : ''}</div><button type="button" class="link danger" data-action="cancel">Cancel</button>`;
}
function notify(message, error = false) {
  state.error = error ? message : ''; state.notice = error ? '' : message;
  clearTimeout(noticeTimer);
  if (!error) noticeTimer = setTimeout(() => { state.notice = ''; renderNotice(); }, 8000);
  renderNotice();
}
function renderNotice() {
  const el = $('#notification'); if (!el) return;
  const error = [state.error, state.storageError].filter(Boolean).join(' '), dismiss = `<button type="button" class="link" data-action="dismiss" aria-label="Dismiss">${icon('x')}</button>`;
  paint(el, (state.updated ? `<div role="status" class="toast">${icon('bolt')}<span>A new version of Repertoire Forge is ready.</span><button type="button" class="link" data-action="reload">Reload</button></div>` : '')
    + (error ? `<div role="alert" class="toast error">${icon('info')}<span>${esc(error)}</span>${dismiss}</div>` : state.notice ? `<div role="status" class="toast">${icon('check')}<span>${esc(state.notice)}</span>${dismiss}</div>` : ''));
}

// ---------- Home ----------
function viewHome() {
  const games = (state.sourceGraph || state.graph).games;
  if (!games) return `
    <section class="hero">
      <div class="hero-copy">
        <h1>Your repertoire, forged from your own games.</h1>
        <p class="lead">Bring in the games you actually play. Forge keeps the moves that worked, fixes the ones that didn't, and learns how to punish what your opponents keep getting wrong.</p>
        ${connectForm()}
        <p class="alt">Or <button type="button" class="link" data-view="games">paste a PGN</button> · drop PGN files anywhere · <button type="button" class="link" data-action="sample">try sample games</button></p>
      </div>
      <div class="hero-side">
      <figure class="hero-demo">${miniBoard(DEMO_FEN, { arrows: [{ from: 'b1', to: 'c3', kind: 'bad', weight: 0.6 }, { from: 'f3', to: 'e5', kind: 'good', weight: 0.9 }] })}
        <figcaption><span class="label">A leak, fixed</span><span>You keep playing <span class="tag bad">Nc3</span> here. Forge finds it, shows <span class="tag good">Nxe5</span> and trains it until it sticks.</span></figcaption></figure>
      <ol class="steps" aria-label="How it works">
        <li>${icon('download')}<b>Import</b><span>Lichess, Chess.com or PGN</span></li>
        <li>${icon('search')}<b>Find leaks</b><span>Stockfish checks every move until the first mistake</span></li>
        <li>${icon('train')}<b>Train</b><span>Spaced repetition on your positions</span></li>
        <li>${icon('share')}<b>Export</b><span>A clean tree of correct moves as PGN</span></li>
      </ol>
      </div>
    </section>`;
  const q = dueCards(), cov = coverage(state.cards), top = state.mistakes.filter(m => m.by === 'you' && !state.dismissed.includes(m.id)).slice(0, 3), slips = state.mistakes.filter(m => m.by === 'opponent');
  const source = state.sourceGraph || state.graph, played = openings(source, source.games, state.graph, you()), summary = reviewSummary(state.reviewLog, state.cards), busiest = Math.max(1, ...summary.days.map(d => d.count));
  const days = streak(state.reviewLog), unsaved = state.cards.length && Date.now() - (state.backupAt || state.grownAt) > 14 * 86400000;
  const pending = estimatePositions(), counting = pending === undefined, fresh = counting || pending > 0;
  const missed = slips.reduce((n, m) => n + m.missed, 0), punished = slips.reduce((n, m) => n + m.punished, 0), forging = state.task === FORGING;
  return `
    <header class="page-head">
      <div><h1>${state.profile ? `${esc(state.profile.username)}’s repertoire` : 'Your repertoire'}</h1>
      <p class="sub">${plural(games, 'game')}${state.profile?.lastSync ? ` · synced ${esc(ago(state.profile.lastSync))}` : ''}${you() ? ` · playing as <b>${esc(you())}</b>` : ''}</p></div>
      ${state.profile ? `<button type="button" class="button" data-action="sync" ${occupied() ? 'disabled' : ''}>${icon('sync')}Sync new games</button>` : ''}
    </header>
    <div class="home-grid">
      ${!state.cards.length || fresh || state.reforge || state.unfinished ? `<section class="card grow">
        <div>${icon('flame', 'big')}</div>
        <div><h2>${state.unfinished ? forging ? 'Analysis under way' : 'Analysis paused' : fresh && state.cards.length ? 'New games to forge' : state.cards.length ? 'Repertoire out of date' : 'Forge your repertoire'}</h2><p>${state.unfinished ? `${plural(state.unfinished, 'game')} still to finish. ${forging ? 'What is settled is ready to browse and train.' : 'Everything analysed so far is kept, so continuing picks up where it stopped.'}` : fresh ? `${counting ? 'Counting the positions' : pending > 100000 ? 'More than 100,000 positions' : `About ${pending.toLocaleString()} position${pending === 1 ? '' : 's'}`} to analyse${state.cards.length ? ' from your latest games' : ''}. You can keep using the app while it runs.` : state.reforge ? 'Your settings or lines changed since the last analysis. Positions already analysed are reused, so this is quick.' : 'Everything is analysed.'}</p></div>
        <button type="button" class="button primary" data-action="grow" ${occupied() || !(fresh || state.reforge || state.unfinished) ? 'disabled' : ''}>${icon('bolt')}${state.unfinished ? 'Continue' : fresh && state.cards.length ? 'Analyse new games' : state.cards.length ? 'Analyse again' : 'Start'}</button></section>` : ''}
      <section class="card train-cta ${q.length ? '' : 'calm'}">
        <h2>${q.length ? `${q.length} position${q.length === 1 ? '' : 's'} to train` : state.cards.length ? 'All caught up' : 'Training starts after analysis'}</h2>
        <p>${q.length ? `${plural(q.filter(c => c.kind === 'fix').length, 'fix', 'fixes')} · ${plural(q.filter(c => c.kind === 'punish').length, 'punishment')} · ${plural(q.filter(c => c.kind === 'move' || !c.kind).length, 'line move')}` : state.cards.length ? `Next review ${esc(nextDue())}.` : 'Your mistakes become your first lessons.'}</p>
        <div class="row"><button type="button" class="button primary" data-action="start-review" ${q.length ? '' : 'disabled'}>${icon('play')}Train now</button>${state.cards.length ? '<button type="button" class="button" data-train="drill">Play lines</button>' : ''}${days ? `<span class="streak">${icon('flame')}${plural(days, 'day')} in a row</span>` : ''}</div>
      </section>
      <section class="card sides">
        <h2>Repertoire</h2>
        ${['w', 'b'].map(side => `<button type="button" class="side" data-side-open="${side}"><img src="./pieces/${side}k.svg" alt=""><span><b>${side === 'w' ? 'White' : 'Black'}</b><small>${plural(cov[side].positions, 'position')} · ${plural(cov[side].fixes, 'fix', 'fixes')} · ${plural(cov[side].punish, 'punishment')}</small></span>${icon('next')}</button>`).join('')}
        ${state.cards.length ? `<button type="button" class="link" data-action="export-dialog">${icon('share')}Export as PGN, Anki or CSV</button>` : ''}
      </section>
      ${state.cards.length ? `<section class="card progress-card">
        <header class="row-between"><h2>Progress</h2><button type="button" class="link" data-view="insights">All insights</button></header>
        <div class="spark" role="img" aria-label="${summary.reviews} reviews in the last ${summary.days.length} days">${summary.days.map(d => `<i class="${d.count ? '' : 'none'}" style="height:${Math.max(4, Math.round(100 * d.count / busiest))}%" title="${esc(d.key)}: ${plural(d.count, 'review')}"></i>`).join('')}</div>
        <dl class="stats"><div><dt>Reviews</dt><dd>${summary.reviews}</dd></div><div><dt>Recall</dt><dd>${summary.recall === null ? '–' : Math.round(100 * summary.recall) + '%'}</dd></div><div><dt>Streak</dt><dd>${days} d</dd></div><div><dt>Known well</dt><dd>${summary.mature}<small>/${state.cards.length}</small></dd></div></dl>
        <div class="stages" role="img" aria-label="${summary.fresh} new, ${summary.learning} learning, ${summary.mature} known well">${[['fresh', 'new'], ['learning', 'learning'], ['mature', 'known well']].map(([k, label]) => summary[k] ? `<i class="${k}" style="flex-grow:${summary[k]}" title="${summary[k]} ${label}"></i>` : '').join('')}</div>
        <p class="fine">${summary.fresh} new · ${summary.learning} learning · ${summary.mature} known well (next review three weeks or more away)</p>
      </section>
      <section class="card openings-card">
        <header class="row-between"><h2>Openings you play</h2>${played.length > 6 ? `<button type="button" class="link" data-view="insights">All ${played.length}</button>` : '<span class="fine">win / draw / loss</span>'}</header>
        ${played.length ? `<ul class="opening-list">${played.slice(0, 6).map(o => `<li><img src="./pieces/${o.side}k.svg" alt="${o.side === 'w' ? 'White' : 'Black'}"><span class="name"><b>${esc(o.name)}</b><small>${plural(o.games, 'game')}${o.slips ? ` · you slipped first in ${o.slips}` : ''}</small></span>${resultBar(o)}</li>`).join('')}</ul>` : `<p class="muted">${you() ? 'No finished games with your name yet.' : 'Set your username in Settings to see results by opening.'}</p>`}
      </section>` : ''}
      <section class="card leaks-preview">
        <header class="row-between"><h2>Biggest leaks</h2><button type="button" class="link" data-view="leaks">All leaks</button></header>
        ${top.length ? `<ul class="leak-list compact">${top.map(leakRow).join('')}</ul>` : `<p class="muted">${state.cards.length ? 'No mistakes found within your analysis depth. Nice.' : 'Analyse your games to see where you lose points.'}</p>`}
        ${slips.length ? `<p class="punish-summary">${icon('target')}Opponents slipped ${slips.reduce((n, m) => n + m.count, 0)} times: you punished ${punished}, missed ${missed}. <button type="button" class="link" data-leaks-tab="opponent">See them</button></p>` : ''}
      </section>
    </div>
    ${unsaved ? `<p class="backup-nudge">${icon('info')}<span>Your work lives only in this browser${state.backupAt ? ` and the last backup is from ${esc(ago(state.backupAt))}` : ' and has never been backed up'}.</span><button type="button" class="link" data-action="backup-now">Download a backup</button></p>` : ''}`;
}
function connectForm(compact = false) {
  const p = state.profile || { platform: 'lichess', username: account()?.username };
  return `<form class="connect ${compact ? 'compact' : ''}" id="connect-form">
    <div class="platforms" role="radiogroup" aria-label="Platform">
      <label><input type="radio" name="platform" value="lichess" ${p.platform !== 'chesscom' ? 'checked' : ''}><span>Lichess</span></label>
      <label><input type="radio" name="platform" value="chesscom" ${p.platform === 'chesscom' ? 'checked' : ''}><span>Chess.com</span></label>
    </div>
    <div class="connect-row"><label class="sr-only" for="connect-user">Username</label><input id="connect-user" name="username" autocomplete="off" maxlength="30" placeholder="Your username" value="${esc(p.username || '')}" required ${occupied() ? 'disabled' : ''}>
    <button type="submit" class="button primary" ${occupied() ? 'disabled' : ''}>${icon('download')}Import games</button></div>
    ${!compact ? `<label>Game history<select id="connect-history" name="history">${[['all','Everything'],['100','Latest 100'],['300','Latest 300'],['1000','Latest 1,000']].map(([v,l])=>`<option value="${v}" ${(state.archive?.history || 'all')===v?'selected':''}>${l}</option>`).join('')}</select></label>` : ''}
    <label class="check"><input id="auto-analyse-remote" type="checkbox" ${state.autoAnalyseRemote ? 'checked' : ''}>Analyse after import</label>
    <p class="fine">Public games only, no password. All history by default; date and speed filters live under Games. Sync rechecks your selected archive and skips duplicates, so older games are never skipped by a sync cursor.</p>
  </form>`;
}
function ago(t) {
  const s = (Date.now() - t) / 1000;
  return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}
function nextDue() {
  const t = activeCards().reduce((least, c) => c.repetitions || c.lapses || c.reviewed ? Math.min(least, c.due) : least, Infinity), d = (t - Date.now()) / 3600000;
  if (t === Infinity) return 'tomorrow';
  return d < 1 ? 'within the hour' : d < 24 ? `in ${Math.round(d)} h` : `in ${Math.round(d / 24)} days`;
}

// ---------- Insights ----------
const resultBar = o => { const pct = wdlPercentages({ white: o.wins, draws: o.draws, black: o.losses }); return `<span class="wdl result-bar" role="img" aria-label="${pct[0]}% won, ${pct[1]}% drawn, ${pct[2]}% lost" title="${o.wins} won · ${o.draws} drawn · ${o.losses} lost">${pct.map((n, i) => n ? `<i class="${['won', 'drew', 'lost'][i]}" style="flex:${n}"></i>` : '').join('')}</span>`; };
/** Column chart: one series, or stacked series with a legend. Every column carries its numbers as a tooltip and label. */
function columns(rows, series, { label, every = 1 }) {
  const top = Math.max(1, ...rows.map(r => series.reduce((n, [k]) => n + r[k], 0)));
  return `${series.length > 1 ? `<p class="legend">${series.map(([, name], i) => `<span><i class="s${i + 1}"></i>${name}</span>`).join('')}</p>` : ''}
    <div class="columns" role="img" aria-label="${esc(rows.map(r => `${label(r)}: ${series.map(([k, name]) => `${r[k]} ${name}`).join(', ')}`).join('; '))}">${rows.map((r, i) => {
    const sum = series.reduce((n, [k]) => n + r[k], 0);
    return `<div class="col" title="${esc(`${label(r)}: ${series.map(([k, name]) => `${r[k]} ${name}`).join(', ')}`)}"><span class="value">${sum || ''}</span><span class="stack" style="height:${(100 * sum / top).toFixed(1)}%">${series.map(([k], j) => r[k] ? `<i class="s${j + 1}" style="flex-grow:${r[k]}"></i>` : '').join('')}</span><span class="tick">${i % every ? '' : esc(label(r, true))}</span></div>`;
  }).join('')}</div>`;
}
function viewInsights() {
  const source = state.sourceGraph || state.graph, played = openings(source, source.games, state.graph, you());
  const span = 84, activity = reviewSummary(state.reviewLog, state.cards, Date.now(), span), busiest = Math.max(1, ...activity.days.map(d => d.count));
  const active = activeCards(), forecast = dueForecast(active), slips = slipsByMove(state.mistakes), hardest = hardestCards(active, 6);
  // Weeks run Monday to Sunday down each column; blank cells pad the first week.
  const lead = (new Date(activity.days[0].key + 'T12:00').getDay() + 6) % 7, best = activity.days.reduce((a, d) => d.count > a.count ? d : a, activity.days[0]);
  const short = key => new Date(key + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  if (!state.cards.length) return `
    <header class="page-head"><div><h1>Insights</h1><p class="sub">Numbers about your games and your training.</p></div></header>
    <div class="empty">${icon('target', 'big')}<h2>Nothing to measure yet</h2><p>Import and analyse your games first.</p><button type="button" class="button primary" data-view="home">Go to Home</button></div>`;
  return `
    <header class="page-head"><div><h1>Insights</h1><p class="sub">Where your games turn, how your training is going and what comes next.</p></div>
      <button type="button" class="button" data-view="home">${icon('back')}Home</button></header>
    <div class="home-grid">
      <section class="card">
        <header class="row-between"><h2>Review activity</h2><span class="fine">last 12 weeks</span></header>
        <div class="heat" role="img" aria-label="${activity.reviews} reviews in the last 12 weeks">${'<i class="pad"></i>'.repeat(lead)}${activity.days.map(d => `<i class="l${d.count ? Math.max(1, Math.ceil(4 * d.count / busiest)) : 0}" title="${esc(short(d.key))}: ${plural(d.count, 'review')}${d.count ? `, ${d.correct} right` : ''}"></i>`).join('')}</div>
        <p class="legend scale"><span>Less</span>${[0, 1, 2, 3, 4].map(l => `<i class="l${l}"></i>`).join('')}<span>More</span></p>
        <dl class="stats"><div><dt>Reviews</dt><dd>${activity.reviews}</dd></div><div><dt>Recall</dt><dd>${activity.recall === null ? '–' : Math.round(100 * activity.recall) + '%'}</dd></div><div><dt>Streak</dt><dd>${streak(state.reviewLog)} d</dd></div><div><dt>Best day</dt><dd>${best.count}${best.count ? `<small> ${esc(short(best.key))}</small>` : ''}</dd></div></dl>
      </section>
      <section class="card">
        <header class="row-between"><h2>Coming up</h2><span class="fine">reviews due, next 14 days</span></header>
        ${forecast.some(d => d.count) ? columns(forecast, [['count', 'due']], { label: (d, tick) => d === forecast[0] ? 'Today' : tick ? String(new Date(d.key + 'T12:00').getDate()) : short(d.key), every: 2 }) : '<p class="muted">No reviewed positions are scheduled in the next two weeks.</p>'}
        <p class="fine">${plural(activity.fresh, 'new position')} not started yet${activity.fresh ? `, introduced ${state.settings.newPerDay} a day` : ''}. Today includes anything overdue.</p>
      </section>
      <section class="card">
        <header class="row-between"><h2>Where games turn</h2><span class="fine">first mistakes by move number</span></header>
        ${slips.length ? columns(slips, [['you', 'yours'], ['opponent', 'opponents’']], { label: (r, tick) => `${tick ? '' : 'Move '}${r.move === 20 ? '20+' : r.move}`, every: slips.length > 12 ? 2 : 1 }) : '<p class="muted">No mistakes within your analysis depth.</p>'}
        <p class="fine">Each game counts once, at its first mistake. A tall early column is where preparation pays most.</p>
      </section>
      <section class="card">
        <header class="row-between"><h2>Hardest positions</h2><span class="fine">forgotten most often</span></header>
        ${hardest.length ? `<ul class="hard-list">${hardest.map(c => { const ctx = context(c.id); return `<li><button type="button" class="leak-board" data-open-key="${esc(c.id)}" aria-label="Open position">${miniBoard(c.fen, { flipped: c.fen.split(' ')[1] === 'b', arrows: [{ from: c.uci.slice(0, 2), to: c.uci.slice(2, 4), kind: 'good', weight: 0.9 }] })}</button><span class="name"><b>${esc(c.san)}</b><small>${esc(ctx ? moveText(ctx.sans, ctx.start) || 'Start position' : '')}</small></span><span class="fine">forgotten ${c.lapses}×</span><button type="button" class="link" data-practice="${esc(c.id)}">Practise</button></li>`; }).join('')}</ul>` : '<p class="muted">Nothing forgotten so far. Positions you grade “Again” show up here.</p>'}
      </section>
      <section class="card leaks-preview">
        <header class="row-between"><h2>Results by opening</h2><span class="fine">win / draw / loss</span></header>
        ${played.length ? `<div class="table-wrap"><table class="openings"><thead><tr><th>Opening</th><th class="n">Games</th><th class="n">Score</th><th>Results</th><th class="n" title="Games in which the first mistake was yours">Slipped first</th></tr></thead><tbody>${played.map(o => `<tr><td><img src="./pieces/${o.side}k.svg" alt="${o.side === 'w' ? 'White' : 'Black'}">${esc(o.name)}</td><td class="n">${o.games}</td><td class="n">${o.wins + o.draws + o.losses ? Math.round(100 * (o.wins + o.draws / 2) / (o.wins + o.draws + o.losses)) + '%' : '–'}</td><td>${resultBar(o)}</td><td class="n">${o.slips ? `${o.slips} <small>(${Math.round(100 * o.slips / o.games)}%)</small>` : '–'}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${you() ? 'No finished games with your name yet.' : 'Set your username in Settings to see results by opening.'}</p>`}
      </section>
    </div>`;
}

// ---------- Leaks ----------
const contextCache = new Map();
let indexedGraph, contextIndex;
function contexts() {
  if (indexedGraph !== state.graph || !contextCache.size) {
    contextIndex = buildContextIndex(state.graph.lines || [], rootFen(), state.graph); indexedGraph = state.graph; contextCache.set('indexed', true);
  }
  return contextIndex;
}
function context(key) {
  return contexts().get(key) || null;
}
function leakRow(m) {
  const ctx = context(m.key), mine = m.by === 'you';
  const line = ctx ? moveText(ctx.sans, ctx.start) : '';
  const pawns = (Math.min(m.loss, 9999) / 100).toFixed(1);
  // Your mistakes: the position you faced, your move vs the better one.
  // Their slips: the position you got, with the punishing reply.
  let thumb;
  if (mine) thumb = miniBoard(m.fen, { flipped: m.fen.split(' ')[1] === 'b', arrows: [{ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), kind: 'bad', weight: 0.6 }, { from: m.best.slice(0, 2), to: m.best.slice(2, 4), kind: 'good', weight: 0.9 }] });
  else {
    const after = positionAfter(m);
    thumb = miniBoard(after.fen(), { flipped: after.turn() === 'b', arrows: m.reply ? [{ from: m.reply.slice(0, 2), to: m.reply.slice(2, 4), kind: 'punish', weight: 0.9 }] : [] });
  }
  const gone = state.dismissed.includes(m.id), named = ctx && !ctx.opening.startsWith('Move prefix');
  return `<li class="leak ${mine ? '' : 'slip'} ${gone ? 'dismissed' : ''}" data-key="${esc(m.id)}">
    <button type="button" class="leak-board" data-open-key="${esc(mine ? m.key : childKey(m))}" aria-label="Open position">${thumb}</button>
    <div class="leak-text">
      <p class="fine">${esc(named ? ctx.opening + (ctx.variation.startsWith('Move prefix') ? '' : ' · ' + ctx.variation) : ctx ? '' : 'Opening context unavailable')}</p>
      <p class="line">${line ? esc(line) : ctx ? 'Start position' : 'Position context unavailable'}</p>
      ${mine
    ? `<p><span class="tag bad">${esc(m.san)}</span> played ${m.count}× · better <span class="tag good">${esc(m.bestSan)}</span></p>`
    : `<p>They played <span class="tag bad">${esc(m.san)}</span> ${m.count}×${m.replySan ? ` · punish with <span class="tag gold">${esc(m.replySan)}</span>` : ''}</p><p class="fine">${m.punished ? `Punished ${m.punished}` : ''}${m.punished && m.missed ? ' · ' : ''}${m.missed ? `<span class="miss">missed ${m.missed}</span>` : ''}</p>`}
    </div>
    <div class="leak-side"><b class="loss">${mine ? '−' : '+'}${pawns}</b><small>pawns</small>${m.games[0] ? `<a href="${esc(m.games[0])}" target="_blank" rel="noopener" class="link">game</a>` : ''}<button type="button" class="link" data-practice="${esc(mine ? m.key : childKey(m))}" ${gone ? 'disabled' : ''}>Practise</button><button type="button" class="link" data-dismiss-mistake="${esc(m.id)}">${gone ? 'Reinstate' : 'Dismiss mistake'}</button></div>
  </li>`;
}
const childKey = m => positionAfter(m).key();
function orphanDismissals() {
  const ids = new Set(state.mistakes.map(m => m.id));
  return state.dismissed.filter(id => !ids.has(id)).map(id => {
    const key = state.dismissedPositions[id];
    const ctx = key ? contexts().get(key) : null;
    return { id, key, fen: key ? positionKey(key) + ' 0 1' : null, opening: ctx?.opening || 'Opening context unavailable', line: ctx ? moveText(ctx.sans, ctx.start) : '' };
  });
}
function orphanRow(o) {
  const thumb = o.fen ? miniBoard(o.fen, { flipped: o.fen.split(' ')[1] === 'b' }) : '';
  return `<li class="leak dismissed-orphan">
    ${o.key ? `<button type="button" class="leak-board" data-open-key="${esc(o.key)}" aria-label="Open position">${thumb}</button>` : '<div class="leak-board"></div>'}
    <div class="leak-text"><p class="fine">${esc(o.opening)}</p><p class="line">${o.line ? esc(o.line) : 'Dismissed position'}</p><p class="fine">This mistake is no longer in your current analysis, but its recall card stays hidden until you reinstate it.</p></div>
    <div class="leak-side"><button type="button" class="link" data-reinstate-dismissed="${esc(o.id)}">Reinstate dismissed position</button></div>
  </li>`;
}
function visibleMistakes() {
  const visible = state.mistakes.filter(m => state.showDismissed || !state.dismissed.includes(m.id));
  return [visible.filter(m => m.by === 'you'), visible.filter(m => m.by === 'opponent')];
}
const selected = memo((mistakes, dismissed, tab, index, sort, search) => selectMistakes(visibleMistakes()[tab === 'you' ? 0 : 1], index, { sort, search }));
const leakMatches = () => selected(state.mistakes, state.dismissed, state.leaksTab, contexts(), state.leakSort, state.leakSearch, state.showDismissed, state.dismissed.length);
const leakCount = total => `<p class="fine">Showing ${Math.min(state.leakLimit, total)} of ${total}</p>${total > state.leakLimit ? '<button type="button" class="button" data-action="more-leaks">Show 100 more</button>' : ''}`;
const leakList = () => $('#leak-results .leak-list'), leakRows = () => leakList()?.children.length ?? 0;
const rowHeight = {};
/**
 * The searchable, sortable part of the Leaks page; repainted alone while the user types in the search box.
 * It starts with the rows of one screen, or as many as were there; `fillLeaks` adds the others.
 */
function leakResults() {
  const list = leakMatches(), rows = returning ? state.leakLimit : Math.min(state.leakLimit, Math.max(12, leakRows()));
  return list.length ? `<ul class="leak-list" style="--row: ${rowHeight[state.leaksTab] ?? 150}px;">${list.slice(0, rows).map(leakRow).join('')}</ul><div class="row-between" id="leak-count">${leakCount(list.length)}</div>`
    : `<div class="empty">${icon('leaks', 'big')}<h2>${state.cards.length ? 'Nothing here' : 'No analysis yet'}</h2><p>${state.cards.length ? (state.leaksTab === 'you' ? 'No mistakes above your threshold. Raise the depth or lower the threshold in Settings to dig deeper.' : 'No opponent mistakes found yet.') : 'Analyse your games and every first mistake shows up here, most costly first.'}</p>${state.cards.length ? '' : `<button type="button" class="button primary" data-view="home">Go to Home</button>`}</div>`;
}
let filling = 0;
/** Add rows in short turns behind the first screen, up to the limit. */
function fillLeaks() {
  clearTimeout(filling);
  const rows = leakRows(), found = rows ? leakMatches().slice(0, state.leakLimit) : [];
  if (rows >= found.length) return;
  filling = setTimeout(() => {
    const list = leakList();
    if (leakRows() !== rows) return;
    // The rows of a tab are equally high: with that known, going back finds the place that was left.
    list.style.setProperty('--row', `${rowHeight[state.leaksTab] = list.firstElementChild.offsetHeight}px`);
    list.insertAdjacentHTML('beforeend', found.slice(rows, rows + 8).map(leakRow).join(''));
    fillLeaks();
  });
}
function viewLeaks() {
  const [mine, theirs] = visibleMistakes();
  const orphans = state.showDismissed ? orphanDismissals() : [];
  const lost = mine.reduce((n, m) => n + m.count * Math.min(m.loss, 1000), 0) / 100;
  return `
    <header class="page-head"><div><h1>Leaks</h1><p class="sub">${mine.length ? `${plural(mine.length, 'mistake')} cost you about ${plural(Math.max(1, Math.round(lost)), 'pawn')} across your games.` : 'Where your games turn: your first mistakes, and the ones your opponents make.'}</p></div></header>
    <div class="leak-controls"><label>Search mistakes<input id="leak-search" type="search" value="${esc(state.leakSearch)}" placeholder="Opening, variation or move…"></label><label>Sort mistakes<select id="leak-sort">${[['cost','Total cost (loss × frequency)'],['frequency','Frequency'],['opening','Opening / ECO'],['variation','Variation']].map(([v,l])=>`<option value="${v}" ${state.leakSort===v?'selected':''}>${l}</option>`).join('')}</select></label><label class="check"><input id="show-dismissed" type="checkbox" ${state.showDismissed ? 'checked' : ''}>Show dismissed</label></div>
    <p class="fine">Dismissing a mistake hides its recall card, not the repertoire move or line drills; reinstate anytime. Opening names come from your PGNs. A position reached by several move orders is listed under the first one imported.</p>
    <div class="tabs" role="tablist">
      <button type="button" role="tab" data-leaks-tab="you" aria-selected="${state.leaksTab === 'you'}">Your mistakes <em>${mine.length}</em></button>
      <button type="button" role="tab" data-leaks-tab="opponent" aria-selected="${state.leaksTab === 'opponent'}">Opponents’ slips <em>${theirs.length}</em></button>
    </div>
    <div id="leak-results">${leakResults()}</div>
    ${orphans.length ? `<section class="card orphan-card"><h2>Dismissed positions no longer in your analysis</h2><p class="fine">Reinstating restores their recall cards to training.</p><ul class="leak-list">${orphans.map(orphanRow).join('')}</ul></section>` : ''}`;
}

// ---------- Repertoire explorer ----------
function viewRepertoire() {
  const fen = currentFen(), turn = fen.split(' ')[1], card = cardFor(currentKey()), edges = continuations();
  const ucis = pathUcis() || [], crumbs = []; { const c = new Position(rootFen()); for (const u of ucis) { const before = c.fen(); crumbs.push(moveText([c.move(u).san], before)); } }
  const mine = turn === state.side, compact = state.tree === 'consolidated', colour = state.side === 'w' ? 'White' : 'Black';
  const known = you();
  const total = edges.reduce((n, e) => n + e.count, 0) || 1;
  const mm = mistakeMap(), stats = compact ? tree().stats : null;
  return `
    <header class="page-head"><div><h1>Repertoire</h1><p class="sub">${compact ? `Correct moves only for ${colour}: one move of yours per position, sound replies, no mistakes.` : known ? `Lines you played as ${colour}, cut at the first mistake.` : 'All imported lines, cut at the first mistake. Set your username in Settings to split by colour.'}</p></div>
      <div class="row"><div class="segmented" role="radiogroup" aria-label="Colour">${['w', 'b'].map(s => `<button type="button" role="radio" aria-checked="${state.side === s}" data-side="${s}"><img src="./pieces/${s}k.svg" alt="">${s === 'w' ? 'White' : 'Black'}</button>`).join('')}</div>
      <button type="button" class="button" data-action="export-side" aria-label="Export">${icon('share')}<span>Export</span></button></div></header>
    <div class="studio">
      <section class="board-col">
        <div id="board" class="board" data-live></div>
        <div class="board-bar">
          <div class="nav-buttons">${[['first', 'Start'], ['back', 'Back'], ['next', 'Forward'], ['last', 'End of line']].map(([a, l]) => `<button type="button" class="ghost-icon" data-action="${a}" aria-label="${l}" title="${l}">${icon(a)}</button>`).join('')}</div>
          <span class="turn" data-testid="position-label">${turn === 'w' ? 'White' : 'Black'} to move</span>
          <button type="button" class="ghost-icon" data-action="flip" aria-label="Flip board" title="Flip board (F)">${icon('flip')}</button>
        </div>
      </section>
      <section class="panel">
        <div class="tree-switch">
          <div class="segmented" role="radiogroup" aria-label="Tree">${[['all', 'All lines'], ['consolidated', 'Consolidated']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${state.tree === k}" data-tree="${k}" ${k === 'all' || state.cards.length ? '' : 'disabled title="Analyse your games first"'}>${l}</button>`).join('')}</div>
          <span class="fine">${compact ? `${plural(stats.lines, 'line')} · ${plural(stats.moves, 'move')} · ${plural(stats.fixes, 'fix', 'fixes')} swapped in` : 'With first mistakes and how they are punished'}</span>
        </div>
        <nav class="crumbs" aria-label="Moves so far"><button type="button" class="crumb" data-crumb="0">Start</button>${crumbs.map((text, i) => `<button type="button" class="crumb ${i === crumbs.length - 1 ? 'current' : ''}" data-crumb="${i + 1}">${esc(text)}</button>`).join('')}</nav>
        ${card && mine ? yourMoveBlock(card) : ''}
        <h2 class="panel-title">${compact ? (mine ? 'Your move' : 'Sound replies you met') : mine ? 'In your games' : 'Opponents replied'}</h2>
        ${edges.length ? `<ul class="replies">${edges.map(e => {
    const m = compact ? null : mm.get(currentKey() + ':' + e.uci);
    const tags = [e.refutation ? `<span class="tag good">${mine ? 'punishes' : 'refutes'}</span>` : '', m ? `<span class="tag bad">${m.by === 'you' ? 'your mistake' : 'mistake'} −${(Math.min(m.loss, 9999) / 100).toFixed(1)}</span>` : '', e.manual ? '<span class="tag">added</span>' : '', card?.uci === e.uci && mine ? `<span class="tag good">repertoire</span>` : ''].join('');
    return `<li><button type="button" data-to="${esc(e.to)}"><b>${esc(e.san)}</b><span class="freq"><i style="width:${(100 * e.count / total).toFixed(0)}%"></i></span><small>${e.count ? e.count + '×' : ''}</small>${tags}</button>${e.manual ? `<button type="button" class="ghost-icon" data-remove-move="${esc(e.uci)}" aria-label="Remove ${esc(e.san)}" title="Remove this added move" ${occupied() ? 'disabled' : ''}>${icon('trash')}</button>` : ''}</li>`;
  }).join('')}</ul>` : `<p class="muted">${compact ? (ucis.length ? 'End of this branch.' : state.cards.length ? 'No correct lines for this colour yet.' : 'Analyse your games to build the consolidated tree.') : `${state.cards.length ? 'End of this line.' : 'Nothing analysed yet.'} Play a move on the board to add your own.`}</p>`}
        ${compact ? `<p class="fine">${plural(stats.cut, 'game')} stopped before an opponent’s mistake. This view is read-only: switch to All lines to add moves, or export it as PGN.</p>${wholeTree() ? `<details class="outline" ${state.outline ? 'open' : ''}><summary>${icon('repertoire')}Whole tree</summary><div class="outline-body" data-live></div></details>` : ''}` : ''}
        <details class="deeper" ${state.inspection || state.task === 'Maia' && state.busy ? 'open' : ''}>
          <summary>${icon('search')}Look deeper</summary>
          <div class="deeper-actions"><button type="button" class="button small" data-action="evaluate" ${occupied() ? 'disabled' : ''}>Stockfish</button><button type="button" class="button small" data-action="theory" ${occupied() ? 'disabled' : ''}>Opening database</button><button type="button" class="button small" data-action="copy-fen">Copy FEN</button></div>
          <div class="maia-controls">
            <label>Maia rating<select id="maia-rating" ${occupied() ? 'disabled' : ''}>${ratingOptions()}</select></label>
            <button type="button" class="button small" data-action="maia" ${occupied() ? 'disabled' : ''}>Maia (human moves)</button>
          </div>
          <div id="insight" aria-live="polite">${insightMarkup()}</div>
        </details>
      </section>
    </div>`;
}
/**
 * The whole consolidated tree as move text: the main line runs on, each alternative opens an indented
 * variation. Every move is a button that jumps the board there. Very large trees are cut at `limit` moves.
 */
const outline = memo((graph, lines, side, fen, limit = 600) => {
  const top = new Map();
  for (const line of lines) { let at = top; for (const uci of line.moves) { if (!at.has(uci)) at.set(uci, new Map()); at = at.get(uci); } }
  let shown = 0;
  const walk = (trie, key, prefix, number, white, first) => {
    let html = '';
    while (trie.size && shown < limit) {
      const [[uci, rest], ...others] = trie, node = graph.nodes[key];
      const move = (u, lead) => { shown++; return `<button type="button" class="${white === (side === 'w') ? 'mine' : ''}" data-line="${[...prefix, u].join(' ')}">${white ? number + '.' : lead ? number + '…' : ''}${esc(node.edges.find(e => e.uci === u).san)}</button>`; };
      html += move(uci, first);
      for (const [other, tail] of others) { const edge = node.edges.find(e => e.uci === other); html += `<div class="var">${move(other, true)}${walk(tail, edge.to, [...prefix, other], white ? number : number + 1, !white, false)}</div>`; }
      key = node.edges.find(e => e.uci === uci).to; prefix = [...prefix, uci]; first = others.length > 0; if (!white) number++; white = !white; trie = rest;
    }
    return html;
  };
  const start = fen.split(' '), html = walk(top, graph.root, [], Number(start[5]) || 1, start[1] === 'w', true);
  return html + (shown >= limit ? `<p class="fine">Showing the first ${limit} moves. Export the PGN for the rest.</p>` : '');
});
const wholeTree = () => outline(tree().graph, sideLines(), state.side, rootFen());
/** The outline is written once per tree: a step only moves the mark, and scrolls the outline but never the page. */
function markOutline() {
  const body = $('.outline-body'); if (!body) return;
  const html = wholeTree(), line = (pathUcis() || []).join(' ');
  if (body.shows !== html) body.innerHTML = body.shows = html;
  body.querySelector('.current')?.classList.remove('current');
  const current = line && body.querySelector(`[data-line="${line}"]`);
  if (!current) return;
  current.classList.add('current');
  const box = body.getBoundingClientRect(), at = current.getBoundingClientRect();
  if (at.top < box.top || at.bottom > box.bottom) body.scrollTop += at.top - box.top - (box.height - at.height) / 2;
}
function yourMoveBlock(card) {
  const kind = card.kind || 'move';
  return `<div class="your-move kind-${kind}">
    <span class="label">${kind === 'fix' ? 'Fix' : kind === 'punish' ? 'Punish' : 'Your move'}</span>
    <b class="san">${esc(card.san)}</b>
    <p>${kind === 'fix' ? `You played <span class="tag bad">${esc(card.playedSan || '?')}</span>${card.loss ? `, losing ${(card.loss / 100).toFixed(1)}` : ''}. Stockfish’s choice replaces it.` : kind === 'punish' ? 'Your opponent just erred. This is the move that makes them pay.' : `${{ theory: 'Book move.', added: 'Added by you.' }[card.source] || 'Your own move.'}${card.seen ? ` You reached this in ${plural(card.seen, 'game')}.` : ''}`}</p>
  </div>`;
}
const maiaRating = () => state.settings.maiaRating || MAIA_RATING;
function ratingOptions() {
  return [3, 2].map(version => {
    const options = maiaRatings.filter(r => modelFor(r) === version).reverse().map(r =>
      `<option value="${r}" ${r === maiaRating() ? 'selected' : ''}>${ratingLabel(r)}</option>`).join('');
    return `<optgroup label="Maia-${version} · ${version === 3 ? 'Elo' : 'rating groups'}">${options}</optgroup>`;
  }).join('');
}

function insightMarkup() {
  const key = currentKey(), data = state.inspection?.key === key ? state.inspection : null;
  if (!data) return '<p class="fine">Stockfish, the Lichess opening explorer and Maia run on demand.</p>';
  const fen = currentFen(), out = [];
  const a = data.analysis;
  if (a) {
    const lines = a.variations?.length ? a.variations : [a];
    out.push(`<p><b>Stockfish · ${lines.length} candidate${lines.length === 1 ? '' : 's'}</b><small> Scores favour the side to move; +1.00 = one pawn. Lines are engine predictions, not forced play.</small></p><ol class="engine-lines">${lines.map(v => `<li><div class="eval"><strong>${v.mate !== undefined ? `#${esc(v.mate)}` : esc(((v.scoreCp ?? 0) / 100).toFixed(2))}</strong><span><b>${esc(sanOf(fen, v.bestMove || v.pv?.[0] || ''))}</b><small>depth ${esc(v.depth)}</small></span></div><p class="pv">${esc(variationText(fen, v.pv))}</p></li>`).join('')}</ol>`);
  }
  const t = data.theory;
  if (t) {
    if (t.userBook) out.push(`<p><b>Your book</b> · ${esc(t.total)} observations</p>${t.moves.map(m => `<div class="theory-row"><b>${esc(m.san)}</b><span>${esc(m.count)}×</span></div>`).join('') || '<p class="muted">Not in your book.</p>'}`);
    else {
      const total = (t.white || 0) + (t.draws || 0) + (t.black || 0);
      out.push(`<p><b>${esc(t.source === 'masters' ? 'Masters' : t.source === 'lichess' ? 'Lichess 2200+' : t.source)}</b> · ${esc(total.toLocaleString())} games</p><p class="fine">White wins / draws / Black wins · played = share of games from this position.</p>${(t.moves || []).slice(0, 30).map(m => {
        const n = m.white + m.draws + m.black;
        const percentages = wdlPercentages(m);
        const label = `${percentages[0]}% White wins / ${percentages[1]}% draws / ${percentages[2]}% Black wins`;
        return `<div class="theory-row"><b>${esc(m.san || m.uci)}</b><div class="wdl-detail"><span class="wdl" role="img" aria-label="${esc(label)}" title="${esc(label)}">${percentages.map((pct,i) => `<i class="${['w','d','b'][i]}" style="width:${pct}%">${pct >= 12 ? pct+'%' : ''}</i>`).join('')}</span><small>${percentages.join('% / ')}%</small></div><small>${esc(n.toLocaleString())}<br>${total ? (100*n/total).toFixed(0) : 0}% played</small></div>`;
      }).join('') || '<p class="muted">No games: out of theory in this database.</p>'}`);

    }
  }
  if (data.maia) {
    const rating = data.maiaRating;
    const rows = data.maia.slice(0, 5).map(m => {
      const pct = (100 * m.probability).toFixed(1);
      return `<div class="theory-row maia-row"><b>${esc(sanOf(fen, m.uci))}</b><span class="freq"><i style="width:${pct}%"></i></span><span>${pct}%</span></div>`;
    });
    out.unshift(`<p><b>Maia-${modelFor(rating)} · ${ratingLabel(rating)}</b> · ${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move</p>
      ${rows.length ? '<p class="fine">Predicted move frequency for equally rated players. Use Stockfish to check move quality.</p>' + rows.join('') : '<p class="fine">No legal moves in this position.</p>'}`);
  }
  return out.join('');
}

// ---------- Train ----------
function currentReview() {
  const active = activeCards();
  if (state.cram) {
    // A position dismissed mid-round simply drops out of it.
    const ids = new Set(active.map(c => c.id)), left = state.cram.filter(id => ids.has(id));
    state.cram = left.length ? left : null;
    if (state.cram) return active.find(c => c.id === left[0]);
  }
  return (state.reviewId && active.find(c => c.id === state.reviewId)) || queue()[0] || null;
}
/** A practice round over positions that are not due: soonest due first, grades leave the schedule alone. */
function startCram() {
  const due = new Set(dueCards().map(c => c.id));
  const ids = activeCards().filter(c => !due.has(c.id) && FOCUS[state.trainFocus][1](c)).sort((a, b) => a.due - b.due).slice(0, 20).map(c => c.id);
  if (!ids.length) return notify('Nothing to practise in this focus.', true);
  Object.assign(state, { cram: ids, view: 'train', trainMode: 'review', reviewId: null, answer: null, hint: false, undo: null, session: { done: 0, right: 0 } });
  render();
}
function viewTrain() {
  return `
    <header class="page-head"><div><h1>Train</h1><p class="sub">${state.trainMode === 'review' ? 'Find your repertoire move. Mistakes and punishments come first.' : 'Play your lines against the replies you actually face.'}</p></div>
      <div class="segmented" role="radiogroup" aria-label="Training mode"><button type="button" role="radio" aria-checked="${state.trainMode === 'review'}" data-train="review">Review</button><button type="button" role="radio" aria-checked="${state.trainMode === 'drill'}" data-train="drill">Play lines</button></div></header>
    ${state.trainMode === 'review' ? reviewMarkup() : drillMarkup()}`;
}
function reviewMarkup() {
  const c = currentReview(), q = state.cram || queue(), s = state.session, cram = Boolean(state.cram);
  const focus = cram ? '<button type="button" class="link" data-action="end-cram">End practice round</button>' : `<label class="focus">Focus<select id="train-focus">${Object.entries(FOCUS).map(([k, [label]]) => `<option value="${k}" ${state.trainFocus === k ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
  const undo = state.undo && !cram ? `<button type="button" class="link" data-action="undo-grade" title="Undo the last grade (U)">${icon('undo')}Undo</button>` : '';
  if (!c) {
    const elsewhere = state.trainFocus !== 'all' && dueCards().length;
    return `<div class="empty">${icon('check', 'big')}<h2>${elsewhere ? 'Nothing due in this focus' : state.cards.length ? 'All caught up' : 'No positions yet'}</h2>
      <p>${elsewhere ? `${plural(elsewhere, 'position')} are due elsewhere.` : state.cards.length ? `Next review ${esc(nextDue())}.` : 'Analyse your games first: each first mistake becomes a position to train.'}${s.done ? ` This session: ${s.right} of ${s.done} right (${Math.round(100 * s.right / s.done)}%).` : ''}</p>
      <div class="row">${elsewhere ? '<button type="button" class="button primary" data-focus="all">Review everything</button>' : state.cards.length ? '<button type="button" class="button primary" data-action="cram">Practise ahead</button><button type="button" class="button" data-train="drill">Play your lines</button>' : '<button type="button" class="button primary" data-view="home">Go to Home</button>'}${undo}</div>
      ${state.cards.length && !elsewhere ? '<p class="fine">Practising ahead goes through the positions due soonest without changing their schedule.</p>' : ''}</div>`;
  }
  const turn = c.fen.split(' ')[1], kind = c.kind || 'move', a = state.answer;
  const ctx = context(c.id), line = ctx ? moveText(ctx.sans, ctx.start) : '';
  const preview = a ? intervalPreview(c) : null;
  return `
    <div class="studio train">
      <section class="board-col"><div id="board" class="board" data-live></div>
        <div class="progress-line"><div class="row-between"><span>${s.done} done · ${q.length} left</span>${undo}</div><i class="meter"><i style="width:${(100 * s.done / Math.max(1, s.done + q.length)).toFixed(0)}%"></i></i></div></section>
      <section class="panel">
        <div class="prompt kind-${kind}">
          <span class="label">${cram ? 'Practice · ' : ''}${kind === 'fix' ? 'Fix a leak' : kind === 'punish' ? 'Punish it' : 'Your line'}</span>
          <h2>${a ? (a.revealed ? 'Answer' : a.correct ? 'Correct' : 'Not quite') : `${turn === 'w' ? 'White' : 'Black'} to move`}</h2>
          <p class="line" title="${esc(line)}">${line ? esc(line) : 'Starting position'}</p>
          ${!a ? `<p>${kind === 'fix' ? `You used to play <span class="tag bad">${esc(c.playedSan || '?')}</span> here.` : kind === 'punish' ? 'Your opponent just made a mistake.' : c.seen ? `You reached this in ${c.seen} game${c.seen === 1 ? '' : 's'}.` : ''} Play your move on the board.</p><div class="row"><button type="button" class="link" data-action="reveal">Show answer</button><button type="button" class="link" data-action="hint" ${state.hint ? 'disabled' : ''}>${icon('bulb')}Hint</button></div>`
    : `<div class="answer-line">${a.correct ? icon('check', 'ok') : a.revealed ? icon('eye', 'ok') : icon('x', 'no')}<span>${a.correct || a.revealed ? '' : `You played <b>${esc(a.san)}</b>. `}The move is <b class="san">${esc(c.san)}</b>.</span></div>
          <p class="fine">${{ theory: 'Book move you play.', added: 'A move you added.', 'your games': 'Your own move from your games.' }[c.source] || `Stockfish’s move${c.loss ? `; ${esc(c.playedSan)} lost ${(c.loss / 100).toFixed(1)} pawns` : ''}.`} <button type="button" class="link" data-open-key="${esc(c.id)}">Open in Repertoire</button></p>
          ${cram ? `<div class="grades two" role="group" aria-label="What next?"><button type="button" data-grade="again" class="grade-again"><b>Repeat</b><small>later this round</small><kbd>1</kbd></button><button type="button" data-grade="good" class="grade-good"><b>Next</b><small>schedule unchanged</small><kbd>2</kbd></button></div>` : `<div class="grades" role="group" aria-label="How well did you know it?">${['again', 'hard', 'good', 'easy'].map((g, i) => `<button type="button" data-grade="${g}" class="grade-${g}"><b>${g[0].toUpperCase() + g.slice(1)}</b><small>${esc(preview[g])}</small><kbd>${i + 1}</kbd></button>`).join('')}</div>`}`}
        </div>
        ${focus}
      </section>
    </div>`;
}
function drillMarkup() {
  const d = state.drill, has = (state.graph.lines || []).some(l => l.moves.length);
  if (!has) return `<div class="empty">${icon('play', 'big')}<h2>No lines yet</h2><p>Import and analyse games to play through your repertoire.</p></div>`;
  const messages = { exhausted: ['End of your line', 'You know this branch to the end.'], refutation: ['Punished', 'You found the refutation.'], refuted: ['Refuted', 'That move was a mistake in your games, and here is how it gets punished.'], 'off-book': ['Out of your repertoire', state.drillTree === 'consolidated' ? 'That is not your repertoire move here.' : 'That is not a move from your games.'], 'missed-refutation': ['Missed punishment', 'Your opponent erred and the punishing move was available.'] };
  const msg = d?.outcome ? messages[d.outcome] : null;
  const expected = d?.expected?.map(uci => sanOf(d.previousFen, uci)).join(', ');
  return `
    <div class="studio train">
      <section class="board-col"><div id="board" class="board" data-live></div></section>
      <section class="panel">
        <div class="segmented" role="radiogroup" aria-label="Play as">${['w', 'b'].map(s => `<button type="button" role="radio" aria-checked="${state.drillSide === s}" data-drill-side="${s}"><img src="./pieces/${s}k.svg" alt="">${s === 'w' ? 'White' : 'Black'}</button>`).join('')}</div>
        ${state.cards.length ? `<div class="tree-switch"><div class="segmented" role="radiogroup" aria-label="Lines to play">${[['all', 'With mistakes'], ['consolidated', 'Correct lines only']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${state.drillTree === k}" data-drill-tree="${k}">${l}</button>`).join('')}</div></div>` : ''}
        <div class="prompt" id="drill-status" role="status">
          <h2>${d ? (msg ? esc(msg[0]) : 'Your move') : 'Ready'}</h2>
          <p>${d ? (msg ? esc(msg[1]) : 'Opponents reply as often as they did in your games.') : state.drillTree === 'consolidated' ? 'Play the consolidated tree: only your repertoire move counts, and opponents answer with the sound replies you met.' : 'Play your repertoire against the replies you meet most. Lines end at the first mistake and its punishment.'}${expected ? ` Expected: <b>${esc(expected)}</b>.` : ''}</p>
          ${d?.moves.length ? `<p class="line">${esc(moveText(d.moves.map(m => m.san), rootFen()))}</p>` : ''}
          <button type="button" class="button primary" data-action="start-drill" ${occupied() ? 'disabled' : ''}>${icon('play')}${d ? 'Play again' : 'Start'}</button>
        </div>
      </section>
    </div>`;
}

// ---------- Games ----------
function gameRow({ g, line: pruned, color, outcome }) {
  const leak = pruned?.mistakePly !== undefined ? `<span class="tag ${pruned.mistakeBy === 'you' ? 'bad' : 'good'}">${pruned.mistakeBy === 'you' ? 'your slip' : 'their slip'} move ${Math.floor(pruned.mistakePly / 2) + 1}</span>` : pruned?.pending ? '<span class="tag">unfinished</span>' : '';
  return `<li data-key="${g.game}"><span class="result ${outcome}">${outcome ? outcome[0].toUpperCase() : esc(g.result || '*')}</span><span class="players">${color ? `<img src="./pieces/${color}k.svg" alt="${color === 'w' ? 'White' : 'Black'}">` : ''}<span><b>${esc(g.white || '?')}</b> – <b>${esc(g.black || '?')}</b>${g.opening || g.eco || g.variation ? `<small>${esc([g.eco, g.opening, g.variation].filter(Boolean).join(' · '))}</small>` : ''}</span></span>${leak}${pruned ? `<button type="button" class="link" data-open-game="${g.game}">${pruned.mistakePly !== undefined ? 'see slip' : 'see line'}</button>` : ''}${g.gameId ? `<a href="${esc(g.gameId)}" target="_blank" rel="noopener" class="link">open</a>` : ''}</li>`;
}
function gameControls() {
  const select = (key, label, options) => `<label>${label}<select id="${key}">${options.map(([value, name]) =>
    `<option value="${value}" ${state[key] === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label>`;
  return `<div class="game-controls">
    <label>Search games<input id="game-search" type="search" value="${esc(state.gameSearch)}" placeholder="Player, opening, ECO…" aria-keyshortcuts="/" title="Press / to search"></label>
    ${select('gameSide', 'Your side', [['', 'Any side'], ['w', 'White'], ['b', 'Black']])}
    ${select('gameResult', 'Result', [['', 'All results'], ['win', 'Wins'], ['draw', 'Draws'], ['loss', 'Losses']])}
    ${select('gameSlip', 'First mistake', [['', 'All games'], ['you', 'Your slip'], ['opponent', 'Their slip']])}
    <button type="button" class="button small" id="clear-games" data-action="clear-games">Clear filters</button>
  </div>`;
}
function gameCount(total) {
  return total ? `Showing ${Math.min(state.gameLimit, total)} of ${total} · newest first`
    : (state.sourceGraph || state.graph).games ? 'No matches. Try clearing the filters.' : 'No games yet.';
}
function gamesMarkup() {
  const found = gameMatches();
  return `<p class="fine" id="game-count" aria-live="polite">${gameCount(found.length)}</p>
    <ul class="game-list">${found.slice(0, state.gameLimit).map(gameRow).join('')}</ul>
    ${found.length > state.gameLimit ? '<button type="button" class="button small" data-action="more-games">Show more games</button>' : ''}`;
}
function viewGames() {
  const source = state.sourceGraph || state.graph;
  const a = archiveOptions(state.archive);
  const speeds = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Classical']];
  return `
    <header class="page-head"><div><h1>Games</h1><p class="sub">${source.games.toLocaleString('en')} imported${state.profile ? ` · ${esc(state.profile.platform === 'lichess' ? 'Lichess' : 'Chess.com')} ${esc(state.profile.username)}` : ''}</p></div></header>
    <div class="games-grid">
      <section class="card">
        <h2>From Lichess or Chess.com</h2>
        ${connectForm(true)}
        <details class="options" id="archive-options"><summary>Filters and large archives</summary>
          <form id="archive-form" class="form-grid">
            <label>How many<select name="history">${[['100', 'Latest 100'], ['300', 'Latest 300'], ['1000', 'Latest 1,000'], ['all', 'Everything']].map(([k, l]) => `<option value="${k}" ${a.history === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label>Longer than (moves)<input name="minMoves" type="number" min="0" max="1024" value="${esc(a.minMoves)}"></label>
            <fieldset class="speeds"><legend>Time controls</legend>${speeds.map(([k, l]) => `<label class="check"><input type="checkbox" name="speed" value="${k}" ${a.timeControls.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</fieldset>
            <label>From<input name="from" type="date" value="${esc(a.from)}"></label><label>To<input name="to" type="date" value="${esc(a.to)}"></label>
            <label class="wide">Processing<select name="processing"><option value="browser">On this device</option><option value="cloud">Cloudflare backend (Lichess, resumable)</option></select></label>
          </form>
          ${state.cloudJob ? '<div class="row"><button type="button" class="button small" data-action="resume-cloud">Resume cloud job</button><button type="button" class="button small" data-action="delete-cloud">Delete cloud job</button></div>' : ''}
          <p class="fine">Dates are UTC. Chess.com Daily games are skipped. Very large archives can exceed browser limits: the import stops without losing earlier games. For huge archives see the native tool in PROCESSING.md.</p>
        </details>
      </section>
      <section class="card">
        <h2>Paste or upload PGN</h2>
        <label class="sr-only" for="pgn">PGN</label>
        <textarea id="pgn" placeholder="[Event &quot;…&quot;]&#10;1. e4 e5 2. Nf3 …" ${occupied() ? 'disabled' : ''}>${esc(state.draft)}</textarea>
        <p class="fine">Appends to your existing games without replacing your workspace. Choose multiple PGNs, up to 10 MB each; duplicates are skipped. Your primary username stays unchanged (Settings → Train: both colours).</p>
        <div class="row"><button type="button" class="button primary" data-action="import" ${occupied() ? 'disabled' : ''}>Add games</button><label class="button" for="pgn-file">${icon('upload')}Upload PGNs<input id="pgn-file" type="file" accept=".pgn,.txt" multiple class="sr-only" ${occupied() ? 'disabled' : ''}></label>${!source.games ? '<button type="button" class="link" data-action="sample">Sample games</button>' : ''}</div>
        <label class="check"><input id="auto-analyse-pgn" type="checkbox" ${state.autoAnalysePgn ? 'checked' : ''}>Analyse after adding PGNs</label>
      </section>
    </div>
    <section class="card">
      <header class="row-between"><h2>Imported games</h2><div class="row">${source.games ? `<button type="button" class="button primary small" data-action="grow" ${occupied() ? 'disabled' : ''}>${icon('bolt')}Analyse</button>` : ''}</div></header>
      ${source.games ? gameControls() : ''}
      <div id="game-results">${gamesMarkup()}</div>
      ${source.warnings?.length ? `<details class="options"><summary>${source.warnings.length} skipped game${source.warnings.length === 1 ? '' : 's'}</summary><ul class="fine">${source.warnings.slice(-30).map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
    </section>`;
}

// ---------- dialogs ----------
/** Dialogs are written when they open, so they always show the current state, and removed when they close. */
function openDialog(html) {
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  document.body.insertAdjacentHTML('beforeend', html);
  const dialog = document.body.lastElementChild;
  dialog.showModal();
  return dialog;
}
function lichessAccount() {
  const user = account();
  return user ? `<div class="row-between"><span>Signed in to Lichess as <b>${esc(user.username)}</b></span><button type="button" class="button small" data-action="sign-out">Sign out</button></div>`
    : `<button type="button" class="button small" data-action="sign-in" ${occupied() ? 'disabled' : ''}>Sign in with Lichess</button>
      <p class="fine">Optional. It opens the 2200+ player database as an opening reference and downloads your own games faster. You sign in on lichess.org: this app never sees your password and asks for no permissions.</p>`;
}
function settingsDialog() {
  const s = state.settings;
  const num = (k, label, min, max, step, hint = '') => `<label>${label}<input name="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${esc(s[k])}" required>${hint ? `<small>${hint}</small>` : ''}</label>`;
  return `<dialog id="settings-dialog" class="sheet" aria-label="Settings"><form id="settings-form" method="dialog">
    <header><h2>Settings</h2><button type="button" class="ghost-icon" data-action="close-dialog" aria-label="Close">${icon('x')}</button></header>
    <div class="sheet-body">
      ${helpMarkup()}
      <section><h3>You</h3>
        <label>Your username<input name="username" maxlength="40" value="${esc(s.username)}" placeholder="Name as it appears in your PGNs"><small>Only your moves become repertoire; the other side’s moves become replies to prepare for.</small></label>
        <div id="lichess-account" aria-live="polite">${lichessAccount()}</div>
        <label>Train<select name="trainSide">${[['both', 'Both colours'], ['white', 'White only'], ['black', 'Black only']].map(([k, l]) => `<option value="${k}" ${s.trainSide === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${num('newPerDay', 'New positions per day', 0, 500, 1)}
      </section>
      <section><h3>Analysis</h3>
        ${num('depth', 'Stockfish depth', 4, 20, 1, 'Higher is slower and more accurate.')}
        ${num('mistakeCp', 'Mistake threshold (centipawns)', 1, 500, 1, '100 centipawns = 1 pawn. Moves that lose more than this count as mistakes.')}
        <label>Skip the first moves<input name="skipMoves" type="number" min="0" max="40" step="1" value="${Math.ceil(s.skipPlies / 2)}" required><small>Moves of each game accepted without an engine check: 0 checks everything, 5 starts at move 6. Saves time on openings you trust; mistakes inside the skipped moves are not found.</small></label>
        <label>Opening reference<select id="theory-source" name="source">${[['masters', 'Lichess Masters'], ['lichess', 'Lichess 2200+ players (needs the Lichess sign-in)'], ['book', 'Your own book PGN'], ['none', 'None (engine only)']].map(([k, l]) => `<option value="${k}" ${state.source === k ? 'selected' : ''}>${l}</option>`).join('')}</select><small>Stockfish judges first. A move it rejects still counts as sound if the reference shows it is well known and scores normally. With your own book it is enough that your move is in it.</small></label>
        <label class="file-line">${icon('book')}<span>${state.book ? `${state.book.games} book games loaded` : 'Import a book PGN'}</span><input type="file" id="book-file" accept=".pgn,.txt" class="sr-only"></label>
        <label>Maia rating<select name="maiaRating">${ratingOptions()}</select><small>Maia-2 groups ratings from 2000 upward. Choose 2100–2800 for individual Maia-3 predictions. Both players use the selected rating.</small></label>
        <details><summary>More analysis options</summary><div class="form-grid">
          ${num('maxPly', 'Analyse up to ply (half-move)', 2, 160, 1)}${num('theoryPlies', 'Use the opening reference up to ply', 0, 40, 1)}${num('minTheoryGames', 'Min theory games', 1, 1000000, 1)}${num('maxTheoryDrop', 'Max expected-score drop', 0, 0.5, 0.01)}
        </div>
        <label>Cloud backend<input name="cloudUrl" type="url" value="${esc(s.cloudUrl || DEFAULT_CLOUD_URL)}"></label></details>
      </section>
      <section><h3>Appearance</h3>
        <div class="segmented" role="radiogroup" aria-label="Theme">${['auto', 'light', 'dark'].map(t => `<label><input type="radio" name="theme" value="${t}" ${s.theme === t ? 'checked' : ''}><span>${t[0].toUpperCase() + t.slice(1)}</span></label>`).join('')}</div>
        <div class="segmented" role="radiogroup" aria-label="Board colours">${BOARD_THEMES.map(t => `<label><input type="radio" name="boardTheme" value="${t}" ${s.boardTheme === t ? 'checked' : ''}><span><i class="swatch" data-board="${t}"></i>${t[0].toUpperCase() + t.slice(1)}</span></label>`).join('')}</div>
      </section>
      <section><h3>Your data</h3>
        <p class="fine">Everything stays in this browser. Back up regularly: clearing site data deletes it.</p>
        <div class="data-buttons">
          <button type="button" class="button small" data-action="backup">${icon('download')}Backup (JSON)</button>
          <label class="button small" for="restore-file">${icon('upload')}Restore<input id="restore-file" type="file" accept=".json" class="sr-only"></label>
          <button type="button" class="button small" data-action="export-dialog">${icon('share')}Export PGN, Anki, CSV…</button>
        </div>
        <button type="button" class="link danger" data-action="reset">Delete games, repertoire and progress</button>
      </section>
      <p class="fine"><a href="./credits.html" target="_blank" rel="noopener">Credits and licences</a> · Stockfish 17.1 runs on this device. Engine scores depend on depth; theory statistics are not proofs.</p>
    </div>
    <footer><button type="button" class="button" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">Save</button></footer>
  </form></dialog>`;
}
function exportDialog() {
  const x = state.exportOptions;
  return `<dialog id="export-dialog" class="sheet" aria-label="Export"><form id="export-form" method="dialog">
    <header><h2>Export</h2><button type="button" class="ghost-icon" data-action="close-dialog" aria-label="Close">${icon('x')}</button></header>
    <div class="sheet-body">
      <section><h3>Repertoire as PGN</h3>
        <div class="choice" role="radiogroup" aria-label="Content">
          <label><input type="radio" name="content" value="consolidated" ${x.content === 'consolidated' ? 'checked' : ''}><span><b>Consolidated tree</b><small>Correct moves only: your move in every position and the sound replies you met. No mistakes, no refutations. The quick way into a study or another trainer.</small></span></label>
          <label><input type="radio" name="content" value="full" ${x.content === 'full' ? 'checked' : ''}><span><b>Analysed lines</b><small>Every line up to its first mistake and the move that punishes it.</small></span></label>
        </div>
        <div class="form-grid">
          <label>Colour<select name="side">${[['both', 'White and Black'], ['w', 'White'], ['b', 'Black']].map(([k, l]) => `<option value="${k}" ${x.side === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Layout<select name="layout">${[['tree', 'One game with variations'], ['lines', 'One game per line']].map(([k, l]) => `<option value="${k}" ${x.layout === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label data-consolidated>Replies met at least<input name="minReplies" type="number" min="1" max="1000" step="1" value="${esc(x.minReplies)}"><small>Raise it to leave out replies you rarely face.</small></label>
          <label class="check" data-consolidated><input type="checkbox" name="annotate" ${x.annotate ? 'checked' : ''}>Comment each fix with the move it replaces</label>
          <label class="check wide" id="export-branch" hidden><input type="checkbox" name="branch"><span>Only lines through <b></b></span></label>
        </div>
        <p class="fine" id="export-stats" role="status"></p>
        <pre id="export-preview" class="pgn-preview" tabindex="0" aria-label="PGN preview"></pre>
        <div class="row"><button type="button" class="button primary" data-action="export-pgn">${icon('download')}Download PGN</button><button type="button" class="button" data-action="export-copy">Copy</button></div>
      </section>
      <section><h3>Cards</h3>
        <p class="fine">${plural(activeCards().length, 'position')} with your move, for spaced repetition elsewhere.</p>
        <div class="row"><button type="button" class="button small" data-action="export-anki" ${state.cards.length ? '' : 'disabled'}>Anki deck</button><button type="button" class="button small" data-action="export-csv" ${state.cards.length ? '' : 'disabled'}>CSV</button></div>
      </section>
      <p class="fine">For a complete copy of your games, repertoire and review progress, use Backup in Settings.</p>
    </div>
  </form></dialog>`;
}
function maiaDialog(rating) {
  const version = modelFor(rating);
  return `<dialog id="maia-dialog" class="mini" aria-label="Maia predictions"><h2>Load Maia-${version} · ${ratingLabel(rating)}?</h2><p>Up to ${Math.round((models[version].bytes + MAIA_RUNTIME_BYTES) / 1_000_000)} MB including the shared runtime. Your browser can reuse cached files.</p><p>Predictions run on this device. Your position stays private. The model estimates what a player might choose, with no guarantee of playing strength.</p><div class="row end"><button type="button" class="button" data-action="close-dialog">Cancel</button><button type="button" class="button primary" data-action="load-maia">Load Maia</button></div></dialog>`;
}

// ---------- board per view ----------
function mountViewBoard() {
  const el = $('#board');
  if (!el) { board = null; return; }
  let options;
  if (state.view === 'repertoire') {
    const fen = currentFen(), turn = fen.split(' ')[1], card = cardFor(currentKey()), arrows = [];
    if (card && turn === state.side) {
      arrows.push({ from: card.uci.slice(0, 2), to: card.uci.slice(2, 4), kind: card.kind === 'punish' ? 'punish' : 'good', weight: 1 });
      if (card.played) arrows.push({ from: card.played.slice(0, 2), to: card.played.slice(2, 4), kind: 'bad', weight: 0.5 });
    } else {
      const edges = continuations(), max = Math.max(1, ...edges.map(e => e.count));
      for (const e of edges.slice(0, 4)) arrows.push({ from: e.uci.slice(0, 2), to: e.uci.slice(2, 4), kind: 'reply', weight: 0.3 + 0.7 * e.count / max });
    }
    const ucis = pathUcis() || [], lastUci = ucis.at(-1);
    options = { fen, flipped: (state.side === 'b') !== state.flipped, interactive: !occupied() && state.tree === 'all', arrows, last: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null, onMove: addOwnMove };
  } else if (state.view === 'train' && state.trainMode === 'review') {
    const c = currentReview(); if (!c) return;
    const a = state.answer, arrows = [];
    if (a) { arrows.push({ from: c.uci.slice(0, 2), to: c.uci.slice(2, 4), kind: 'good', weight: 1 }); if (!a.correct && a.uci) arrows.push({ from: a.uci.slice(0, 2), to: a.uci.slice(2, 4), kind: 'bad', weight: 0.5 }); }
    options = { fen: c.fen, flipped: c.fen.split(' ')[1] === 'b', interactive: !a, arrows, marks: state.hint && !a ? { [c.uci.slice(0, 2)]: 'hint' } : {}, onMove: answerReview };
  } else if (state.view === 'train') {
    const d = state.drill, fen = d?.fen || rootFen(), arrows = [];
    if (d?.outcome && d.expected?.length) for (const u of d.expected) arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: 'good', weight: 0.8 });
    const last = d?.moves.at(-1)?.uci;
    options = { fen, flipped: (d?.side || state.drillSide) === 'b', interactive: Boolean(d && !d.outcome && d.turn === d.side) && !occupied(), arrows, last: last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null, onMove: drillMove };
  }
  if (!options) board = null;
  else if (board?.root === el) board.update(options);
  else board = mountBoard(el, options);
}

// ---------- actions ----------
async function addOwnMove(uci) {
  try {
    const key = currentKey(), known = continuations().find(e => e.uci === uci);
    if (known) { state.path.push(known.to); state.inspection = null; return render(); }
    state.graph = addMove(state.graph, key, uci);
    // The archive keeps the addition too: the next analysis starts from there.
    state.sourceGraph = (state.sourceGraph || new Archive(state.graph)).with({ root: state.graph.root, fen: rootFen(), moves: [...(pathUcis() || []), uci], white: state.side === 'w' ? you() : '', black: state.side === 'b' ? you() : '' });
    const edge = state.graph.nodes[key].edges.find(e => e.uci === uci);
    state.path.push(edge.to); state.inspection = null; state.reforge = state.cards.length > 0;
    await commit();
    notify(`Added ${edge.san} to your repertoire. Analyse again to check it with Stockfish.`);
  } catch (e) { notify(e.message, true); }
}
async function removeOwnMove(uci) {
  try {
    const key = currentKey(), san = sanOf(currentFen(), uci);
    state.graph = removeMove(state.graph, key, uci);
    state.sourceGraph = state.sourceGraph?.without(key, uci);
    state.inspection = null; state.reforge = state.cards.length > 0;
    await commit();
    notify(`Removed ${san}.`);
  } catch (e) { notify(e.message, true); }
}
async function answerReview(uci) {
  const c = currentReview(); if (!c || state.answer) return;
  state.reviewId = c.id;
  state.answer = { uci, san: sanOf(c.fen, uci), correct: uci === c.uci }; state.hint = false;
  render();
  $('.prompt')?.scrollIntoView?.({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
async function grade(g) {
  const c = currentReview(); if (!c || !state.answer) return;
  if (state.cram) {
    const [, ...rest] = state.cram;
    state.session.done++; state.session.right += state.answer.correct ? 1 : 0;
    state.cram = g === 'again' ? [...rest, c.id] : rest;
    state.answer = null; state.hint = false; state.reviewId = null;
    if (!state.cram.length) { const { done, right } = state.session; state.cram = null; state.session = { done: 0, right: 0 }; render(); return notify(`Practice round done: ${right} of ${done} right. Your schedule is unchanged.`); }
    return render();
  }
  const fresh = !c.repetitions && !c.lapses && !c.reviewed;
  state.cards = state.cards.map(x => x.id === c.id ? { ...reviewCard(x, g), reviewed: true } : x);
  state.reviewLog.push({ t: Date.now(), id: c.id, grade: g, correct: state.answer.correct, fresh });
  state.undo = { card: c, right: state.answer.correct ? 1 : 0 };
  state.session.done++; state.session.right += state.undo.right;
  state.answer = null; state.reviewId = null; state.hint = false;
  await commit();
}
function drillMove(uci) {
  try {
    state.drill = advanceDrill(state.drill, uci);
    render();
    const d = state.drill;
    if (!d.outcome && d.turn !== d.side) setTimeout(() => { const reply = chooseDrillReply(drillChoices(state.drill)); if (reply && state.drill === d) { state.drill = advanceDrill(d, reply); render(); } }, 380);
  } catch (e) { notify(e.message, true); }
}
function startDrillSession() {
  const compact = state.drillTree === 'consolidated' && state.cards.length > 0;
  state.drill = startDrill(compact ? tree(state.drillSide).graph : state.graph, state.drillSide, state.graph.root);
  if (!compact && you()) state.drill.lines = linesForSide(state.drill.lines, state.drillSide, you());
  if (!state.drill.lines.length) state.drill.outcome = 'exhausted';
  render();
  const d = state.drill;
  if (!d.outcome && d.turn !== d.side) setTimeout(() => { const reply = chooseDrillReply(drillChoices(d)); if (reply && state.drill === d) { state.drill = advanceDrill(d, reply); render(); } }, 380);
}

async function importText(text, isBook = false, duringTask = false) {
  if (occupied() && !duringTask) return;
  // Parsing takes a while for big files: always run as a task, with progress and a way to cancel.
  if (!duringTask) { let done; await task(isBook ? 'Loading reference book' : 'Adding games', async () => { done = await importText(text, isBook, true); }); return done; }
  const signal = state.controller?.signal;
  try {
    if (new TextEncoder().encode(text).byteLength > 10 * 1024 * 1024) throw new Error('PGN limit is 10 MB per file. Split the file first.');
    if (isBook && state.book && !confirm('Replace your existing reference book?')) return;
    const before = state.sourceGraph || state.graph;
    const result = await importPgnGently(text, isBook ? undefined : before, { deduplicate: !isBook, signal, onProgress: (done, total) => updateProgress(`${done.toLocaleString()} of ${total.toLocaleString()} games read`) });
    if (result.games <= (isBook ? 0 : before.games)) { if (!isBook && !result.warnings?.length) { notify('No new games: duplicates skipped.'); return false; } throw new Error(`No valid new games found. ${result.warnings?.at(-1) || 'Check the PGN notation.'}`); }
    const archive = new Archive(result);
    let identity = '';
    if (isBook) recut({ book: archive, source: 'book' });
    else { state.sourceGraph = archive; if (!state.cards.length) state.graph = archive; identity = adoptIdentity(archive); }
    state.draft = isBook ? state.draft : '';
    contextCache.clear(); state.revision++;
    await commit();
    notify(isBook ? `Book loaded: ${plural(result.games, 'game')}. It is your opening reference now.${state.reforge ? ' Analyse again on Home to apply it to your repertoire.' : ''}` : `Added ${plural(result.games - before.games, 'game')}.${result.warnings?.length ? ` ${result.warnings.length} skipped.` : ''}${identity} Analyse them to grow your repertoire.`);
    return true;
  } catch (e) { notify(signal?.aborted ? 'Cancelled. No games were added.' : `Import failed: ${e.message}`, true); }
}
function adoptIdentity(graph) {
  if (state.settings.username) return '';
  const id = detectIdentity(graph.lines);
  if (!id) return '';
  state.settings = { ...state.settings, username: id.name };
  return ` Playing as ${id.name} (in ${Math.round(id.share * 100)}% of games); change it in Settings.`;
}

async function task(label, fn, failure = '') {
  if (occupied()) return;
  state.busy = true; state.task = label; state.controller = new AbortController(); state.progress = null; state.error = ''; render();
  try { await fn(state.controller.signal); }
  catch (e) { closeEngine(); notify(state.controller?.signal.aborted ? 'Cancelled. Nothing was lost; analysed positions are remembered.' : (failure && failure + ': ') + e.message, true); }
  finally { unloadLater(); state.busy = false; state.controller = null; state.revision++; settle(); refresh(); }
}
// Long-running jobs (archive import, analysis) run in the background: the user can keep
// browsing and training existing cards while they work. Engine-based actions and anything
// that mutates the shared graph are gated by occupied() until the job finishes.
async function backgroundTask(label, fn) {
  if (occupied()) return false;
  state.background = true; state.task = label; state.backgroundController = new AbortController(); state.progress = null; state.error = ''; render();
  const signal = state.backgroundController.signal;
  try { await fn(signal); return true; }
  catch (e) { notify(signal.aborted ? 'Cancelled. Everything processed so far is kept.' : e.message, true); return false; }
  finally { closeEngine(); unloadLater(); state.background = false; state.backgroundController = null; state.task = ''; state.progress = null; state.revision++; settle(); refresh(); }
}
function paintTaskbar() {
  const bar = $('.taskbar');
  if (!bar) return;
  if (!occupied()) return bar.remove();
  paint(bar, taskStatus());
}
let progressFrame = 0;
/** Progress can come in hundreds of steps a second; the bar shows one per frame. */
function updateProgress(p) {
  state.progress = { ...state.progress, ...(typeof p === 'string' ? { text: p } : { text: '', ...p }) };
  progressFrame ||= requestAnimationFrame(() => { progressFrame = 0; paintTaskbar(); });
}
let unloading = 0;
/** Stockfish, loaded when the first position needs it. */
async function engine(signal) {
  clearTimeout(unloading);
  if (state.engine) return state.engine;
  let listener;
  const cancelled = new Promise((_, reject) => { listener = () => reject(new DOMException('Cancelled', 'AbortError')); signal.addEventListener('abort', listener, { once: true }); });
  const loading = createEngine(m => { if (!signal.aborted) updateProgress(m); }).then(e => { if (signal.aborted) { e.close(); throw new DOMException('Cancelled', 'AbortError'); } state.engine = e; return e; });
  try { return await Promise.race([loading, cancelled]); } finally { signal.removeEventListener('abort', listener); }
}
function closeEngine() { state.engine?.close(); state.engine = null; }
// What was loaded for one question answers the next much sooner, but holds 100 MB (Stockfish) to 400 (Maia-2).
// It goes after two minutes without a question, or when the app is left.
function unload() { closeEngine(); releaseMaia(); }
function unloadLater() { clearTimeout(unloading); unloading = setTimeout(unload, 120000); }
document.addEventListener('visibilitychange', () => { if (document.hidden && !occupied()) unload(); });
function bookTheory(fen) {
  const node = state.book?.nodes[positionKey(fen)];
  const moves = (node?.edges || []).map(e => ({ ...e, white: e.white || 0, draws: e.draws || 0, black: e.black || 0 }));
  return { source: 'User PGN results', book: true, white: moves.reduce((n, m) => n + m.white, 0), draws: moves.reduce((n, m) => n + m.draws, 0), black: moves.reduce((n, m) => n + m.black, 0), moves };
}
/** What an online reference has on a position: as remembered, or by asking. */
async function reference(fen, source, signal) {
  const answers = state.theoryCache[source] ||= {}, key = positionKey(fen);
  if (!answers[key]) {
    try { answers[key] = await getTheory(fen, source, signal); } catch (e) { throw new Error(`Theory unavailable (${source}): ${e.message}`); }
    cacheRevision++;
  }
  return answers[key];
}
/** The repertoire is cut by these: until the next analysis it still reflects the old values. */
const cutBy = () => [state.source, state.source === 'book' && state.book, ...['username', 'trainSide', 'mistakeCp', 'depth', 'maxPly', 'skipPlies', 'theoryPlies', 'minTheoryGames', 'maxTheoryDrop'].map(k => state.settings[k])];
/** Change them; true if that leaves the repertoire out of date. */
function recut(changes) {
  const before = cutBy();
  Object.assign(state, changes);
  const outdated = state.cards.length > 0 && !unchanged(before, cutBy());
  state.reforge ||= outdated;
  return outdated;
}
/** What has been learnt of a card. */
const learnt = ({ due, interval, ease, repetitions, lapses, reviewed }) => ({ due, interval, ease, repetitions, lapses, reviewed });
/** Take over what an analysis found. What has been learnt stays with its move, and the user where they are. */
function adopt({ graph, cards, mistakes, stats }, games, cut) {
  const old = new Map(state.cards.map(c => [c.id, c])), training = state.view === 'train' ? currentReview() : null;
  state.cards = cards.map(c => { const o = old.get(c.id); old.delete(c.id); return o?.uci === c.uci ? { ...c, ...learnt(o) } : c; });
  // The cards of games that have to wait stay, or all that has been learnt of them would be lost.
  if (stats.pending) state.cards.push(...old.values());
  Object.assign(state, { graph, mistakes, grownAt: Date.now(), grownGames: games, reforge: !unchanged(cut, cutBy()), unfinished: stats.pending, revision: state.revision + 1 });
  contextCache.clear(); clampPath();
  const stays = card => state.cards.some(c => c.id === card?.id && c.uci === card.uci);
  if (stays(training)) state.reviewId = training.id; else Object.assign(state, { reviewId: null, answer: null, hint: false });
  if (!stays(state.undo?.card)) state.undo = null;
}
const FORGING = 'Forging your repertoire';
/**
 * Analyse every game. Stockfish judges first. What it rejects is looked up in the opening reference meanwhile, at a
 * second each, and the games that wait for an answer are finished in a pass of their own.
 */
async function grow() {
  const source = state.sourceGraph || state.graph;
  if (!source.games) return;
  await backgroundTask(FORGING, async signal => {
    const ref = state.source, online = ref === 'masters' || ref === 'lichess', cut = cutBy(), cache = state.analysisCache;
    // A finished repertoire that was made with other settings stays until the new one is complete.
    const stands = state.cards.length > 0 && !state.unfinished && state.reforge;
    if (ref === 'book') {
      if (!state.book) throw new Error('No book loaded. Import a book PGN in Settings or choose another opening reference.');
      await state.book.wake(signal);
    }
    const settings = { ...state.settings, ...(ref === 'none' && { theoryPlies: 0 }) }, checkpoint = checkpointer(15000);
    const report = p => { updateProgress({ ...p, asked: enquiry.asked, heard: enquiry.heard }); checkpoint(); };
    const enquiry = createEnquiry(fen => reference(fen, ref, signal), { signal, onAnswer: report });
    report({ lines: 0, totalLines: source.lines.length });
    let analyzed = 0, result, heard;
    do {
      if (enquiry.open) {
        // What is settled can be used while the last answers come in.
        if (!stands) { adopt(result, source.games, cut); refresh(); save(); }
        await Promise.race([enquiry.settled(), sleep(60000, signal)]);
      }
      const before = analyzed, again = Boolean(result);
      result = null; heard = enquiry.heard;
      result = await backsolve(source, { settings, signal, cache, theoryCache: online ? (state.theoryCache[ref] ||= {}) : {}, budget: 50000 - before, annotate: false,
        onCacheChange: () => { cacheRevision++; },
        evaluate: async (fen, s) => {
          if (signal.aborted) throw new Error('Cancelled');
          // Only the verdict is kept: the principal variations of every position would outweigh the repertoire.
          const { bestMove, scoreCp, mate, depth, source } = await (await engine(signal)).evaluate(fen, s);
          return mate === undefined ? { bestMove, scoreCp, depth, source } : { bestMove, scoreCp, mate, depth, source };
        },
        theory: ref === 'book' ? bookTheory : undefined, ask: online ? enquiry.ask : undefined,
        onProgress: p => report(again ? { analyzed: before + p.analyzed } : p) });
      analyzed += result.stats.analyzed;
    } while (result.stats.pending && (enquiry.open || enquiry.heard > heard));
    const { pending, yourMistakes, opponentMistakes } = result.stats, { failure } = enquiry;
    if (!stands || !failure) { adopt(result, source.games, cut); await save(); navigator.storage?.persist?.().catch(() => {}); }
    if (failure) throw new Error(`${failure.message.replace(/\.?$/, '.')} ${stands ? 'Your repertoire is unchanged: try again' : `${plural(pending, 'game')} still to finish: continue on Home`} later, or choose another opening reference in Settings.`);
    notify(`${pending ? `Paused after ${analyzed.toLocaleString()} new positions: ${plural(pending, 'game')} still to finish. Analyse again to continue where it stopped. So far` : 'Repertoire ready'}: ${state.cards.length} positions, ${yourMistakes} of your mistakes and ${opponentMistakes} opponent slips found.`);
  });
}
async function importRemote({ platform, username }, sync = false) {
  const form = $('#archive-form'), data = form ? new FormData(form) : null;
  const history = data?.get('history') || $('#connect-history')?.value || state.archive?.history || 'all';
  const maxGames = history === 'all' ? Infinity : Number(history);
  const minMoves = Number(data?.get('minMoves') ?? state.archive?.minMoves ?? 0);
  const timeControls = data ? data.getAll('speed') : state.archive?.timeControls || ['bullet', 'blitz', 'rapid', 'classical'];
  const dates = data ? ['from', 'to'].map(k => data.get(k) || '') : [state.archive?.from || '', state.archive?.to || ''];
  let since = dates[0] ? Date.parse(dates[0] + 'T00:00:00Z') : undefined;
  const until = dates[1] ? Date.parse(dates[1] + 'T23:59:59.999Z') : undefined;
  // Always replay the selected history with deduplication. A timestamp cursor loses old
  // games after a limited, filtered or capacity-stopped import.
  if (!/^[\w-]{1,30}$/.test(username) || !timeControls.length || since > until) return notify('Enter a valid username, choose at least one time control and check the dates.', true);
  if (data?.get('processing') === 'cloud') {
    if (platform === 'chesscom') return notify('Cloud processing currently fetches Lichess only. For Chess.com use the native tool or upload a PGN.', true);
    return runCloudArchive({ platform, username, minMoves, timeControls, since, until, maxGames: Number.isFinite(maxGames) ? maxGames : null });
  }
  if (occupied()) return notify('Finish the current task first.', true);
  state.archive = { history, minMoves, timeControls, from: dates[0], to: dates[1] };
  const archive = state.sourceGraph || new Archive(state.graph), had = archive.games;
  let added = 0, capacityStop = false, matched = 0;
  // Background import: publish each batch as it arrives so the user can browse the growing
  // repertoire and train existing cards while the rest of the history is still fetching.
  state.background = true; state.backgroundController = new AbortController();
  state.task = sync ? 'Syncing new games' : `Importing ${username}`; state.progress = null; state.error = '';
  render();
  const signal = state.backgroundController.signal;
  let lastRender = 0;
  const checkpoint = checkpointer(4000);
  const publish = force => {
    added = archive.games - had;
    state.profile = { platform, username, lastSync: Date.now() };
    if (!state.settings.username) state.settings = { ...state.settings, username };
    if (added) { state.sourceGraph = archive; if (!state.cards.length) state.graph = archive; contextCache.clear(); }
    const now = Date.now();
    checkpoint(force);
    if (force || now - lastRender > 1000) { lastRender = now; state.revision++; refresh(); }
  };
  try {
    const result = await fetchGames(platform, username, { maxGames, minMoves, timeControls, since, until, signal,
      onProgress: p => { matched = p.matched; updateProgress(`Scanned ${p.scanned} · ${p.matched} matching · ${archive.games - had} added`); },
      onBatch: async text => {
        signal.throwIfAborted();
        const r = await archive.append(text, { signal, maxStoredPlies: Math.max(80, state.settings.maxPly) });
        if (r.stopped) { capacityStop = true; throw new Error(r.reason); }
        publish(false);
        await pause();
      } });
    matched = result.matched;
    publish(true);
    notify(added ? `Imported ${added} new game${added === 1 ? '' : 's'} (${matched} matched).` : 'No new matching games.');
  } catch (error) {
    // Import is purely additive: whatever valid games arrived are kept, never discarded.
    publish(true);
    if (capacityStop) notify(`Archive capacity reached. Kept ${added} new games; analyse them, or use cloud/native processing for the rest.`);
    else if (signal.aborted) notify(`Import cancelled. Kept ${added} new game${added === 1 ? '' : 's'} fetched so far.`);
    else notify(`Import stopped: ${error.message} Kept ${added} new game${added === 1 ? '' : 's'} fetched so far.`, true);
  } finally {
    state.background = false; state.backgroundController = null; state.task = ''; state.progress = null; state.revision++;
    refresh(); await save();
  }
  if (added && state.autoAnalyseRemote) await grow();
}
async function runCloudArchive(filters) {
  await task('Cloud processing', async signal => {
    if (state.cloudJob) throw new Error('Resume or delete the previous cloud job first.');
    const base = cloudBase(state.settings.cloudUrl || DEFAULT_CLOUD_URL);
    const created = await cloudRequest(base, '/jobs', { method: 'POST', body: { ...filters, settings: { mistakeCp: state.settings.mistakeCp, trainSide: state.settings.trainSide, depth: Math.min(14, state.settings.depth), maxPly: Math.min(64, state.settings.maxPly) } }, signal });
    state.cloudJob = { base, id: created.id, token: created.token };
    sessionStorage.setItem('repertoire-cloud-job', JSON.stringify(state.cloudJob));
    await continueCloudJob(signal);
  });
}
async function continueCloudJob(signal) {
  const job = state.cloudJob; if (!job) throw new Error('No cloud job to resume.');
  let status;
  do {
    signal.throwIfAborted();
    status = await cloudRequest(job.base, `/jobs/${job.id}/step`, { method: 'POST', token: job.token, signal });
    updateProgress('Cloud · ' + Object.entries(status).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · '));
    if (status.status === 'error') { notify(status.error || 'Cloud processing stopped; partial results are available.', true); break; }
    if (!['done', 'complete', 'completed'].includes(status.status)) await new Promise(r => setTimeout(r, 500));
  } while (!['done', 'complete', 'completed'].includes(status.status));
  const result = await cloudRequest(job.base, `/jobs/${job.id}/result`, { token: job.token, signal });
  validateGraph(result.graph);
  download('cloud-repertoire.json', JSON.stringify(result), 'application/json');
  notify(status.status === 'error' ? 'Partial cloud repertoire downloaded. Restore it in Settings.' : 'Cloud repertoire downloaded. Restore it in Settings to train it.', status.status === 'error');
}
async function inspect(kind) {
  const fen = currentFen(), key = currentKey();
  await task(kind === 'evaluate' ? 'Stockfish' : 'Opening database', async signal => {
    const result = { ...(state.inspection?.key === key ? state.inspection : { key }) };
    if (kind === 'evaluate') result.analysis = await (await engine(signal)).evaluate(fen, { ...state.settings, multiPV: 3, single: true });
    else if (state.source === 'book') { if (!state.book) throw new Error('Theory unavailable: no book loaded.'); await state.book.wake(signal); const node = state.book.nodes[key]; result.theory = { userBook: true, total: node?.edges.reduce((s, e) => s + e.count, 0) || 0, moves: node?.edges || [] }; }
    else { if (state.source === 'none') throw new Error('No opening reference selected. Choose one in Settings.'); result.theory = await reference(fen, state.source, signal); }
    if (!signal.aborted) state.inspection = result;
  });
}
function requestMaia() {
  const rating = maiaRating(), version = modelFor(rating);
  if (state.maiaAllowed.has(version)) return inspectMaia();
  openDialog(maiaDialog(rating));
}
async function inspectMaia() {
  const fen = currentFen(), key = currentKey();
  await task('Maia', async signal => {
    const rating = maiaRating(), graph = explored();
    const priorFens = [graph.root, ...state.path].slice(-8, -1).map(k => graph.nodes[k].fen);
    const maia = await predictMaia(fen, { signal, rating, priorFens });
    signal.throwIfAborted();
    const previous = state.inspection?.key === key ? state.inspection : { key };
    state.inspection = { ...previous, key, maia, maiaRating: rating };
  });
}
const LOOKUPS = { analysisCache: data => cleanCache(data.analysisCache), theoryCache: data => ({ masters: cleanTheory(data.theoryCache?.masters), lichess: cleanTheory(data.theoryCache?.lichess) }) };
/** Validate and sanitise a stored or restored workspace; returns the state it describes, but for the look-ups, without applying it. */
const graphsOf = data => [...new Set([data.graph, data.sourceGraph, data.book].filter(Boolean))];
/**
 * `deep` replays every stored move and is meant for files from outside; the app's own storage is only
 * checked for shape (see validate.js). The graphs of a deep check are validated by the caller, in slices.
 */
function workspace(data, settings, deep = true) {
  if (!data.graph) throw new Error('Invalid repertoire graph.');
  if (!deep) for (const graph of graphsOf(data)) validateGraph(graph, { deep });
  const source = data.sourceGraph || data.graph, archive = new Archive(source), graph = data.graph === source ? archive : data.graph.nodes ? data.graph : new Archive(data.graph);
  const cards = validateCards(data.cards || [], { deep }), profile = cleanProfile(data.profile), mistakes = cleanMistakes(data.mistakes, { deep });
  const merged = boundedSettings({ ...DEFAULTS, ...data.settings, ...settings });
  return { draft: typeof data.draft === 'string' ? data.draft : '', dismissed: cleanDismissals(data.dismissed), dismissedPositions: dismissalPositions(data, mistakes), archive: data.archive ? archiveOptions(data.archive) : null,
    graph, sourceGraph: archive, cards, book: data.book ? new Archive(data.book) : null, settings: profile && !merged.username ? { ...merged, username: profile.username } : merged,
    source: ['masters', 'lichess', 'book', 'none'].includes(data.source) ? data.source : 'masters', mistakes, profile, reviewLog: cleanLog(data.reviewLog),
    grownAt: Number(data.grownAt) || 0, grownGames: Number.isInteger(data.grownGames) ? data.grownGames : cards.length ? source.games : 0,
    exportOptions: cleanExportOptions(data.exportOptions), backupAt: Number(data.backupAt) || 0, unfinished: Number(data.unfinished) || 0, reforge: Boolean(data.reforge),
    path: [], inspection: null, cram: null, session: { done: 0, right: 0 }, reviewId: null, answer: null, undo: null, hint: false, drill: null, tree: 'all', flipped: false, revision: state.revision + 1 };
}
async function restore(file) {
  if (occupied()) return;
  try {
    if (file.size > 256 * 1024 * 1024) throw new Error('Backup limit is 256 MB.');
    let restored;
    // A large backup takes a while to check move by move: do it in slices, with progress, so the page stays alive.
    await task('Checking backup', async signal => {
      const data = JSON.parse(await file.text());
      if (data.format !== 'repertoire-forge' || data.version !== 1) throw new Error('Not a supported Repertoire Forge backup.');
      // The positions of an archive follow from its games, and those are what gets checked.
      for (const archive of [data.sourceGraph || data.graph, data.book]) if (archive?.lines) delete archive.nodes;
      const graphs = graphsOf(data);
      for (const [i, graph] of graphs.entries()) await validateGraphGently(graph, done => { signal.throwIfAborted(); updateProgress(`${Math.round(100 * (i + done) / graphs.length)}% checked`); });
      restored = workspace(data, { cloudUrl: state.settings.cloudUrl });
      for (const name in LOOKUPS) restored[name] = LOOKUPS[name](data);
    }, 'Restore failed');
    if (!restored || !confirm('Replace your games, repertoire and review progress with this backup?')) return;
    Object.assign(state, restored, gameDefaults, { leakSearch: '', showDismissed: false, trainFocus: 'all', backupAt: Date.now() }); contextCache.clear(); cacheRevision++;
    await commit(); notify('Backup restored.');
  } catch (e) { notify(`Restore failed: ${e.message}`, true); }
}

// ---------- export ----------
const SIDES = { both: ['w', 'b'], w: ['w'], b: ['b'] };
/** Read the export form, rebuild the PGN and show what the file will contain. */
function updateExport() {
  const form = $('#export-form'), d = new FormData(form);
  const o = state.exportOptions = cleanExportOptions({ ...Object.fromEntries(d), annotate: d.has('annotate') });
  form.querySelectorAll('[data-consolidated]').forEach(el => { el.hidden = o.content !== 'consolidated'; });
  let text;
  try {
    // Without analysis nothing is known to be correct: there is no consolidated tree to export yet.
    exported = o.content === 'consolidated' && !state.cards.length ? { pgn: '', stats: {} } : repertoirePgn(state.graph, state.cards, { content: o.content, sides: SIDES[o.side], layout: o.layout, username: you(), minReplies: o.minReplies, annotate: o.annotate, prefix: d.has('branch') ? branch : [] });
    text = !exported.pgn ? (state.cards.length || o.content === 'full' ? 'Nothing to export with these choices.' : 'Analyse your games first: the consolidated tree is built from your repertoire.')
      : o.content === 'full' ? `${plural(exported.pgn.match(/^\[Event /gm).length, 'game')} · every line up to its first mistake and its refutation.`
      : Object.entries(exported.stats).map(([side, t]) => `<b>${side === 'w' ? 'White' : 'Black'}</b> ${d.has('branch') ? `${plural(t.exported, 'line')} in this branch · whole tree: ` : ''}${plural(t.lines, 'line')} · ${plural(t.moves, 'move')} · ${plural(t.positions, 'position')} of yours · ${plural(t.fixes, 'fix', 'fixes')} swapped in · ${plural(t.cut, 'game')} stopped before an opponent’s mistake${t.rare ? ` · ${plural(t.rare, 'rare reply', 'rare replies')} left out` : ''}`).join('<br>');
  } catch (e) { exported = null; text = esc(e.message); }
  $('#export-stats').innerHTML = text;
  $('#export-preview').textContent = exported?.pgn ? exported.pgn.slice(0, 1600) + (exported.pgn.length > 1600 ? '\n…' : '') : '';
  $('#export-preview').hidden = !exported?.pgn;
  form.querySelectorAll('[data-action="export-pgn"],[data-action="export-copy"]').forEach(b => { b.disabled = !exported?.pgn; });
}
function openExport(side) {
  if (side) state.exportOptions = { ...state.exportOptions, side };
  // Opened from a position in the explorer, the export can be narrowed to the lines running through it.
  branch = side && state.view === 'repertoire' ? pathUcis() || [] : [];
  openDialog(exportDialog());
  const only = $('#export-branch'), sans = []; { const c = new Position(rootFen()); for (const u of branch) sans.push(c.move(u).san); }
  only.hidden = !branch.length; only.querySelector('b').textContent = moveText(sans, rootFen());
  updateExport();
}
async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  // Insecure contexts and older WebViews have no async clipboard.
  const area = Object.assign(document.createElement('textarea'), { value: text });
  (document.querySelector('dialog[open]') || document.body).append(area); area.select();
  const ok = document.execCommand('copy'); area.remove();
  if (!ok) throw new Error('Copying is not available here.');
}
function openGame(game) {
  const line = indexedGames().analysed.get(game);
  if (!line) return;
  if ((line.root || state.graph.root) !== state.graph.root) return notify('That game starts from a different position.', true);
  go({ side: line.black?.toLowerCase() === you().toLowerCase() ? 'b' : 'w', flipped: false, tree: 'all', path: pathAlong(state.graph, line.moves.slice(0, line.mistakePly)), inspection: null, view: 'repertoire' });
}

async function addFiles(files, isBook = false) {
  if (!files.length || occupied()) return;
  let added = false;
  await task(isBook ? 'Loading reference book' : 'Adding PGNs', async signal => {
    for (const f of files) { signal.throwIfAborted(); if (f.size > 10*1024*1024) { notify(`${f.name}: PGN limit is 10 MB per file. Split it first.`,true); continue; } const text=await f.text(); signal.throwIfAborted(); added=await importText(text,isBook,true) || added; }
  });
  if (added && !isBook && state.autoAnalysePgn) await grow();
}
// ---------- events ----------
// The page has one listener per kind of event, so a repaint has nothing to attach. A click does what the
// data attribute of the element says; fields and forms are told apart by their id.
const go = changes => { Object.assign(state, changes); render(); };
const CLICKS = {
  action: runAction,
  view: view => { window.scrollTo?.(0, 0); go({ view, answer: null }); },
  to: key => go({ path: [...state.path, key], inspection: null }),
  crumb: depth => go({ path: state.path.slice(0, Number(depth)), inspection: null }),
  line: line => go({ path: pathAlong(explored(), line.split(' ')), inspection: null }),
  tree: tree => { Object.assign(state, { tree, inspection: null }); clampPath(); render(); },
  side: side => go({ side, flipped: false, path: [], inspection: null }),
  sideOpen: side => go({ side, flipped: false, path: [], inspection: null, view: 'repertoire' }),
  removeMove: removeOwnMove,
  leaksTab: leaksTab => go({ leaksTab, view: 'leaks' }),
  dismissMistake: id => {
    if (state.dismissed.includes(id)) return reinstate(id);
    state.dismissed.push(id); state.dismissedPositions[id] = mistakePosition(state.mistakes.find(m => m.id === id));
    Object.assign(state, { reviewId: null, answer: null }); return commit();
  },
  reinstateDismissed: reinstate,
  train: trainMode => go({ trainMode, view: 'train', answer: null }),
  focus: trainFocus => go({ trainFocus }),
  grade,
  drillSide: drillSide => go({ drillSide, drill: null }),
  drillTree: drillTree => go({ drillTree, drill: null }),
  openKey, openGame: game => openGame(Number(game)),
  practice: id => {
    const card = activeCards().find(c => c.id === id);
    if (!card) return notify('That position is not in your training set (the other colour may be excluded in Settings).', true);
    go({ view: 'train', trainMode: 'review', cram: null, reviewId: card.id, answer: null, hint: false });
  },
};
const GAME_FILTERS = ['gameSide', 'gameResult', 'gameSlip'];
const showGames = () => paint($('#game-results'), gamesMarkup());
const CHANGES = {
  'maia-rating': field => {
    state.settings = { ...state.settings, maiaRating: Number(field.value) };
    if (state.inspection?.maia) { delete state.inspection.maia; paint($('#insight'), insightMarkup()); }
    save();
  },
  'auto-analyse-remote': field => { state.autoAnalyseRemote = field.checked; },
  'auto-analyse-pgn': field => { state.autoAnalysePgn = field.checked; },
  'leak-sort': field => go({ leakSort: field.value, leakLimit: 100 }),
  'show-dismissed': field => go({ showDismissed: field.checked }),
  ...Object.fromEntries(GAME_FILTERS.map(id => [id, field => { Object.assign(state, { [id]: field.value, gameLimit: gameDefaults.gameLimit }); showGames(); }])),
  'train-focus': field => go({ trainFocus: field.value, reviewId: null, answer: null, hint: false }),
  'pgn-file': field => addFiles([...field.files]),
  'book-file': field => addFiles([...field.files], true),
  'restore-file': field => { if (field.files[0]) restore(field.files[0]); },
};
const INPUTS = {
  'leak-search': field => { Object.assign(state, { leakSearch: field.value, leakLimit: 100 }); paint($('#leak-results'), leakResults()); fillLeaks(); },
  'game-search': field => { Object.assign(state, { gameSearch: field.value, gameLimit: gameDefaults.gameLimit }); showGames(); },
  pgn: field => { state.draft = field.value; },
  'help-search': searchHelp,
};
const SUBMITS = {
  'connect-form': form => { const d = new FormData(form); importRemote({ platform: d.get('platform'), username: String(d.get('username')).trim() }); },
  'settings-form': async form => {
    try { notify(await saveSettings(form) ? 'Settings saved. Analyse again on Home to apply them to your repertoire.' : 'Settings saved.'); } catch (error) { notify(error.message, true); }
  },
};
/** Take over the form, which closes it; true if that leaves the repertoire out of date. */
async function saveSettings(form) {
  const values = Object.fromEntries(new FormData(form)), before = state.settings;
  const outdated = recut({ source: values.source, settings: boundedSettings({ ...values, skipPlies: 2 * Number(values.skipMoves), theme: values.theme || before.theme, boardTheme: values.boardTheme || before.boardTheme }) });
  if (before.maiaRating !== state.settings.maiaRating && state.inspection) delete state.inspection.maia;
  await commit();
  return outdated;
}
const CLICKABLE = Object.keys(CLICKS).map(name => `[data-${name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}]`).join();
document.addEventListener('click', e => {
  const el = e.target.closest?.(CLICKABLE);
  if (el && !el.disabled) {
    if (el.matches('a')) e.preventDefault();
    for (const name of Object.keys(el.dataset)) CLICKS[name]?.(el.dataset[name]);
  }
  catchUp();
});
document.addEventListener('change', e => { if (e.target.form?.id === 'export-form') updateExport(); CHANGES[e.target.id]?.(e.target); });
document.addEventListener('input', e => INPUTS[e.target.id]?.(e.target));
document.addEventListener('submit', e => { e.preventDefault(); SUBMITS[e.target.id]?.(e.target); });
// These two do not bubble. A dialog goes when it closes.
document.addEventListener('toggle', e => { if (e.target.matches?.('.outline')) state.outline = e.target.open; }, true);
document.addEventListener('close', e => { if (e.target.matches('.sheet, .mini')) e.target.remove(); catchUp(); }, true);
/** Deferred repaints (see refresh) happen as soon as the user lets go: a dialog closes, or a click lands elsewhere. */
function catchUp() { if (stale && !interacting()) render(); }

/** Positions along a line, as far as the graph knows it. */
function pathAlong(graph, ucis) {
  const path = []; let key = graph.root;
  for (const uci of ucis) { const edge = graph.nodes[key]?.edges.find(e => e.uci === uci); if (!edge) break; path.push(key = edge.to); }
  return path;
}
function reinstate(id) {
  state.dismissed = state.dismissed.filter(x => x !== id); delete state.dismissedPositions[id];
  Object.assign(state, { reviewId: null, answer: null }); return commit();
}
function openKey(key) {
  const ctx = context(key);
  if (!ctx) return;
  const c = new Position(ctx.start), path = [];
  if (c.key() !== state.graph.root) return notify('That line starts from a different position.', true);
  for (const u of ctx.ucis) { c.move(u); path.push(c.key()); }
  Object.assign(state, { side: key.split(' ')[1], flipped: false, tree: 'all', path, inspection: null, view: 'repertoire' }); render();
}
async function backup() {
  await state.book?.wake();
  state.backupAt = Date.now();
  const { graph, sourceGraph, book, analysisCache, theoryCache } = state;
  // The book keeps its positions, as an earlier version would look moves up in it and find nothing.
  download(`repertoire-forge-${dayKey()}.json`, JSON.stringify({ format: 'repertoire-forge', version: 1, createdAt: new Date().toISOString(), ...everyday(),
    graph, sourceGraph: sourceGraph === graph ? null : sourceGraph, book: book && { ...book, nodes: book.nodes }, analysisCache, theoryCache }), 'application/json');
  $('.backup-nudge')?.remove();
  await save();
}
async function runAction(action) {
  const actions = {
    // Longer lists grow at the end: what is there already stays as it is.
    'more-leaks': () => { state.leakLimit += 100; paint($('#leak-count'), leakCount(leakMatches().length)); fillLeaks(); },
    'more-games': () => {
      const found = gameMatches();
      $('.game-list').insertAdjacentHTML('beforeend', found.slice(state.gameLimit, state.gameLimit += 200).map(gameRow).join(''));
      $('#game-count').textContent = gameCount(found.length);
      if (state.gameLimit >= found.length) $('[data-action="more-games"]').remove();
    },
    'clear-games': () => {
      Object.assign(state, gameDefaults);
      for (const id of GAME_FILTERS) $('#' + id).value = '';
      $('#game-search').value = ''; $('#game-search').focus();
      showGames();
    },
    dismiss: () => { Object.assign(state, { error: '', notice: '', storageError: '' }); renderNotice(); },
    reload: () => location.reload(),
    settings: () => openDialog(settingsDialog()),
    // The page is left for lichess.org: what has been changed in the form is saved first.
    'sign-in': async () => { const form = $('#settings-form'); if (form.reportValidity()) { await saveSettings(form); await signIn(); } },
    'sign-out': async () => { await signOut(); paint($('#lichess-account'), lichessAccount()); },
    'close-dialog': () => document.querySelectorAll('dialog[open]').forEach(d => d.close()),
    'export-dialog': () => openExport(), 'export-side': () => openExport(state.side),
    'export-copy': async () => { await copyText(exported.pgn); $('#export-stats').textContent = 'PGN copied to the clipboard.'; },
    hint: () => { state.hint = true; render(); },
    cram: startCram, 'end-cram': () => { Object.assign(state, { cram: null, answer: null, hint: false, reviewId: null, session: { done: 0, right: 0 } }); render(); },
    help: () => { const help = openDialog(settingsDialog()).querySelector('.help'); help.open = true; $('#help-search').focus({ preventScroll: true }); },
    'undo-grade': async () => {
      const u = state.undo; if (!u) return;
      state.cards = state.cards.map(c => c.id === u.card.id ? { ...c, ...learnt(u.card) } : c); state.reviewLog.pop();
      state.session.done--; state.session.right -= u.right;
      Object.assign(state, { undo: null, reviewId: u.card.id, answer: null, hint: false, view: 'train', trainMode: 'review' });
      await commit();
    },
    sample: () => importText(SAMPLE), import: async () => { if (await importText($('#pgn').value) && state.autoAnalysePgn) await grow(); }, grow, cancel: () => { state.controller?.abort(); state.backgroundController?.abort(); closeEngine(); updateProgress('Cancelling…'); },
    sync: () => state.profile && importRemote(state.profile, true),
    'start-review': () => { Object.assign(state, { view: 'train', trainMode: 'review', trainFocus: 'all', cram: null, answer: null, reviewId: null, hint: false }); render(); },
    reveal: () => { const c = currentReview(); if (c) { state.reviewId = c.id; state.hint = false; state.answer = { uci: null, san: '', correct: false, revealed: true }; render(); } },
    'start-drill': startDrillSession,
    flip: () => { state.flipped = !state.flipped; render(); },
    first: () => { state.path = []; state.inspection = null; render(); },
    back: () => { state.path.pop(); state.inspection = null; render(); },
    next: () => { const e = continuations()[0]; if (e) { state.path.push(e.to); state.inspection = null; render(); } },
    last: () => { let e; const seen = new Set(state.path); while ((e = continuations()[0]) && !seen.has(e.to) && state.path.length < 200) { state.path.push(e.to); seen.add(e.to); } state.inspection = null; render(); },
    evaluate: () => inspect('evaluate'), theory: () => inspect('theory'),
    maia: requestMaia,
    'load-maia': () => { state.maiaAllowed.add(modelFor(maiaRating())); return inspectMaia(); },
    'copy-fen': async () => { await copyText(currentFen()); notify('FEN copied.'); },
    'resume-cloud': () => task('Cloud processing', signal => continueCloudJob(signal)),
    'delete-cloud': async () => { if (state.cloudJob) { const j = state.cloudJob; await cloudRequest(j.base, `/jobs/${j.id}`, { method: 'DELETE', token: j.token }); state.cloudJob = null; sessionStorage.removeItem('repertoire-cloud-job'); render(); } },
    'export-pgn': () => { const o = state.exportOptions; download(`repertoire-${{ both: 'both', w: 'white', b: 'black' }[o.side]}-${o.content}${$('#export-form [name="branch"]').checked ? '-branch' : ''}.pgn`, exported.pgn, 'application/x-chess-pgn'); },
    'export-csv': () => download('repertoire-cards.csv', exportCsv(activeCards()), 'text/csv'),
    'export-anki': async () => { download('repertoire-forge.apkg', await exportAnki(activeCards()), 'application/octet-stream'); notify('Anki deck downloaded.'); },
    backup, 'backup-now': backup,
    reset: async () => {
      if (occupied() || !confirm('Reset local workspace? This deletes games, repertoire, username, profile, PGN draft, archive filters, dismissals and review progress. Engine settings, theme, reference book and your Lichess sign-in are kept. Download a backup first. Any cloud job stays on the server; delete it through Games → Filters and large archives → Delete cloud job.')) return;
      Object.assign(state, { graph: blankGraph(), sourceGraph: null, cards: [], mistakes: [], path: [], inspection: null, profile: null, draft: '', archive: null, dismissed: [], dismissedPositions: {}, showDismissed: false, leakSearch: '', leakSort: 'cost', leakLimit: 100, analysisCache: {}, theoryCache: {}, reviewLog: [], reviewId: null, answer: null, hint: false, undo: null, trainFocus: 'all', cram: null, session: {done:0,right:0}, drill: null, view: 'home', tree: 'all', flipped: false, ...gameDefaults, backupAt: 0, grownGames: 0, grownAt: 0, reforge: false, unfinished: 0, revision: state.revision + 1, settings: {...state.settings,username:''} });
      contextCache.clear(); cacheRevision++; await commit(); notify('Local workspace cleared. Engine settings, theme and book kept. Cloud jobs are unchanged; delete through Games.');
    },
  };
  try { await actions[action]?.(); } catch (e) { notify(e.message, true); }
}
document.addEventListener('keydown', e => {
  // Help shares a dialog with Settings: searching must never submit the form.
  if (e.key === 'Enter' && e.target.id === 'help-search') return e.preventDefault();
  if (e.ctrlKey || e.metaKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || document.querySelector('dialog[open]') || e.target.closest?.('[data-square]') && e.key.startsWith('Arrow')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, onControl = Boolean(e.target.closest?.('button, a, summary'));
  if (key === '/' && $('#game-search')) { e.preventDefault(); $('#game-search').focus(); $('#game-search').select(); return; }
  if (key === '?') { e.preventDefault(); return runAction('help'); }
  const action = state.view === 'repertoire' ? { ArrowLeft: 'back', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' }[key]
    : state.view === 'train' && state.trainMode === 'review' ? (state.answer ? null : { ' ': onControl ? null : 'reveal', h: 'hint' }[key]) || { u: 'undo-grade' }[key] : null;
  if (action) { e.preventDefault(); runAction(action); }
  else if (state.view === 'train' && state.trainMode === 'review' && state.answer && /^[1-4]$/.test(key)) grade((state.cram ? ['again', 'good', 'good', 'good'] : ['again', 'hard', 'good', 'easy'])[Number(key) - 1]);
});
// Files dropped anywhere on the page: PGNs are added, a backup is restored.
let dragging = 0;
const carriesFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
const veil = show => { const el = $('.drop-veil'); if (el) el.hidden = !show; };
addEventListener('dragenter', e => { if (carriesFiles(e)) { e.preventDefault(); dragging++; veil(true); } });
addEventListener('dragover', e => { if (carriesFiles(e)) e.preventDefault(); });
addEventListener('dragleave', e => { if (carriesFiles(e) && --dragging <= 0) { dragging = 0; veil(false); } });
addEventListener('drop', e => {
  if (!carriesFiles(e)) return;
  e.preventDefault(); dragging = 0; veil(false);
  const files = [...e.dataTransfer.files], saved = files.find(f => /\.json$/i.test(f.name));
  if (occupied()) return notify('Wait for the current task to finish, then drop the files again.', true);
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  if (saved) restore(saved); else addFiles(files.filter(f => /\.(pgn|txt)$/i.test(f.name) || f.type.startsWith('text/')));
});
addEventListener('popstate', () => { const view = location.hash.slice(2); if (view !== state.view && isPage(view)) { state.view = view; state.answer = null; returning = true; render(); returning = false; } });

/**
 * Shown instead of the app when the stored workspace cannot be read or drawn. The app does not start,
 * so nothing is saved over the stored data; the user can take a copy out, start fresh or just retry.
 */
function recovery(reason, data) {
  document.title = 'Repertoire Forge';
  $('#app').innerHTML = `<main class="recovery"><h1>Your saved workspace could not be opened</h1>
    <p>${esc(reason)}</p><p>Nothing has been changed or deleted. Download a copy first; it is a normal backup file that Settings can restore once the problem is fixed.</p>
    <div class="row">${data ? '<button type="button" class="button primary" id="rescue">Download my data</button>' : ''}<button type="button" class="button" id="retry">Try again</button><button type="button" class="button" id="fresh">Start with an empty workspace</button></div></main>`;
  if (data) $('#rescue').onclick = () => download(`repertoire-forge-rescue-${dayKey()}.json`, JSON.stringify({ format: 'repertoire-forge', version: 1, createdAt: new Date().toISOString(), ...data, ...data.lookUps() }), 'application/json');
  $('#retry').onclick = () => location.reload();
  $('#fresh').onclick = async () => {
    if (!confirm('Delete the stored workspace on this device and start empty? Download your data first if you have not.')) return;
    if (db) await new Promise(resolve => { const tx = db.transaction('state', 'readwrite'); tx.objectStore('state').clear(); tx.oncomplete = tx.onerror = tx.onabort = resolve; });
    location.reload();
  };
  window.__forgeReady = true;
}
async function init() {
  try { const j = JSON.parse(sessionStorage.getItem('repertoire-cloud-job')); if (j && typeof j.id === 'string' && typeof j.token === 'string') state.cloudJob = j; } catch { /* none */ }
  let data;
  try { db = await openStore(); data = await stored(); }
  catch (e) { state.storageError = `Local storage unavailable: ${e.message}. Download backups before closing.`; }
  try {
    if (data) { Object.assign(state, workspace(data, {}, false)); contextCache.clear(); const { lookUps } = data; for (const name in LOOKUPS) readLater(name, () => LOOKUPS[name](lookUps())); }
    const view = location.hash.slice(2);
    if (isPage(view)) state.view = view;
    render();
    // Records of earlier versions, with every position written out, are replaced once the page is up.
    if (data?.split && !data.sourceGraph?.nodes && !data.book?.nodes) written = fingerprints(); else if (data) setTimeout(save, 1000);
    if (state.graph === state.sourceGraph) state.graph.wake();
  } catch (e) {
    if (!data) throw e;
    return recovery(`${e.message || e}`, data);
  }
  window.__forgeReady = true;
  registerOffline();
  try { const username = await completeSignIn(); if (username) notify(`Signed in to Lichess as ${username}. Its 2200+ player database is open to you now: choose it in Settings → Opening reference.`); }
  catch (e) { notify(`Lichess sign-in failed: ${e.message}. You can try again in Settings.`, true); }
}
// A failure in any handler is reported instead of leaving a control that silently does nothing.
addEventListener('unhandledrejection', e => { if (window.__forgeReady && $('#notification')) notify(`Something went wrong: ${e.reason?.message || e.reason}`, true); });
// A part of the app that is loaded on demand can vanish when a new version is published: reload once to pick it up.
addEventListener('vite:preloadError', () => { if (!sessionStorage.getItem('repertoire-reloaded')) { sessionStorage.setItem('repertoire-reloaded', '1'); location.reload(); } });
async function registerOffline() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try {
    // The Android app carries its files itself. The copy that earlier versions of it kept would only hide an update.
    if (globalThis.Android) {
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
      for (const key of await caches.keys()) await caches.delete(key);
      return;
    }
    const registration = await navigator.serviceWorker.register('./sw.js'); await navigator.serviceWorker.ready;
    const offline = ['engine/stockfish-17.1-lite-single-03e3232.js', 'engine/stockfish-17.1-lite-single-03e3232.wasm', 'vendor/sql-wasm.wasm', ...['w', 'b'].flatMap(c => [...'kqrbnp'].map(t => `pieces/${c}${t}.svg`))].map(p => new URL(p, location.href).href);
    const assets = [...offline, ...[...document.querySelectorAll('script[src],link[rel="stylesheet"],link[rel="modulepreload"]')].map(el => el.src || el.href)];
    (registration.active || registration.waiting || registration.installing)?.postMessage({ type: 'CACHE_ASSETS', urls: assets });
  } catch (e) { notify(`Offline cache unavailable: ${e.message}. The app still works online.`, true); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'CACHE_STATUS' && event.data.failed?.length) notify('Offline cache incomplete. Stay online and reload to finish caching.', true);
  if (event.data?.type === 'UPDATED') { state.updated = true; renderNotice(); }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === 'auto') render(); });
init().catch(e => recovery(`The app could not start: ${e.message || e}`));
