import { cleanDismissals, recallCards, mistakePosition, buildContextIndex, selectMistakes, archiveOptions } from './repertoire-management.js';
const dismissalPositions = data => {
  const mistakes = new Map(cleanMistakes(data.mistakes).map(m => [m.id,m]));
  return Object.fromEntries(cleanDismissals(data.dismissed).map(id => {
    const saved = data.dismissedPositions?.[id];
    return [id, typeof saved === 'string' && saved.length <= 256 ? saved : mistakes.has(id) ? mistakePosition(mistakes.get(id)) : null];
  }).filter(([,key]) => key));
};
import {wdlPercentages,variationText} from './analysis-display.js';
import { Chess } from 'chess.js';
import { positionKey, importPgn, backsolve, reviewCard, exportPgn, addMove } from './core.js';
import { createEngine, getTheory, fetchGames } from './services.js';
import { exportAnki, exportCsv, download } from './export.js';
import { startDrill, advanceDrill, drillChoices, chooseDrillReply } from './drill.js';
import { predictMaia, MAIA_MODEL_BYTES, MAIA_RUNTIME_BYTES, MAIA_RATING } from './maia.js';
import { appendArchiveBatch } from './archive-workspace.js';
import { cloudBase, cloudRequest, DEFAULT_CLOUD_URL } from './cloud-client.js';
import { mountBoard, miniBoard } from './board.js';
import { DEFAULTS, validateGraph, validateCards, cleanMistakes, cleanCache, cleanTheory, boundedSettings, cleanProfile } from './validate.js';
import { detectIdentity, linesForSide, trainingQueue, intervalPreview, contextOf, moveText, streak, coverage, dayKey } from './insights.js';
import './style.css';

const SAMPLE = `[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "0-1"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1\n\n[Event "Sample"]\n[White "Rival"]\n[Black "You"]\n[Result "0-1"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 0-1\n\n[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 1/2-1/2\n\n[Event "Sample"]\n[White "You"]\n[Black "Rival"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 f6 3. Nxe5 fxe5 4. Qh5+ Ke7 5. Qxe5+ Kf7 6. Bc4+ d5 7. Bxd5+ Kg6 8. h4 h5 9. Bxb7 1-0\n\n[Event "Sample"]\n[White "Rival"]\n[Black "You"]\n[Result "1-0"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Be3 Bg7 7. f3 O-O 8. Qd2 Nc6 9. Bc4 Nxd4 10. Bxd4 Be6 1-0`;
const $ = s => document.querySelector(s);
/** True while any blocking task OR a background import/analysis owns shared state. */
const occupied = () => state.busy || state.background;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const START_FEN = new Chess().fen();
function blankGraph() { const key = positionKey(START_FEN); return { version: 1, root: key, nodes: { [key]: { key, fen: START_FEN, visits: 0, edges: [] } }, games: 0, warnings: [], lines: [] }; }

const state = {
  view: 'home', graph: blankGraph(), sourceGraph: null, cards: [], mistakes: [], book: null, settings: { ...DEFAULTS }, source: 'masters', draft: '',
  dismissed: [], dismissedPositions: {}, showDismissed: false, leakSort: 'cost', leakSearch: '', leakLimit: 100,
  profile: null, analysisCache: {}, theoryCache: {}, reviewLog: [], grownAt: 0, grownGames: 0,
  side: 'w', path: [], inspection: null, leaksTab: 'you',
  trainMode: 'review', reviewId: null, answer: null, session: { done: 0, right: 0 }, drill: null, drillSide: 'w',
  busy: false, task: '', controller: null, engine: null, progress: null, notice: '', error: '', storageError: '',
  background: false, backgroundController: null,
  cloudJob: null, maiaAllowed: false, archive: null, autoAnalyseRemote: true, autoAnalysePgn: false,
};
let db, board = null;

