import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { Chess } from 'chess.js';
import { importPgn, positionKey, DEFAULT_SETTINGS } from '../src/core.js';
import { packMoves } from '../src/position.js';
import { Archive } from '../src/archive-workspace.js';

const at = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return c.fen(); };
const card = (moves, uci) => ({ id: positionKey(at(...moves)), fen: at(...moves), uci, san: '', source: 'your games', kind: 'move', seen: 1, due: 0, interval: 0, repetitions: 0, lapses: 0, ease: 2.5 });
function workspace(extra = {}) {
  const graph = importPgn('[White "Me"]\n[Black "A"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0');
  return { graph, sourceGraph: graph, cards: [card([], 'e2e4'), card(['e4', 'e5'], 'g1f3')], mistakes: [], analysisCache: { [positionKey(at())]: { bestMove: 'e2e4', scoreCp: 20, depth: 12, source: 'stockfish' } }, settings: { ...DEFAULT_SETTINGS, username: 'Me', theme: 'light' }, grownAt: Date.now(), grownGames: 1, dismissed: [], ...extra };
}
const put = (page, data) => page.evaluate(async data => { const db = await new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onupgradeneeded = () => q.result.createObjectStore('state'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('state', 'readwrite'); t.objectStore('state').put(data, 'workspace'); t.oncomplete = r; }); }, data);
const records = page => page.evaluate(() => new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => { const store = q.result.transaction('state').objectStore('state'), out = {}; store.openCursor().onsuccess = e => { const c = e.target.result; if (c) { out[c.key] = c.value; c.continue(); } else r(out); }; }; }));
async function open(page, data) {
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  await put(page, data);
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
}

test('the page shows a loading state at once, and an older single-record workspace moves to split storage', async ({ page, request }) => {
  expect(await (await request.get('/')).text()).toContain('Opening your workspace…');
  await open(page, workspace());
  await expect(page.locator('.train-cta h2')).toHaveText('2 positions to train');
  await page.locator('.nav [data-view="train"]').click();
  await page.locator('.prompt h2').click(); await page.keyboard.press('Space'); await page.keyboard.press('3');
  await expect(page.locator('.progress-line')).toContainText('1 done');
  await expect.poll(async () => Object.keys(await records(page)).sort()).toEqual(['caches', 'graphs', 'workspace']);
  const stored = await records(page);
  expect(stored.workspace.split).toBe(true); expect(stored.workspace.graph).toBeUndefined(); expect(stored.workspace.cards.length).toBe(2);
  expect(stored.graphs.graph.games).toBe(1); expect(Object.keys(stored.caches.analysisCache).length).toBe(1);
  expect(stored.graphs.sourceGraph.lines[0].moves).toBe(packMoves(['e2e4', 'e7e5', 'g1f3', 'b8c6'])); expect(stored.graphs.sourceGraph.nodes, 'positions follow from the moves').toBeUndefined();
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await page.locator('.nav [data-view="games"]').click();
  await expect(page.locator('.page-head .sub')).toContainText('1 imported');
  await expect(page.locator('.game-list li')).toHaveCount(1);
  await page.locator('.nav [data-view="repertoire"]').click();
  await expect(page.locator('.replies b')).toHaveText(['e4']);
});

test('positions are rewritten out of storage after the first start, and still there for own moves, reloads and backups', async ({ page }) => {
  const data = workspace(), sourceGraph = importPgn('[White "Me"]\n[Black "A"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 1-0');
  await open(page, { ...data, sourceGraph });
  await expect.poll(async () => { const { graphs } = await records(page); return graphs && [graphs.graph.nodes !== undefined, graphs.sourceGraph.nodes === undefined]; }).toEqual([true, true]);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.getByRole('button', { name: 'd2 white pawn' }).click(); await page.getByRole('button', { name: 'd4 empty' }).click();
  await expect(page.getByRole('status')).toContainText('Added d4');
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await expect(page.locator('.replies b')).toHaveText(['e4', 'd4']);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Backup (JSON)' }).click();
  const backup = JSON.parse(await fs.readFile(await (await pending).path(), 'utf8')), d4 = positionKey(at('d4')), { nodes } = new Archive({ ...backup.sourceGraph, nodes: undefined });
  expect(Object.keys(backup.sourceGraph.nodes)).toEqual([positionKey(at())]);
  expect(Object.keys(nodes).sort()).toEqual([...Object.keys(sourceGraph.nodes), d4].sort());
  expect(nodes[positionKey(at())].edges.map(e => [e.san, e.count, e.manual])).toEqual([['e4', 1, undefined], ['d4', 0, true]]);
  expect(backup.sourceGraph.lines.at(-1)).toMatchObject({ moves: ['d2d4'], manual: true });
});

test('a workspace that cannot be read is never overwritten: the app offers a copy, a retry or a fresh start', async ({ page }) => {
  const broken = workspace(); broken.graph.nodes[broken.graph.root].edges[0].to = 'nowhere';
  await open(page, broken);
  await expect(page.getByRole('heading', { name: 'Your saved workspace could not be opened' })).toBeVisible();
  await expect(page.locator('.recovery')).toContainText('Broken graph link');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download my data' }).click();
  const copy = JSON.parse(await fs.readFile(await (await pending).path(), 'utf8'));
  expect(copy.format).toBe('repertoire-forge'); expect(copy.cards.length).toBe(2);
  expect((await records(page)).workspace.cards.length, 'stored data is untouched').toBe(2);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Start with an empty workspace' }).click();
  await expect(page.getByRole('heading', { name: /forged/ })).toBeVisible();
  expect(Object.keys(await records(page))).toEqual([]);
});

test('skipping the first moves is a visible setting, and a paused analysis can be continued', async ({ page }) => {
  await open(page, workspace({ unfinished: 3 }));
  await expect(page.locator('.grow h2')).toHaveText('Analysis paused');
  await expect(page.locator('.grow')).toContainText('3 games still to finish');
  await expect(page.locator('.grow').getByRole('button', { name: 'Continue' })).toBeEnabled();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const skip = page.getByLabel('Skip the first moves');
  await expect(skip).toBeVisible(); await expect(skip).toHaveValue('0');
  await skip.fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Analyse again on Home');
  await expect.poll(async () => (await records(page)).workspace.settings.skipPlies).toBe(10);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Skip the first moves')).toHaveValue('5');
});

test('game filters combine across fields and load more preserves visible rows on mobile', async ({ page }) => {
  const graph = importPgn(Array.from({ length: 65 }, (_, i) =>
    `[White "Guest ${i}"]\n[Black "Me"]\n[ECO "B20"]\n[Variation "Wing Gambit"]\n\n1. e4 c5 0-1`
  ).join('\n\n'));
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page, workspace({ graph, sourceGraph: graph, cards: [] }));
  await page.locator('.nav [data-view="games"]').click();
  const rows = page.locator('.game-list li');
  await expect(rows).toHaveCount(60);
  const first = await rows.first().elementHandle();
  await page.locator('[data-action="more-games"]').click();
  await expect(rows).toHaveCount(65);
  expect(await first.evaluate(el => el.isConnected)).toBe(true);
  await page.keyboard.press('/');
  await expect(page.locator('#game-search')).toBeFocused();
  await page.keyboard.type('wing B20 guest 64');
  await page.selectOption('#gameSide', 'b');
  await page.selectOption('#gameResult', 'win');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Guest 64');
  await page.selectOption('#gameSlip', 'you');
  await expect(page.locator('#game-count')).toContainText('No matches');
  await page.click('#clear-games');
  await expect(rows).toHaveCount(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('a deeper Stockfish pass updates stored evaluations without adding positions', async ({ page }) => {
  const graph = importPgn('[White "Me"]\n[Black "A"]\n\n1. e4 *');
  await open(page, workspace({ graph, sourceGraph: graph, analysisCache: {}, cards: [], source: 'none' }));
  await page.locator('.nav [data-view="games"]').click();
  for (const depth of [6, 8]) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.locator('[name="depth"]').fill(String(depth));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('[data-action="grow"]').click();
    await expect.poll(async () => {
      const cache = (await records(page)).caches?.analysisCache || {};
      return [Object.keys(cache).length, cache[graph.root]?.depth];
    }, { timeout: 20000 }).toEqual([2, depth]);
    await expect(page.locator('.taskbar')).toBeHidden();
  }
});