// ---------- persistence ----------
const openStore = () => new Promise((resolve, reject) => { const req = indexedDB.open('repertoire-forge', 1); req.onupgradeneeded = () => req.result.createObjectStore('state'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
function snapshot(overrides = {}) {
  return { draft: state.draft, graph: state.graph, sourceGraph: state.sourceGraph, cards: state.cards, mistakes: state.mistakes, book: state.book, settings: state.settings, source: state.source,
    dismissed: state.dismissed, dismissedPositions: state.dismissedPositions, archive: state.archive, profile: state.profile, analysisCache: state.analysisCache, theoryCache: state.theoryCache, reviewLog: state.reviewLog.slice(-5000), grownAt: state.grownAt, grownGames: state.grownGames, ...overrides };
}
async function persist(overrides) {
  if (!db) throw new Error('IndexedDB is unavailable');
  const data = snapshot(overrides);
  await new Promise((resolve, reject) => { const tx = db.transaction('state', 'readwrite'); tx.objectStore('state').put(data, 'workspace'); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
}
async function save() { try { await persist(); state.storageError = ''; } catch (e) { state.storageError = `Could not save on this device: ${e.message}. Download a backup from Settings.`; renderNotice(); } }

// ---------- derived data ----------
const sanOf = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; } };
const you = () => state.settings.username || state.profile?.username || '';
const activeCards = () => recallCards(state.cards, state.mistakes, state.dismissed, state.dismissedPositions);
const queue = () => trainingQueue(activeCards(), { newPerDay: state.settings.newPerDay, introducedToday: state.reviewLog.filter(e => e.fresh && dayKey(e.t) === dayKey()).length });
const cardFor = key => state.cards.find(c => c.id === key);
const mistakeMap = () => new Map(state.mistakes.map(m => [m.id, m]));
const rootFen = () => state.graph.nodes[state.graph.root]?.fen || START_FEN;
const sideLines = () => linesForSide((state.graph.lines || []).filter(l => (l.root || state.graph.root) === state.graph.root), state.side, you());
function pathUcis(path = state.path) {
  const ucis = []; let previous = state.graph.root;
  for (const target of path) { const edge = state.graph.nodes[previous]?.edges.find(e => e.to === target); if (!edge) return null; ucis.push(edge.uci); previous = target; }
  return ucis;
}
function currentKey() { return state.path.at(-1) || state.graph.root; }
function currentFen() { return state.graph.nodes[currentKey()]?.fen || rootFen(); }
/** Continuations from the current path that actually occur in (pruned) lines for this side. */
function continuations() {
  const ucis = pathUcis();
  if (!ucis) return [];
  const counts = new Map();
  for (const line of sideLines()) {
    if (!ucis.every((u, i) => line.moves[i] === u) || line.moves.length <= ucis.length) continue;
    const uci = line.moves[ucis.length];
    const entry = counts.get(uci) || { uci, count: 0, refutation: false, mistake: false, manual: false };
    entry.count++;
    if (line.mistakePly === ucis.length) entry.mistake = line.mistakeBy || true;
    if (line.mistakePly === ucis.length - 1) entry.refutation = true;
    if (line.manual) entry.manual = true;
    counts.set(uci, entry);
  }
  const node = state.graph.nodes[currentKey()];
  return [...counts.values()].map(e => ({ ...e, san: node?.edges.find(x => x.uci === e.uci)?.san || sanOf(currentFen(), e.uci), to: node?.edges.find(x => x.uci === e.uci)?.to })).filter(e => e.to).sort((a, b) => b.count - a.count);
}
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;
/** Positions still to analyse in games added since the last analysis (0 when up to date). */
const estimatePositions = () => {
  const source = state.sourceGraph || state.graph, seen = new Set();
  if (source.games <= state.grownGames) return 0;
  for (const line of source.lines || []) {
    if (line.game !== undefined && line.game < state.grownGames) continue;
    const chess = new Chess(line.fen || source.nodes[line.root || source.root]?.fen || START_FEN);
    for (const uci of line.moves.slice(0, state.settings.maxPly)) {
      const k = positionKey(chess.fen()); if (!state.analysisCache[k]) seen.add(k);
      try { chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
    }
    if (seen.size > 20000) break;
  }
  return seen.size;
};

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
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const VIEWS = [['home', 'Home'], ['repertoire', 'Repertoire'], ['leaks', 'Leaks'], ['train', 'Train'], ['games', 'Games']];

function render() {
  document.documentElement.dataset.theme = state.settings.theme;
  const due = queue().length, leaks = state.mistakes.filter(m => m.by === 'you').length;
  const badge = { train: due, leaks };
  $('#app').innerHTML = `
  <div class="shell">
    <aside class="rail">
      <a class="brand" href="./" aria-label="Repertoire Forge home">${logo()}<span>Repertoire<br><b>Forge</b></span></a>
      <nav class="nav" aria-label="Sections">${VIEWS.map(([id, label]) => `<button type="button" data-view="${id}" class="${state.view === id ? 'active' : ''}" aria-current="${state.view === id ? 'page' : 'false'}">${icon(id)}<span>${label}</span>${badge[id] ? `<em class="count" aria-label="${badge[id]} ${id === 'train' ? 'due' : 'leaks'}">${badge[id] > 99 ? '99+' : badge[id]}</em>` : ''}</button>`).join('')}</nav>
      <div class="rail-foot">
        ${state.profile ? `<div class="who" title="${esc(state.profile.platform === 'lichess' ? 'Lichess' : 'Chess.com')}"><span class="avatar">${esc(state.profile.username[0].toUpperCase())}</span><span>${esc(state.profile.username)}</span></div>` : ''}
        <button type="button" class="ghost-icon" data-action="settings" aria-label="Settings">${icon('gear')}</button>
        <button type="button" class="link reset-link" data-action="reset" ${occupied() ? 'disabled' : ''}>Reset workspace</button>
      </div>
    </aside>
    <main id="main" data-page="${state.view}">
      ${state.busy || state.background ? taskBar() : ''}
      <div id="notification" aria-live="polite"></div>
      ${({ home: viewHome, repertoire: viewRepertoire, leaks: viewLeaks, train: viewTrain, games: viewGames })[state.view]()}
    </main>
  </div>
  ${dialogs()}`;
  renderNotice(); bind(); mountViewBoard();
}
function logo() {
  return '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 23h22l-2 4H7z" fill="var(--ink)"/><path d="M9 21c0-6 3-9 7-12 1.5-1.2 2-3 2-5 3 2 5 5 5 9 0 4-2 6-3 8z" fill="var(--steel)"/><circle cx="16.5" cy="11.5" r="1.3" fill="var(--paper)"/><path d="M23 6l3-2M25 9l3-1" stroke="var(--ember)" stroke-width="1.8" stroke-linecap="round"/></svg>';
}
function taskBar() {
  const p = state.progress;
  const text = typeof p === 'string' ? p : p ? `${p.lines ?? 0} lines · ${p.analyzed ?? 0} analysed${p.reused ? ` · ${p.reused} remembered` : ''} · ${p.yourMistakes ?? 0} of your mistakes · ${p.opponentMistakes ?? 0} opponent slips` : 'Starting…';
  const total = state.progress?.totalLines, done = state.progress?.lines;
  return `<div class="taskbar" role="status"><span class="spinner" aria-hidden="true"></span><div><b>${esc(state.task || 'Working')}</b><span id="progress">${esc(text)}</span>${total ? `<i class="meter"><i style="width:${Math.min(100, (100 * done) / total).toFixed(1)}%"></i></i>` : ''}</div><button type="button" class="link danger" data-action="cancel">Cancel</button></div>`;
}
function notify(message, error = false) { state.error = error ? message : ''; state.notice = error ? '' : message; renderNotice(); }
function renderNotice() {
  const el = $('#notification'); if (!el) return;
  const error = [state.error, state.storageError].filter(Boolean).join(' ');
  el.innerHTML = error ? `<div role="alert" class="toast error">${icon('info')}<span>${esc(error)}</span><button type="button" class="link" data-action="dismiss" aria-label="Dismiss">${icon('x')}</button></div>` : state.notice ? `<div role="status" class="toast">${icon('check')}<span>${esc(state.notice)}</span><button type="button" class="link" data-action="dismiss" aria-label="Dismiss">${icon('x')}</button></div>` : '';
  el.querySelectorAll('[data-action="dismiss"]').forEach(b => { b.onclick = () => { state.error = ''; state.notice = ''; renderNotice(); }; });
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
        <p class="alt">Or <button type="button" class="link" data-view="games">paste a PGN</button> · <button type="button" class="link" data-action="sample">try sample games</button></p>
      </div>
      <ol class="steps" aria-label="How it works">
        <li>${icon('download')}<b>Import</b><span>Lichess, Chess.com or PGN</span></li>
        <li>${icon('search')}<b>Find leaks</b><span>Stockfish checks every move until the first mistake</span></li>
        <li>${icon('train')}<b>Train</b><span>Spaced repetition on your positions</span></li>
      </ol>
    </section>`;
  const q = queue(), cov = coverage(state.cards), top = state.mistakes.filter(m => m.by === 'you').slice(0, 3), slips = state.mistakes.filter(m => m.by === 'opponent');
  const pending = estimatePositions();
  const missed = slips.reduce((n, m) => n + m.missed, 0), punished = slips.reduce((n, m) => n + m.punished, 0);
  return `
    <header class="page-head">
      <div><h1>${state.profile ? `${esc(state.profile.username)}’s repertoire` : 'Your repertoire'}</h1>
      <p class="sub">${plural(games, 'game')}${state.profile?.lastSync ? ` · synced ${esc(ago(state.profile.lastSync))}` : ''}${you() ? ` · playing as <b>${esc(you())}</b>` : ''}</p></div>
      ${state.profile ? `<button type="button" class="button" data-action="sync" ${occupied() ? 'disabled' : ''}>${icon('sync')}Sync new games</button>` : ''}
    </header>
    <div class="home-grid">
      ${!state.cards.length || pending ? `<section class="card grow">
        <div>${icon('flame', 'big')}</div>
        <div><h2>${state.cards.length ? 'New games to forge' : 'Forge your repertoire'}</h2><p>${pending ? `About ${plural(pending, 'position')} to analyse${state.cards.length ? ' from your latest games' : ''}. You can keep using the app while it runs.` : 'Everything is analysed.'}</p></div>
        <button type="button" class="button primary" data-action="grow" ${occupied() || !pending ? 'disabled' : ''}>${icon('bolt')}${state.cards.length ? 'Analyse new games' : 'Start'}</button></section>` : ''}
      <section class="card train-cta ${q.length ? '' : 'calm'}">
        <h2>${q.length ? `${q.length} position${q.length === 1 ? '' : 's'} to train` : state.cards.length ? 'All caught up' : 'Training starts after analysis'}</h2>
        <p>${q.length ? `${plural(q.filter(c => c.kind === 'fix').length, 'fix', 'fixes')} · ${plural(q.filter(c => c.kind === 'punish').length, 'punishment')} · ${plural(q.filter(c => c.kind === 'move' || !c.kind).length, 'line move')}` : state.cards.length ? `Next review ${esc(nextDue())}.` : 'Your mistakes become your first lessons.'}</p>
        <div class="row"><button type="button" class="button primary" data-action="start-review" ${q.length ? '' : 'disabled'}>${icon('play')}Train now</button>${streak(state.reviewLog) ? `<span class="streak">${icon('flame')}${plural(streak(state.reviewLog), 'day')} in a row</span>` : ''}</div>
      </section>
      <section class="card sides">
        <h2>Repertoire</h2>
        ${['w', 'b'].map(side => `<button type="button" class="side" data-side-open="${side}"><img src="./pieces/${side}k.svg" alt=""><span><b>${side === 'w' ? 'White' : 'Black'}</b><small>${plural(cov[side].positions, 'position')} · ${plural(cov[side].fixes, 'fix', 'fixes')}</small></span>${icon('next')}</button>`).join('')}
      </section>
      <section class="card leaks-preview">
        <header class="row-between"><h2>Biggest leaks</h2><button type="button" class="link" data-view="leaks">All leaks</button></header>
        ${top.length ? `<ul class="leak-list compact">${top.map(leakRow).join('')}</ul>` : `<p class="muted">${state.cards.length ? 'No mistakes found within your analysis depth. Nice.' : 'Analyse your games to see where you lose points.'}</p>`}
        ${slips.length ? `<p class="punish-summary">${icon('target')}Opponents slipped ${slips.reduce((n, m) => n + m.count, 0)} times: you punished ${punished}, missed ${missed}. <button type="button" class="link" data-leaks-tab="opponent">See them</button></p>` : ''}
      </section>
    </div>`;
}
function connectForm(compact = false) {
  const p = state.profile || { platform: 'lichess', username: '' };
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
  const reviewed = state.cards.filter(c => c.repetitions || c.lapses || c.reviewed);
  if (!reviewed.length) return 'tomorrow';
  const t = Math.min(...reviewed.map(c => c.due)), d = (t - Date.now()) / 3600000;
  return d < 1 ? 'within the hour' : d < 24 ? `in ${Math.round(d)} h` : `in ${Math.round(d / 24)} days`;
}

// ---------- Leaks ----------
const contextCache = new Map();
let indexedGraph, contextIndex;
function contexts() {
  if (indexedGraph !== state.graph || !contextCache.size) {
    contextIndex = buildContextIndex(state.graph.lines || [], rootFen()); indexedGraph = state.graph; contextCache.set('indexed', true);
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
    const after = new Chess(m.fen); after.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
    thumb = miniBoard(after.fen(), { flipped: after.turn() === 'b', arrows: m.reply ? [{ from: m.reply.slice(0, 2), to: m.reply.slice(2, 4), kind: 'punish', weight: 0.9 }] : [] });
  }
  return `<li class="leak ${mine ? '' : 'slip'}">
    <button type="button" class="leak-board" data-open-key="${esc(mine ? m.key : childKey(m))}" aria-label="Open position">${thumb}</button>
    <div class="leak-text">
      <p class="fine">${esc(ctx?.opening || 'Opening context unavailable')} · ${esc(ctx?.variation || 'Variation unavailable')}</p>
      <p class="line">${line ? esc(line) : ctx ? 'Start position' : 'Position context unavailable'}</p>
      ${mine
    ? `<p><span class="tag bad">${esc(m.san)}</span> played ${m.count}× · better <span class="tag good">${esc(m.bestSan)}</span></p>`
    : `<p>They played <span class="tag bad">${esc(m.san)}</span> ${m.count}×${m.replySan ? ` · punish with <span class="tag gold">${esc(m.replySan)}</span>` : ''}</p><p class="fine">${m.punished ? `Punished ${m.punished}` : ''}${m.punished && m.missed ? ' · ' : ''}${m.missed ? `<span class="miss">missed ${m.missed}</span>` : ''}</p>`}
    </div>
    <div class="leak-side"><b class="loss">${mine ? '−' : '+'}${pawns}</b><small>pawns</small>${m.games[0] ? `<a href="${esc(m.games[0])}" target="_blank" rel="noopener" class="link">game</a>` : ''}<button type="button" class="link" data-practice="${esc(mine ? m.key : childKey(m))}" ${state.dismissed.includes(m.id) ? 'disabled' : ''}>Practise</button><button type="button" class="link" data-dismiss-mistake="${esc(m.id)}">${state.dismissed.includes(m.id) ? 'Reinstate' : 'Dismiss mistake'}</button></div>
  </li>`;
}
function childKey(m) { const c = new Chess(m.fen); c.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }); return positionKey(c.fen()); }
function orphanDismissals() {
  const ids = new Set(state.mistakes.map(m => m.id));
  return state.dismissed.filter(id => !ids.has(id)).map(id => {
    const key = state.dismissedPositions[id];
    const node = key && (state.graph.nodes[key] || state.sourceGraph?.nodes[key]);
    const ctx = key ? contexts().get(key) : null;
    return { id, key, fen: node?.fen || null, opening: ctx?.opening || 'Opening context unavailable', line: ctx ? moveText(ctx.sans, ctx.start) : '' };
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
function viewLeaks() {
  const visible = state.mistakes.filter(m => state.showDismissed || !state.dismissed.includes(m.id));
  const mine = visible.filter(m => m.by === 'you'), theirs = visible.filter(m => m.by === 'opponent');
  const list = selectMistakes(state.leaksTab === 'you' ? mine : theirs, contexts(), {sort:state.leakSort, search:state.leakSearch});
  const orphans = state.showDismissed ? orphanDismissals() : [];
  const lost = mine.reduce((n, m) => n + m.count * Math.min(m.loss, 1000), 0) / 100;
  return `
    <header class="page-head"><div><h1>Leaks</h1><p class="sub">${mine.length ? `${plural(mine.length, 'mistake')} cost you about ${plural(Math.max(1, Math.round(lost)), 'pawn')} across your games.` : 'Where your games turn: your first mistakes, and the ones your opponents make.'}</p></div></header>
    <label class="check"><input id="show-dismissed" type="checkbox" ${state.showDismissed ? 'checked' : ''}>Show dismissed</label><p class="fine">Dismissal hides recall cards at this position, not repertoire moves or line drills. Reinstate anytime.</p>
    <div class="leak-controls"><label>Search mistakes<input id="leak-search" type="search" value="${esc(state.leakSearch)}" placeholder="Opening, variation or move…"></label><label>Sort mistakes<select id="leak-sort">${[['cost','Total cost (loss × frequency)'],['frequency','Frequency'],['opening','Opening / ECO'],['variation','Variation']].map(([v,l])=>`<option value="${v}" ${state.leakSort===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
    <p class="fine">Opening and variation tags come from PGNs; otherwise a move prefix is shown. Transpositions use their first imported context.</p>
    <div class="tabs" role="tablist">
      <button type="button" role="tab" data-leaks-tab="you" aria-selected="${state.leaksTab === 'you'}">Your mistakes <em>${mine.length}</em></button>
      <button type="button" role="tab" data-leaks-tab="opponent" aria-selected="${state.leaksTab === 'opponent'}">Opponents’ slips <em>${theirs.length}</em></button>
    </div>
    ${list.length ? `<ul class="leak-list">${list.slice(0, state.leakLimit).map(leakRow).join('')}</ul><div class="row-between"><p class="fine">Showing ${Math.min(state.leakLimit,list.length)} of ${list.length}</p>${list.length > state.leakLimit ? '<button type="button" class="button" data-action="more-leaks">Show 100 more</button>' : ''}</div>`
    : `<div class="empty">${icon('leaks', 'big')}<h2>${state.cards.length ? 'Nothing here' : 'No analysis yet'}</h2><p>${state.cards.length ? (state.leaksTab === 'you' ? 'No mistakes above your threshold. Raise the depth or lower the threshold in Settings to dig deeper.' : 'No opponent mistakes found yet.') : 'Analyse your games and every first mistake shows up here, most costly first.'}</p>${state.cards.length ? '' : `<button type="button" class="button primary" data-view="home">Go to Home</button>`}</div>`}
    ${orphans.length ? `<section class="card orphan-card"><h2>Dismissed positions no longer in your analysis</h2><p class="fine">Reinstating restores their recall cards to training.</p><ul class="leak-list">${orphans.map(orphanRow).join('')}</ul></section>` : ''}`;
}

// ---------- Repertoire explorer ----------
function viewRepertoire() {
  const fen = currentFen(), turn = fen.split(' ')[1], card = cardFor(currentKey()), edges = continuations();
  const ucis = pathUcis() || [], sans = []; { const c = new Chess(rootFen()); for (const u of ucis) sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); }
  const mine = turn === state.side;
  const known = you();
  const total = edges.reduce((n, e) => n + e.count, 0) || 1;
  const mm = mistakeMap();
  return `
    <header class="page-head"><div><h1>Repertoire</h1><p class="sub">${known ? `Lines you played as ${state.side === 'w' ? 'White' : 'Black'}, cut at the first mistake.` : 'All imported lines, cut at the first mistake. Set your username in Settings to split by colour.'}</p></div>
      <div class="segmented" role="radiogroup" aria-label="Colour">${['w', 'b'].map(s => `<button type="button" role="radio" aria-checked="${state.side === s}" data-side="${s}"><img src="./pieces/${s}k.svg" alt="">${s === 'w' ? 'White' : 'Black'}</button>`).join('')}</div></header>
    <div class="studio">
      <section class="board-col">
        <div id="board" class="board"></div>
        <div class="board-bar">
          <div class="nav-buttons">${[['first', 'Start'], ['back', 'Back'], ['next', 'Forward'], ['last', 'End of line']].map(([a, l]) => `<button type="button" class="ghost-icon" data-action="${a}" aria-label="${l}">${icon(a)}</button>`).join('')}</div>
          <span class="turn" data-testid="position-label">${turn === 'w' ? 'White' : 'Black'} to move</span>
          <button type="button" class="ghost-icon" data-action="flip" aria-label="Flip board">${icon('flip')}</button>
        </div>
      </section>
      <section class="panel">
        <nav class="crumbs" aria-label="Moves so far"><button type="button" class="crumb" data-crumb="0">Start</button>${sans.map((s, i) => `<button type="button" class="crumb ${i === sans.length - 1 ? 'current' : ''}" data-crumb="${i + 1}">${esc(moveText([s], (() => { const c = new Chess(rootFen()); for (const u of ucis.slice(0, i)) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return c.fen(); })()))}</button>`).join('')}</nav>
        ${card && mine ? yourMoveBlock(card) : ''}
        <h2 class="panel-title">${mine ? 'In your games' : 'Opponents replied'}</h2>
        ${edges.length ? `<ul class="replies">${edges.map(e => {
    const m = mm.get(currentKey() + ':' + e.uci);
    const tags = [e.refutation ? `<span class="tag good">${mine ? 'punishes' : 'refutes'}</span>` : '', m ? `<span class="tag bad">${m.by === 'you' ? 'your mistake' : 'mistake'} −${(Math.min(m.loss, 9999) / 100).toFixed(1)}</span>` : '', e.manual ? '<span class="tag">added</span>' : '', card?.uci === e.uci && mine ? `<span class="tag good">repertoire</span>` : ''].join('');
    return `<li><button type="button" data-to="${esc(e.to)}"><b>${esc(e.san)}</b><span class="freq"><i style="width:${(100 * e.count / total).toFixed(0)}%"></i></span><small>${e.count}×</small>${tags}</button></li>`;
  }).join('')}</ul>` : `<p class="muted">${state.cards.length ? 'End of this line.' : 'Nothing analysed yet.'} Play a move on the board to add your own.</p>`}
        <details class="deeper" ${state.inspection ? 'open' : ''}>
          <summary>${icon('search')}Look deeper</summary>
          <div class="deeper-actions"><button type="button" class="button small" data-action="evaluate" ${occupied() ? 'disabled' : ''}>Stockfish</button><button type="button" class="button small" data-action="theory" ${occupied() ? 'disabled' : ''}>Opening database</button><button type="button" class="button small" data-action="maia" ${occupied() ? 'disabled' : ''}>Maia (human moves)</button><button type="button" class="button small" data-action="copy-fen">Copy FEN</button></div>
          <div id="insight">${insightMarkup()}</div>
        </details>
      </section>
    </div>`;
}
function yourMoveBlock(card) {
  const kind = card.kind || 'move';
  return `<div class="your-move kind-${kind}">
    <span class="label">${kind === 'fix' ? 'Fix' : kind === 'punish' ? 'Punish' : 'Your move'}</span>
    <b class="san">${esc(card.san)}</b>
    <p>${kind === 'fix' ? `You played <span class="tag bad">${esc(card.playedSan || '?')}</span>${card.loss ? `, losing ${(card.loss / 100).toFixed(1)}` : ''}. Stockfish’s choice replaces it.` : kind === 'punish' ? 'Your opponent just erred. This is the move that makes them pay.' : `${card.source === 'theory' ? 'Book move' : 'Your own move'}${card.seen ? `, played in ${card.seen} game${card.seen === 1 ? '' : 's'}` : ''}.`}</p>
  </div>`;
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
  if (data.maia) out.push(`<p><b>Maia-2 · ${esc(data.maiaRating || MAIA_RATING)}</b> predicts</p>${data.maia.slice(0, 5).map(m => `<div class="theory-row"><b>${esc(sanOf(fen, m.uci))}</b><span>${(100 * m.probability).toFixed(1)}%</span></div>`).join('')}`);
  return out.join('');
}

// ---------- Train ----------
function currentReview() { return activeCards().find(c => c.id === state.reviewId) || queue()[0] || null; }
function viewTrain() {
  return `
    <header class="page-head"><div><h1>Train</h1><p class="sub">${state.trainMode === 'review' ? 'Find your repertoire move. Mistakes and punishments come first.' : 'Play your lines against the replies you actually face.'}</p></div>
      <div class="segmented" role="radiogroup" aria-label="Training mode"><button type="button" role="radio" aria-checked="${state.trainMode === 'review'}" data-train="review">Review</button><button type="button" role="radio" aria-checked="${state.trainMode === 'drill'}" data-train="drill">Play lines</button></div></header>
    ${state.trainMode === 'review' ? reviewMarkup() : drillMarkup()}`;
}
function reviewMarkup() {
  const c = currentReview(), q = queue();
  if (!c) return `<div class="empty">${icon('check', 'big')}<h2>${state.cards.length ? 'All caught up' : 'No positions yet'}</h2><p>${state.cards.length ? `Next review ${esc(nextDue())}. ${state.session.done ? `Today: ${state.session.right}/${state.session.done} right.` : ''}` : 'Analyse your games first: each first mistake becomes a position to train.'}</p>${state.cards.length ? '<button type="button" class="button" data-train="drill">Play your lines instead</button>' : '<button type="button" class="button primary" data-view="home">Go to Home</button>'}</div>`;
  const turn = c.fen.split(' ')[1], kind = c.kind || 'move', a = state.answer;
  const ctx = context(c.id), line = ctx ? moveText(ctx.sans, ctx.start) : '';
  const preview = a ? intervalPreview(c) : null;
  return `
    <div class="studio train">
      <section class="board-col"><div id="board" class="board"></div>
        <div class="progress-line"><span>${state.session.done} done · ${q.length} left</span><i class="meter"><i style="width:${(100 * state.session.done / Math.max(1, state.session.done + q.length)).toFixed(0)}%"></i></i></div></section>
      <section class="panel">
        <div class="prompt kind-${kind}">
          <span class="label">${kind === 'fix' ? 'Fix a leak' : kind === 'punish' ? 'Punish it' : 'Your line'}</span>
          <h2>${a ? (a.revealed ? 'Answer' : a.correct ? 'Correct' : 'Not quite') : `${turn === 'w' ? 'White' : 'Black'} to move`}</h2>
          <p class="line">${line ? esc(line) : 'Starting position'}</p>
          ${!a ? `<p>${kind === 'fix' ? `You used to play <span class="tag bad">${esc(c.playedSan || '?')}</span> here.` : kind === 'punish' ? 'Your opponent just made a mistake.' : c.seen ? `You reached this in ${c.seen} game${c.seen === 1 ? '' : 's'}.` : ''} Play your move on the board.</p><button type="button" class="link" data-action="reveal">Show answer</button>`
    : `<div class="answer-line">${a.correct ? icon('check', 'ok') : a.revealed ? icon('eye', 'ok') : icon('x', 'no')}<span>${a.correct || a.revealed ? '' : `You played <b>${esc(a.san)}</b>. `}The move is <b class="san">${esc(c.san)}</b>.</span></div>
          <p class="fine">${c.source === 'theory' ? 'Book move you play.' : c.source === 'your games' ? 'Your own move from your games.' : `Stockfish’s move${c.loss ? `; ${esc(c.playedSan)} lost ${(c.loss / 100).toFixed(1)} pawns` : ''}.`}</p>
          <div class="grades" role="group" aria-label="How well did you know it?">${['again', 'hard', 'good', 'easy'].map((g, i) => `<button type="button" data-grade="${g}" class="grade-${g}"><b>${g[0].toUpperCase() + g.slice(1)}</b><small>${esc(preview[g])}</small><kbd>${i + 1}</kbd></button>`).join('')}</div>`}
        </div>
      </section>
    </div>`;
}
function drillMarkup() {
  const d = state.drill, has = (state.graph.lines || []).some(l => l.moves.length);
  if (!has) return `<div class="empty">${icon('play', 'big')}<h2>No lines yet</h2><p>Import and analyse games to play through your repertoire.</p></div>`;
  const messages = { exhausted: ['End of your line', 'You know this branch to the end.'], refutation: ['Punished', 'You found the refutation.'], refuted: ['Refuted', 'That move was a mistake in your games, and here is how it gets punished.'], 'off-book': ['Out of your repertoire', 'That is not a move from your games.'], 'missed-refutation': ['Missed punishment', 'Your opponent erred and the punishing move was available.'] };
  const msg = d?.outcome ? messages[d.outcome] : null;
  const expected = d?.expected?.map(uci => sanOf(d.previousFen, uci)).join(', ');
  return `
    <div class="studio train">
      <section class="board-col"><div id="board" class="board"></div></section>
      <section class="panel">
        <div class="segmented" role="radiogroup" aria-label="Play as">${['w', 'b'].map(s => `<button type="button" role="radio" aria-checked="${state.drillSide === s}" data-drill-side="${s}"><img src="./pieces/${s}k.svg" alt="">${s === 'w' ? 'White' : 'Black'}</button>`).join('')}</div>
        <div class="prompt" id="drill-status" role="status">
          <h2>${d ? (msg ? esc(msg[0]) : 'Your move') : 'Ready'}</h2>
          <p>${d ? (msg ? esc(msg[1]) : 'Opponents reply as often as they did in your games.') : 'Play your repertoire against the replies you meet most.'}${expected ? ` Expected: <b>${esc(expected)}</b>.` : ''}</p>
          ${d?.moves.length ? `<p class="line">${esc(moveText(d.moves.map(m => m.san), rootFen()))}</p>` : ''}
          <button type="button" class="button primary" data-action="start-drill" ${occupied() ? 'disabled' : ''}>${icon('play')}${d ? 'Play again' : 'Start'}</button>
        </div>
      </section>
    </div>`;
}

// ---------- Games ----------
function viewGames() {
  const source = state.sourceGraph || state.graph;
  const games = [], byGame = new Map((state.graph.lines || []).filter(l => l.game !== undefined).map(l => [l.game, l]));
  for (const line of source.lines || []) if (line.game !== undefined && !games.some(g => g.game === line.game)) games.push(line);
  const recent = games.slice(-60).reverse();
  const a = archiveOptions(state.archive);
  const speeds = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Classical']];
  return `
    <header class="page-head"><div><h1>Games</h1><p class="sub">${source.games} imported${state.profile ? ` · ${esc(state.profile.platform === 'lichess' ? 'Lichess' : 'Chess.com')} ${esc(state.profile.username)}` : ''}</p></div></header>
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
      <header class="row-between"><h2>Imported games</h2>${source.games ? `<button type="button" class="button primary small" data-action="grow" ${occupied() ? 'disabled' : ''}>${icon('bolt')}Analyse</button>` : ''}</header>
      ${recent.length ? `<ul class="game-list">${recent.map(g => {
    const pruned = byGame.get(g.game);
    const me = you().toLowerCase(), color = g.white?.toLowerCase() === me ? 'w' : g.black?.toLowerCase() === me ? 'b' : null;
    const outcome = g.result === '1/2-1/2' ? 'draw' : !color || g.result === '*' ? '' : (g.result === '1-0') === (color === 'w') ? 'win' : 'loss';
    const leak = pruned?.mistakePly !== undefined ? `<span class="tag ${pruned.mistakeBy === 'you' ? 'bad' : 'good'}">${pruned.mistakeBy === 'you' ? 'your slip' : 'their slip'} move ${Math.floor(pruned.mistakePly / 2) + 1}</span>` : '';
    return `<li><span class="result ${outcome}">${outcome ? outcome[0].toUpperCase() : esc(g.result || '*')}</span><span class="players">${color ? `<img src="./pieces/${color}k.svg" alt="${color === 'w' ? 'White' : 'Black'}">` : ''}<b>${esc(g.white || '?')}</b> – <b>${esc(g.black || '?')}</b></span>${leak}${g.gameId ? `<a href="${esc(g.gameId)}" target="_blank" rel="noopener" class="link">open</a>` : ''}</li>`;
  }).join('')}</ul>` : '<p class="muted">No games yet.</p>'}
      ${source.warnings?.length ? `<details class="options"><summary>${source.warnings.length} skipped game${source.warnings.length === 1 ? '' : 's'}</summary><ul class="fine">${source.warnings.slice(-30).map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
    </section>`;
}

// ---------- dialogs ----------
function dialogs() {
  const s = state.settings;
  const num = (k, label, min, max, step, hint = '') => `<label>${label}<input name="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${esc(s[k])}" required>${hint ? `<small>${hint}</small>` : ''}</label>`;
  return `
  <dialog id="settings-dialog" class="sheet" aria-label="Settings"><form id="settings-form" method="dialog">
    <header><h2>Settings</h2><button type="button" class="ghost-icon" data-action="close-dialog" aria-label="Close">${icon('x')}</button></header>
    <div class="sheet-body">
      <details class="help"><summary>Help &amp; getting started</summary>
        <h3>Build your repertoire</h3><p>Import PGNs or fetch games by username on Home. Set your username and training colour here, then analyse your games. Sound moves you played become recall cards. The first mistake in each line is kept with its immediate refutation; later moves are pruned. Transpositions share a position.</p>
        <h3>Browse and analyse</h3><p>Repertoire lets you follow and extend lines. Under Look deeper, Stockfish shows three candidate moves with scores, reached depth and continuations up to eight full moves. Increase Stockfish depth here for deeper searches; this takes longer. Scores are from the side-to-move perspective, in pawns; # means mate. Lines are predictions, not guaranteed replies.</p>
        <p>Opening database bars show White wins / draws / Black wins, always in that order, plus game counts and move popularity, like Lichess. These are historical outcomes, not engine win probabilities. The selected Masters, Lichess or custom PGN book supplies the reference. Maia predicts likely human moves, not optimal play.</p>
        <h3>Train and review</h3><p>Train asks you to play the remembered move. Reveal or try your answer, then grade recall for spaced repetition. Line drills play through the repertoire and stop at exhaustion or a mistake/refutation. Leaks groups mistakes and missed punishments from your games.</p>
        <h3>Cloud processing</h3><p>On-device processing is the default. Optional Cloudflare processing sends your public Lichess username and settings to the hosted backend; keep the tab open, or resume the job later in the same tab. It uses bounded, node-limited Stockfish analysis and currently skips no opening theory. Direct Chess.com fetching uses on-device or the native CLI. Free quotas still apply. Restore the downloaded JSON here, then delete the cloud job when finished.</p>
        <h3>Backups and privacy</h3><p>Your local repertoire and progress live in this browser/device, not an account. Export JSON regularly and restore it to transfer between web and Android. PGN exports lines; Anki and CSV export cards. Importing or syncing more games grows your repertoire; cached analysis can be reused. Clearing site data deletes local work. Cancel preserves the previous repertoire; browser capacity stops keep completed imports.</p>
      </details>
      <section><h3>You</h3>
        <label>Your username<input name="username" maxlength="40" value="${esc(s.username)}" placeholder="Name as it appears in your PGNs"><small>Only your moves become repertoire; the other side’s moves become replies to prepare for.</small></label>
        <label>Train<select name="trainSide">${[['both', 'Both colours'], ['white', 'White only'], ['black', 'Black only']].map(([k, l]) => `<option value="${k}" ${s.trainSide === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${num('newPerDay', 'New positions per day', 0, 500, 1)}
      </section>
      <section><h3>Analysis</h3>
        ${num('depth', 'Stockfish depth', 4, 20, 1, 'Higher is slower and more accurate.')}
        ${num('mistakeCp', 'Mistake threshold (centipawns)', 1, 500, 1, '100 centipawns = 1 pawn. Moves that lose more than this count as mistakes.')}
        <label>Opening reference<select id="theory-source" name="source">${[['masters', 'Lichess Masters'], ['lichess', 'Lichess 2200+ players'], ['book', 'Your own book PGN'], ['none', 'None (engine only)']].map(([k, l]) => `<option value="${k}" ${state.source === k ? 'selected' : ''}>${l}</option>`).join('')}</select><small>Well-known theory moves are accepted without engine checks.</small></label>
        <label class="file-line">${icon('book')}<span>${state.book ? `${state.book.games} book games loaded` : 'Import a book PGN'}</span><input type="file" id="book-file" accept=".pgn,.txt" class="sr-only"></label>
        <details><summary>More analysis options</summary><div class="form-grid">
          ${num('maxPly', 'Max ply analysed', 2, 160, 1)}${num('theoryPlies', 'Theory look-up ply', 0, 40, 1)}${num('minTheoryGames', 'Min theory games', 1, 1000000, 1)}${num('maxTheoryDrop', 'Max expected-score drop', 0, 0.5, 0.01)}
        </div>
        <label>Maia rating<select name="maiaRating">${Array.from({ length: 11 }, (_, i) => 1000 + i * 100).map(elo => `<option value="${elo}" ${elo === (s.maiaRating || MAIA_RATING) ? 'selected' : ''}>${elo === 1000 ? 'Below 1100' : elo === 2000 ? '2000+' : elo}</option>`).join('')}</select></label>
        <label>Cloud backend<input name="cloudUrl" type="url" value="${esc(s.cloudUrl || DEFAULT_CLOUD_URL)}"></label></details>
      </section>
      <section><h3>Appearance</h3>
        <div class="segmented" role="radiogroup" aria-label="Theme">${['auto', 'light', 'dark'].map(t => `<label><input type="radio" name="theme" value="${t}" ${s.theme === t ? 'checked' : ''}><span>${t[0].toUpperCase() + t.slice(1)}</span></label>`).join('')}</div>
      </section>
      <section><h3>Your data</h3>
        <p class="fine">Everything stays in this browser. Back up regularly: clearing site data deletes it.</p>
        <div class="data-buttons">
          <button type="button" class="button small" data-action="backup">${icon('download')}Backup (JSON)</button>
          <label class="button small" for="restore-file">${icon('upload')}Restore<input id="restore-file" type="file" accept=".json" class="sr-only"></label>
          <button type="button" class="button small" data-action="export-pgn">PGN</button>
          <button type="button" class="button small" data-action="export-anki" ${state.cards.length ? '' : 'disabled'}>Anki deck</button>
          <button type="button" class="button small" data-action="export-csv" ${state.cards.length ? '' : 'disabled'}>CSV</button>
        </div>
        <button type="button" class="link danger" data-action="reset">Delete games, repertoire and progress</button>
      </section>
      <p class="fine"><a href="./credits.html" target="_blank" rel="noopener">Credits and licences</a> · Stockfish 17.1 runs on this device. Engine scores depend on depth; theory statistics are not proofs.</p>
    </div>
    <footer><button type="button" class="button" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">Save</button></footer>
  </form></dialog>
  <dialog id="maia-dialog" class="mini" aria-label="Maia predictions"><h2>Load Maia?</h2><p>About ${Math.round((MAIA_MODEL_BYTES + MAIA_RUNTIME_BYTES) / 1_000_000)} MB, downloaded once, then it predicts human moves on this device. Popularity, not quality.</p><div class="row end"><button type="button" class="button" data-action="close-dialog">Cancel</button><button type="button" class="button primary" data-action="load-maia">Load Maia</button></div></dialog>`;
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
    options = { fen, flipped: state.side === 'b', interactive: !occupied(), arrows, last: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null, onMove: addOwnMove };
  } else if (state.view === 'train' && state.trainMode === 'review') {
    const c = currentReview(); if (!c) return;
    const a = state.answer, arrows = [];
    if (a) { arrows.push({ from: c.uci.slice(0, 2), to: c.uci.slice(2, 4), kind: 'good', weight: 1 }); if (!a.correct && a.uci) arrows.push({ from: a.uci.slice(0, 2), to: a.uci.slice(2, 4), kind: 'bad', weight: 0.5 }); }
    options = { fen: c.fen, flipped: c.fen.split(' ')[1] === 'b', interactive: !a, arrows, onMove: answerReview };
  } else if (state.view === 'train') {
    const d = state.drill, fen = d?.fen || rootFen(), arrows = [];
    if (d?.outcome && d.expected?.length) for (const u of d.expected) arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: 'good', weight: 0.8 });
    const last = d?.moves.at(-1)?.uci;
    options = { fen, flipped: (d?.side || state.drillSide) === 'b', interactive: Boolean(d && !d.outcome && d.turn === d.side) && !occupied(), arrows, last: last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null, onMove: drillMove };
  }
  board = options ? mountBoard(el, options) : null;
}

// ---------- actions ----------
async function addOwnMove(uci) {
  try {
    const key = currentKey();
    state.graph = addMove(state.graph, key, uci);
    state.sourceGraph = preserveManualPath(state.graph, key, uci);
    const edge = state.graph.nodes[key].edges.find(e => e.uci === uci);
    state.path.push(edge.to); state.inspection = null;
    await save(); render();
    notify(`Added ${edge.san} to your repertoire. Analyse again to check it with Stockfish.`);
  } catch (e) { notify(e.message, true); }
}
function preserveManualPath(graph, key, uci) {
  const source = structuredClone(state.sourceGraph || graph), root = graph.root, moves = [...(pathUcis() || []), uci];
  const chess = new Chess(graph.nodes[root].fen);
  for (const token of moves) {
    const from = positionKey(chess.fen());
    source.nodes[from] ||= { key: from, fen: chess.fen(), visits: 0, edges: [] };
    const m = chess.move({ from: token.slice(0, 2), to: token.slice(2, 4), promotion: token[4] }), to = positionKey(chess.fen());
    source.nodes[to] ||= { key: to, fen: chess.fen(), visits: 0, edges: [] };
    if (!source.nodes[from].edges.some(e => e.uci === token)) source.nodes[from].edges.push({ uci: token, san: m.san, to, count: 0, manual: true });
  }
  source.lines ||= []; source.lines.push({ root, fen: graph.nodes[root].fen, moves, white: state.side === 'w' ? you() : '', black: state.side === 'b' ? you() : '', manual: true });
  return source;
}
async function answerReview(uci) {
  const c = currentReview(); if (!c || state.answer) return;
  state.reviewId = c.id;
  state.answer = { uci, san: sanOf(c.fen, uci), correct: uci === c.uci };
  render();
  $('.prompt')?.scrollIntoView?.({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
async function grade(g) {
  const c = currentReview(); if (!c || !state.answer) return;
  const fresh = !c.repetitions && !c.lapses && !c.reviewed;
  state.cards = state.cards.map(x => x.id === c.id ? { ...reviewCard(x, g), reviewed: true } : x);
  state.reviewLog.push({ t: Date.now(), id: c.id, grade: g, correct: state.answer.correct, fresh });
  state.session.done++; if (state.answer.correct) state.session.right++;
  state.answer = null; state.reviewId = null;
  await save(); render();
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
  state.drill = startDrill(state.graph, state.drillSide, state.graph.root);
  if (you()) state.drill.lines = linesForSide(state.drill.lines, state.drillSide, you());
  if (!state.drill.lines.length) state.drill.outcome = 'exhausted';
  render();
  const d = state.drill;
  if (!d.outcome && d.turn !== d.side) setTimeout(() => { const reply = chooseDrillReply(drillChoices(d)); if (reply && state.drill === d) { state.drill = advanceDrill(d, reply); render(); } }, 380);
}

async function importText(text, isBook = false, duringTask = false) {
  if (occupied() && !duringTask) return;
  try {
    if (new TextEncoder().encode(text).byteLength > 10 * 1024 * 1024) throw new Error('PGN limit is 10 MB per file. Split the file first.');
    if (isBook && state.book && !confirm('Replace your existing reference book?')) return;
    const before = state.sourceGraph || state.graph;
    const result = importPgn(text, isBook ? undefined : before, { deduplicate: !isBook });
    if (result.games <= (isBook ? 0 : before.games)) { if (!isBook && !result.warnings?.length) { notify('No new games: duplicates skipped.'); return false; } throw new Error(`No valid new games found. ${result.warnings?.at(-1) || 'Check the PGN notation.'}`); }
    if (isBook) state.book = result;
    let identity = '';
    if (!isBook) { state.sourceGraph = result; state.graph = state.cards.length ? state.graph : result; identity = adoptIdentity(result); }
    state.draft = isBook ? state.draft : '';
    contextCache.clear();
    await save(); render();
    notify(isBook ? `Book loaded: ${plural(result.games, 'game')}.` : `Added ${plural(result.games - before.games, 'game')}.${result.warnings?.length ? ` ${result.warnings.length} skipped.` : ''}${identity} Analyse them to grow your repertoire.`);
    return true;
  } catch (e) { notify(`Import failed: ${e.message}`, true); }
}
function adoptIdentity(graph) {
  if (state.settings.username) return '';
  const id = detectIdentity(graph.lines);
  if (!id) return '';
  state.settings = { ...state.settings, username: id.name };
  return ` Playing as ${id.name} (in ${Math.round(id.share * 100)}% of games); change it in Settings.`;
}

async function task(label, fn) {
  if (occupied()) return;
  state.busy = true; state.task = label; state.controller = new AbortController(); state.progress = null; state.error = ''; render();
  try { await fn(state.controller.signal); }
  catch (e) { notify(state.controller?.signal.aborted ? 'Cancelled. Nothing was lost; analysed positions are remembered.' : e.message, true); }
  finally { state.engine?.close(); state.engine = null; state.busy = false; state.controller = null; render(); }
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
  finally { state.engine?.close(); state.engine = null; state.background = false; state.backgroundController = null; state.task = ''; state.progress = null; render(); }
}
function updateProgress(p) {
  state.progress = typeof p === 'string' ? p : { ...state.progress, ...p };
  const bar = $('.taskbar');
  if (bar) bar.outerHTML = taskBar();
  $('[data-action="cancel"]')?.addEventListener('click', () => runAction('cancel'));
}
async function engine(signal) {
  if (state.engine) return state.engine;
  let listener;
  const cancelled = new Promise((_, reject) => { listener = () => reject(new DOMException('Cancelled', 'AbortError')); signal.addEventListener('abort', listener, { once: true }); });
  const loading = createEngine(m => { if (!signal.aborted) updateProgress(m); }).then(e => { if (signal.aborted) { e.close(); throw new DOMException('Cancelled', 'AbortError'); } state.engine = e; return e; });
  try { return await Promise.race([loading, cancelled]); } finally { signal.removeEventListener('abort', listener); }
}
function bookTheory(fen) {
  const node = state.book?.nodes[positionKey(fen)];
  const moves = (node?.edges || []).map(e => ({ ...e, white: e.white || 0, draws: e.draws || 0, black: e.black || 0 }));
  return { source: 'User PGN results', white: moves.reduce((n, m) => n + m.white, 0), draws: moves.reduce((n, m) => n + m.draws, 0), black: moves.reduce((n, m) => n + m.black, 0), moves };
}
async function reference(fen, source, signal) { try { return await getTheory(fen, source, signal); } catch (e) { throw new Error(`Theory unavailable (${source}): ${e.message}`); } }
async function grow() {
  const source = state.sourceGraph || state.graph;
  if (!source.games) return;
  await backgroundTask('Forging your repertoire', async signal => {
    if (state.source === 'book' && !state.book) throw new Error('No book loaded. Import a book PGN in Settings or choose another opening reference.');
    const e = await engine(signal);
    const settings = { ...state.settings }, ref = state.source;
    if (ref === 'none') settings.theoryPlies = 0;
    const cache = state.analysisCache, theoryCache = ref === 'book' || ref === 'none' ? {} : (state.theoryCache[ref] ||= {});
    updateProgress({ lines: 0, totalLines: (source.lines || []).length });
    let last = 0;
    const result = await backsolve(source, { settings, signal, cache, theoryCache,
      evaluate: (fen, s) => { if (signal.aborted) throw new Error('Cancelled'); return e.evaluate(fen, s); },
      theory: ref === 'book' ? bookTheory : ref === 'none' ? undefined : fen => reference(fen, ref, signal),
      onProgress: p => { updateProgress(p); if (Date.now() - last > 15000) { last = Date.now(); persist().catch(() => {}); } } });
    const old = new Map(state.cards.map(c => [c.id, c]));
    state.graph = result.graph;
    state.cards = result.cards.map(c => { const o = old.get(c.id); return o && o.uci === c.uci ? { ...c, due: o.due, interval: o.interval, ease: o.ease, repetitions: o.repetitions, lapses: o.lapses, reviewed: o.reviewed } : c; });
    state.mistakes = result.mistakes; state.grownAt = Date.now(); state.grownGames = source.games; state.path = []; state.inspection = null; contextCache.clear();
    await save();
    const st = result.stats;
    notify(`Repertoire ready: ${state.cards.length} positions, ${st.yourMistakes} of your mistakes and ${st.opponentMistakes} opponent slips found.`);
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
  const before = state.sourceGraph || state.graph;
  const graph = structuredClone(before);
  let added = 0, capacityStop = false, matched = 0;
  // Background import: publish each batch as it arrives so the user can browse the growing
  // repertoire and train existing cards while the rest of the history is still fetching.
  state.background = true; state.backgroundController = new AbortController();
  state.task = sync ? 'Syncing new games' : `Importing ${username}`; state.progress = 'Starting…'; state.error = '';
  render();
  const signal = state.backgroundController.signal;
  let lastRender = 0, lastSave = 0;
  const publish = force => {
    added = graph.games - before.games;
    state.profile = { platform, username, lastSync: Date.now() };
    if (!state.settings.username) state.settings = { ...state.settings, username };
    if (added) { state.sourceGraph = graph; if (!state.cards.length) state.graph = graph; contextCache.clear(); }
    const now = Date.now();
    if (force || now - lastSave > 4000) { lastSave = now; persist().catch(() => {}); }
    // Never rebuild the DOM out from under an open dialog or a field the user is typing in.
    const ae = document.activeElement;
    const interacting = document.querySelector('dialog[open]') || (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    if (force || now - lastRender > 1000) { lastRender = now; if (interacting) updateProgress(state.progress); else render(); }
  };
  try {
    const result = await fetchGames(platform, username, { maxGames, minMoves, timeControls, since, until, signal,
      onProgress: p => { matched = p.matched; updateProgress(`Scanned ${p.scanned} · ${p.matched} matching · ${graph.games - before.games} added`); },
      onBatch: async text => {
        signal.throwIfAborted();
        const r = appendArchiveBatch(graph, text, { maxStoredPlies: Math.max(80, state.settings.maxPly) });
        if (r.stopped) { capacityStop = true; throw new Error(r.reason); }
        publish(false);
        await new Promise(r2 => setTimeout(r2, 0));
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
    state.background = false; state.backgroundController = null; state.task = ''; state.progress = null;
    await save(); render();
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
    if (kind === 'evaluate') { const e = await engine(signal); result.analysis = await e.evaluate(fen, {...state.settings, multiPV:3}); }
    else if (state.source === 'book') { if (!state.book) throw new Error('Theory unavailable: no book loaded.'); const node = state.book.nodes[key]; result.theory = { userBook: true, total: node?.edges.reduce((s, e) => s + e.count, 0) || 0, moves: node?.edges || [] }; }
    else { if (state.source === 'none') throw new Error('No opening reference selected. Choose one in Settings.'); result.theory = await reference(fen, state.source, signal); }
    if (!signal.aborted) state.inspection = result;
  });
}
async function inspectMaia() {
  const fen = currentFen(), key = currentKey();
  await task('Maia', async signal => {
    const rating = state.settings.maiaRating || MAIA_RATING;
    const maia = await predictMaia(fen, { signal, rating });
    signal.throwIfAborted();
    const previous = state.inspection?.key === key ? state.inspection : { key };
    state.inspection = { ...previous, key, maia, maiaRating: rating };
  });
}
async function restore(file) {
  if (occupied()) return;
  try {
    if (file.size > 60 * 1024 * 1024) throw new Error('Backup limit is 60 MB.');
    const data = JSON.parse(await file.text());
    if (data.format !== 'repertoire-forge' || data.version !== 1) throw new Error('Not a supported Repertoire Forge backup.');
    validateGraph(data.graph); if (data.sourceGraph) validateGraph(data.sourceGraph); if (data.book) validateGraph(data.book);
    const cards = validateCards(data.cards);
    const settings = boundedSettings({ ...DEFAULTS, ...(data.settings || {}), cloudUrl: state.settings.cloudUrl });
    if (!confirm('Replace your games, repertoire and review progress with this backup?')) return;
    Object.assign(state, { dismissed: cleanDismissals(data.dismissed), dismissedPositions: dismissalPositions(data), archive: data.archive ? archiveOptions(data.archive) : null, graph: data.graph, sourceGraph: data.sourceGraph || data.graph, cards, book: data.book || null, settings, mistakes: cleanMistakes(data.mistakes), profile: cleanProfile(data.profile),
      analysisCache: cleanCache(data.analysisCache), theoryCache: { masters: cleanTheory(data.theoryCache?.masters), lichess: cleanTheory(data.theoryCache?.lichess) },
      reviewLog: Array.isArray(data.reviewLog) ? data.reviewLog.filter(e => Number.isFinite(e?.t)).map(e => ({ t: e.t, fresh: Boolean(e.fresh), correct: Boolean(e.correct) })) : [], path: [], inspection: null,
      grownGames: Number.isInteger(data.grownGames) ? data.grownGames : cards.length ? (data.sourceGraph || data.graph).games : 0,
      source: ['masters', 'lichess', 'book', 'none'].includes(data.source) ? data.source : 'masters' });
    contextCache.clear(); await save(); render(); notify('Backup restored.');
  } catch (e) { notify(`Restore failed: ${e.message}`, true); }
}

function bind() {
  if ($('#auto-analyse-remote')) $('#auto-analyse-remote').onchange = e => { state.autoAnalyseRemote=e.target.checked; };
  if ($('#auto-analyse-pgn')) $('#auto-analyse-pgn').onchange = e => { state.autoAnalysePgn=e.target.checked; };
  if ($('#leak-sort')) $('#leak-sort').onchange = e => { state.leakSort = e.target.value; state.leakLimit = 100; render(); };
  if ($('#leak-search')) $('#leak-search').oninput = e => { const pos=e.target.selectionStart; state.leakSearch=e.target.value; state.leakLimit=100; render(); const input=$('#leak-search'); input.focus(); input.setSelectionRange(pos,pos); };
  if ($('#show-dismissed')) $('#show-dismissed').onchange = e => { state.showDismissed = e.target.checked; render(); };
  document.querySelectorAll('[data-dismiss-mistake]').forEach(b => { b.onclick = async () => {
    const id = b.dataset.dismissMistake, m = state.mistakes.find(m => m.id === id);
    if (state.dismissed.includes(id)) { state.dismissed = state.dismissed.filter(x => x !== id); delete state.dismissedPositions[id]; }
    else { state.dismissed.push(id); state.dismissedPositions[id] = mistakePosition(m); }
    state.reviewId = null; state.answer = null; await save(); render();
  }; });
  document.querySelectorAll('[data-reinstate-dismissed]').forEach(b => { b.onclick = async () => {
    const id = b.dataset.reinstateDismissed;
    state.dismissed = state.dismissed.filter(x => x !== id); delete state.dismissedPositions[id];
    state.reviewId = null; state.answer = null; await save(); render();
  }; });
  document.querySelectorAll('button[data-view]').forEach(b => { b.onclick = () => { state.view = b.dataset.view; state.answer = null; window.scrollTo?.(0, 0); render(); }; });
  document.querySelectorAll('[data-action]').forEach(b => { b.onclick = () => runAction(b.dataset.action); });
  document.querySelectorAll('[data-to]').forEach(b => { b.onclick = () => { state.path.push(b.dataset.to); state.inspection = null; render(); }; });
  document.querySelectorAll('[data-crumb]').forEach(b => { b.onclick = () => { state.path = state.path.slice(0, Number(b.dataset.crumb)); state.inspection = null; render(); }; });
  document.querySelectorAll('[data-side]').forEach(b => { b.onclick = () => { state.side = b.dataset.side; state.path = []; state.inspection = null; render(); }; });
  document.querySelectorAll('[data-side-open]').forEach(b => { b.onclick = () => { state.side = b.dataset.sideOpen; state.path = []; state.view = 'repertoire'; render(); }; });
  document.querySelectorAll('[data-leaks-tab]').forEach(b => { b.onclick = () => { state.leaksTab = b.dataset.leaksTab; state.view = 'leaks'; render(); }; });
  document.querySelectorAll('[data-train]').forEach(b => { b.onclick = () => { state.trainMode = b.dataset.train; state.view = 'train'; state.answer = null; render(); }; });
  document.querySelectorAll('[data-drill-side]').forEach(b => { b.onclick = () => { state.drillSide = b.dataset.drillSide; state.drill = null; render(); }; });
  document.querySelectorAll('[data-grade]').forEach(b => { b.onclick = () => grade(b.dataset.grade); });
  document.querySelectorAll('[data-open-key]').forEach(b => { b.onclick = () => openKey(b.dataset.openKey); });
  document.querySelectorAll('[data-practice]').forEach(b => { b.onclick = () => { const card = activeCards().find(c => c.id === b.dataset.practice); if (!card) return notify('That position is not in your training set (the other colour may be excluded in Settings).', true); state.view = 'train'; state.trainMode = 'review'; state.reviewId = card.id; state.answer = null; render(); }; });
  const connect = $('#connect-form');
  if (connect) connect.onsubmit = e => { e.preventDefault(); const d = new FormData(connect); importRemote({ platform: d.get('platform'), username: String(d.get('username')).trim() }); };
  if ($('#pgn')) $('#pgn').oninput = e => { state.draft = e.target.value; };
  for (const [id, isBook] of [['pgn-file', false], ['book-file', true]]) if ($('#' + id)) $('#' + id).onchange = async e => {
    const files = [...e.target.files]; if (!files.length || occupied()) return;
    let added=false;
    await task(isBook ? 'Loading reference book' : 'Adding PGNs', async signal => {
      for (const f of files) { signal.throwIfAborted(); if (f.size > 10*1024*1024) { notify(`${f.name}: PGN limit is 10 MB per file. Split it first.`,true); continue; } const text=await f.text(); signal.throwIfAborted(); added=await importText(text,isBook,true) || added; }
    });
    if (added && !isBook && state.autoAnalysePgn) await grow();
  };
  if ($('#restore-file')) $('#restore-file').onchange = e => { if (e.target.files[0]) restore(e.target.files[0]); };
  const sf = $('#settings-form');
  if (sf) sf.onsubmit = async e => {
    e.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(sf));
      state.settings = boundedSettings({ ...values, theme: values.theme || state.settings.theme });
      state.source = values.source;
      $('#settings-dialog').close(); await save(); render(); notify('Settings saved.');
    } catch (error) { notify(error.message, true); }
  };
}
function openKey(key) {
  const ctx = context(key);
  if (!ctx) return;
  const c = new Chess(ctx.start === rootFen() ? rootFen() : ctx.start);
  if (positionKey(c.fen()) !== state.graph.root) return notify('That line starts from a different position.', true);
  const path = [];
  for (const u of ctx.ucis) { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); path.push(positionKey(c.fen())); }
  state.side = key.split(' ')[1]; state.path = path; state.inspection = null; state.view = 'repertoire'; render();
}
async function runAction(action) {
  const actions = {
    'more-leaks': () => { state.leakLimit += 100; render(); },
    settings: () => $('#settings-dialog').showModal(),
    'close-dialog': () => document.querySelectorAll('dialog[open]').forEach(d => d.close()),
    sample: () => importText(SAMPLE), import: async () => { if (await importText($('#pgn').value) && state.autoAnalysePgn) await grow(); }, grow, cancel: () => { state.controller?.abort(); state.backgroundController?.abort(); state.engine?.close(); state.engine = null; updateProgress('Cancelling…'); },
    sync: () => state.profile && importRemote(state.profile, true),
    'start-review': () => { state.view = 'train'; state.trainMode = 'review'; state.answer = null; state.reviewId = null; render(); },
    reveal: () => { const c = currentReview(); if (c) { state.reviewId = c.id; state.answer = { uci: null, san: '', correct: false, revealed: true }; render(); } },
    'start-drill': startDrillSession,
    flip: () => { state.side = state.side === 'w' ? 'b' : 'w'; render(); },
    first: () => { state.path = []; state.inspection = null; render(); },
    back: () => { state.path.pop(); state.inspection = null; render(); },
    next: () => { const e = continuations()[0]; if (e) { state.path.push(e.to); state.inspection = null; render(); } },
    last: () => { let e; const seen = new Set(state.path); while ((e = continuations()[0]) && !seen.has(e.to) && state.path.length < 200) { state.path.push(e.to); seen.add(e.to); } state.inspection = null; render(); },
    evaluate: () => inspect('evaluate'), theory: () => inspect('theory'),
    maia: () => state.maiaAllowed ? inspectMaia() : $('#maia-dialog').showModal(),
    'load-maia': () => { $('#maia-dialog').close(); state.maiaAllowed = true; return inspectMaia(); },
    'copy-fen': async () => { await navigator.clipboard.writeText(currentFen()); notify('FEN copied.'); },
    'resume-cloud': () => task('Cloud processing', signal => continueCloudJob(signal)),
    'delete-cloud': async () => { if (state.cloudJob) { const j = state.cloudJob; await cloudRequest(j.base, `/jobs/${j.id}`, { method: 'DELETE', token: j.token }); state.cloudJob = null; sessionStorage.removeItem('repertoire-cloud-job'); render(); } },
    'export-pgn': () => download('repertoire.pgn', exportPgn(state.graph), 'application/x-chess-pgn'),
    'export-csv': () => download('repertoire-cards.csv', exportCsv(activeCards()), 'text/csv'),
    'export-anki': async () => { download('repertoire-forge.apkg', await exportAnki(activeCards()), 'application/octet-stream'); notify('Anki deck downloaded.'); },
    backup: () => download('repertoire-forge.json', JSON.stringify({ format: 'repertoire-forge', version: 1, createdAt: new Date().toISOString(), ...snapshot() }), 'application/json'),
    reset: async () => {
      if (occupied() || !confirm('Reset local workspace? This deletes games, repertoire, username, profile, PGN draft, archive filters, dismissals and review progress. Engine settings, theme and reference book are kept. Download a backup first. Any cloud job stays on the server; delete it through Games → Filters and large archives → Delete cloud job.')) return;
      Object.assign(state, { graph: blankGraph(), sourceGraph: null, cards: [], mistakes: [], path: [], inspection: null, profile: null, draft: '', archive: null, dismissed: [], dismissedPositions: {}, showDismissed: false, leakSearch: '', leakSort: 'cost', leakLimit: 100, analysisCache: {}, theoryCache: {}, reviewLog: [], reviewId: null, answer: null, session: {done:0,right:0}, drill: null, view: 'home', grownGames: 0, grownAt: 0, settings: {...state.settings,username:''} });
      contextCache.clear(); $('#settings-dialog')?.close(); await save(); render(); notify('Local workspace cleared. Engine settings, theme and book kept. Cloud jobs are unchanged; delete through Games.');
    },
  };
  try { await actions[action]?.(); } catch (e) { notify(e.message, true); }
}
document.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || document.querySelector('dialog[open]') || e.target.closest?.('[data-square]') && e.key.startsWith('Arrow')) return;
  if (state.view === 'repertoire' && e.key === 'ArrowLeft') { e.preventDefault(); runAction('back'); }
  if (state.view === 'repertoire' && e.key === 'ArrowRight') { e.preventDefault(); runAction('next'); }
  if (state.view === 'train' && state.trainMode === 'review' && state.answer && /^[1-4]$/.test(e.key)) grade(['again', 'hard', 'good', 'easy'][Number(e.key) - 1]);
});

async function init() {
  try { const j = JSON.parse(sessionStorage.getItem('repertoire-cloud-job')); if (j && typeof j.id === 'string' && typeof j.token === 'string') state.cloudJob = j; } catch { /* none */ }
  try {
    db = await openStore();
    const data = await new Promise((resolve, reject) => { const req = db.transaction('state').objectStore('state').get('workspace'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    if (data) {
      validateGraph(data.graph); if (data.sourceGraph) validateGraph(data.sourceGraph); if (data.book) validateGraph(data.book);
      Object.assign(state, { draft: data.draft || '', dismissed: cleanDismissals(data.dismissed), dismissedPositions: dismissalPositions(data), archive: data.archive ? archiveOptions(data.archive) : null, graph: data.graph, sourceGraph: data.sourceGraph || data.graph, cards: validateCards(data.cards || []), book: data.book || null,
        settings: boundedSettings({ ...DEFAULTS, ...data.settings }), source: ['masters', 'lichess', 'book', 'none'].includes(data.source) ? data.source : 'masters',
        mistakes: cleanMistakes(data.mistakes), profile: cleanProfile(data.profile), analysisCache: cleanCache(data.analysisCache),
        theoryCache: { masters: cleanTheory(data.theoryCache?.masters), lichess: cleanTheory(data.theoryCache?.lichess) },
        reviewLog: Array.isArray(data.reviewLog) ? data.reviewLog.filter(e => Number.isFinite(e?.t)) : [], grownAt: Number(data.grownAt) || 0, grownGames: Number.isInteger(data.grownGames) ? data.grownGames : (data.cards?.length ? (data.sourceGraph || data.graph).games : 0) });
      if (state.profile && !state.settings.username) state.settings.username = state.profile.username;
    }
  } catch (e) { state.storageError = `Local storage unavailable: ${e.message}. Download backups before closing.`; }
  render();
  window.__forgeReady = true;
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js'); await navigator.serviceWorker.ready;
      const offline = ['engine/stockfish-17.1-lite-single-03e3232.js', 'engine/stockfish-17.1-lite-single-03e3232.wasm', 'vendor/sql-wasm.wasm', ...['w', 'b'].flatMap(c => [...'kqrbnp'].map(t => `pieces/${c}${t}.svg`))].map(p => new URL(p, location.href).href);
      const assets = [...offline, ...[...document.querySelectorAll('script[src],link[rel="stylesheet"],link[rel="modulepreload"]')].map(el => el.src || el.href)];
      (registration.active || registration.waiting || registration.installing)?.postMessage({ type: 'CACHE_ASSETS', urls: assets });
    } catch (e) { notify(`Offline cache unavailable: ${e.message}. The app still works online.`, true); }
  }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => { if (event.data?.type === 'CACHE_STATUS' && event.data.failed?.length) notify('Offline cache incomplete. Stay online and reload to finish caching.', true); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === 'auto') render(); });
init();
