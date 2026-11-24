import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { importPgn, DEFAULT_SETTINGS } from '../src/core.js';

const SETTINGS = { ...DEFAULT_SETTINGS, depth: 6, newPerDay: 20, theme: 'auto' };
const payload = '<img src=x onerror="window.__xss=1">';

async function open(page) {
  await page.route('https://explorer.lichess.ovh/**', route => route.abort());
  await page.goto('/');
  await page.waitForFunction(() => window.__forgeReady);
}
async function engineOnly(page, depth = 6) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#theory-source').selectOption('none');
  await page.locator('[name="depth"]').fill(String(depth));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}
async function analyse(page) {
  await page.locator('[data-action="grow"]').first().click();
  await expect(page.locator('.taskbar')).toBeVisible();
  await expect(page.locator('.taskbar')).toBeHidden({ timeout: 180000 });
}
async function restore(page, backup) {
  page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#restore-file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
}

test('sample games grow a repertoire: identity, leaks, training and persistence', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'try sample games' }).click();
  await expect(page.getByRole('status')).toContainText('Playing as You');
  await engineOnly(page);
  await analyse(page);
  await expect(page.getByRole('status')).toContainText('Repertoire ready');
  await expect(page.locator('.train-cta h2')).toContainText('to train');
  // Leaks: your mistakes, most costly first, with a thumbnail.
  await page.locator('.nav [data-view="leaks"]').click();
  await expect(page.locator('.leak').first()).toBeVisible();
  await expect(page.locator('.leak .mini-board').first()).toBeVisible();
  // Train: play an answer, see feedback, grade.
  await page.locator('.nav [data-view="train"]').click();
  const before = await page.locator('.progress-line span').textContent();
  await page.getByRole('button', { name: 'Show answer' }).click();
  await expect(page.locator('.answer-line')).toContainText('The move is');
  await page.locator('[data-grade="good"]').click();
  await expect(page.locator('.progress-line span')).not.toHaveText(before);
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await page.locator('.nav [data-view="train"]').click();
  await expect(page.locator('.progress-line span')).toContainText('left');
  const left = Number((await page.locator('.progress-line span').textContent()).match(/(\d+) left/)[1]);
  expect(left).toBeLessThan(Number(before.match(/(\d+) left/)[1]));
});

test('review accepts a played answer and reports a wrong one', async ({ page }) => {
  const graph = importPgn('[White "Me"]\n[Black "X"]\n\n1. e4 e5 *');
  const card = { id: graph.root, fen: graph.nodes[graph.root].fen, uci: 'e2e4', san: 'e4', source: 'your games', kind: 'move', seen: 3, due: 0, interval: 0, repetitions: 0, ease: 2.5, lapses: 0 };
  await open(page);
  await restore(page, { format: 'repertoire-forge', version: 1, graph, sourceGraph: graph, cards: [card], settings: { ...SETTINGS, username: 'Me' } });
  await expect(page.getByRole('status')).toContainText('Backup restored');
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-view="train"]').click();
  await page.getByRole('button', { name: 'd2 white pawn' }).click();
  await page.getByRole('button', { name: 'd4 empty' }).click();
  await expect(page.locator('.prompt h2')).toHaveText('Not quite');
  await expect(page.locator('.answer-line')).toContainText('You played d4');
  await page.keyboard.press('1');
  await expect(page.locator('.empty h2')).toHaveText('All caught up');
});

test('repertoire explorer follows lines, adds own moves and keeps colours apart', async ({ page }) => {
  await open(page);
  await page.locator('.alt [data-view="games"]').click();
  await page.locator('#pgn').fill('[White "Me"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 *\n\n[White "B"]\n[Black "Me"]\n\n1. d4 d5 *');
  await page.getByRole('button', { name: 'Add games' }).click();
  await expect(page.getByRole('status')).toContainText('Playing as Me');
  await page.locator('.nav [data-view="repertoire"]').click();
  await expect(page.locator('.replies b')).toHaveText(['e4']);
  await page.locator('.replies button').first().click();
  await expect(page.getByTestId('position-label')).toHaveText('Black to move');
  await page.getByRole('radio', { name: 'Black' }).click();
  await expect(page.locator('.replies b')).toHaveText(['d4']);
  await page.getByRole('radio', { name: 'White' }).click();
  await page.locator('.replies button').first().click();
  // Black to move after 1.e4: add a reply of our own by tapping it on the board.
  await page.getByRole('button', { name: 'c7 black pawn' }).click();
  await page.getByRole('button', { name: 'c5 empty' }).click();
  await expect(page.getByRole('status')).toContainText('Added c5');
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.locator('.replies button').first().click();
  await expect(page.locator('.replies b')).toContainText(['c5']);
});

test('promotion offers four pieces on the board', async ({ page }) => {
  await open(page);
  await page.locator('.alt [data-view="games"]').click();
  await page.locator('#pgn').fill('[FEN "7k/1P6/8/8/8/8/6PP/6K1 w - - 0 1"]\n[SetUp "1"]\n\n1. h3 Kg8 *');
  await page.getByRole('button', { name: 'Add games' }).click();
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.getByRole('button', { name: 'b7 white pawn' }).click();
  await page.getByRole('button', { name: 'b8 empty' }).click();
  await expect(page.locator('dialog.promotion button')).toHaveCount(4);
  await page.getByRole('button', { name: 'knight' }).click();
  await expect(page.getByRole('status')).toContainText('Added b8=N');
});

test('line drill replies from your games and ends honestly', async ({ page }) => {
  await open(page);
  await page.locator('.alt [data-view="games"]').click();
  await page.locator('#pgn').fill('[White "Me"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 *');
  await page.getByRole('button', { name: 'Add games' }).click();
  await page.locator('.nav [data-view="train"]').click();
  await page.getByRole('radio', { name: 'Play lines' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'e2 white pawn' }).click(); await page.getByRole('button', { name: 'e4 empty' }).click();
  await expect(page.getByRole('button', { name: 'e5 black pawn' })).toBeVisible();
  await page.getByRole('button', { name: 'g1 white knight' }).click(); await page.getByRole('button', { name: 'f3 empty' }).click();
  await expect(page.locator('#drill-status h2')).toHaveText('End of your line');
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.getByRole('button', { name: 'd2 white pawn' }).click(); await page.getByRole('button', { name: 'd4 empty' }).click();
  await expect(page.locator('#drill-status h2')).toHaveText('Out of your repertoire');
  await expect(page.locator('#drill-status')).toContainText('Expected: e4');
});

test('username import stores the profile, deduplicates on sync and analyses automatically', async ({ page }) => {
  const row = (id, moves) => ({ id, speed: 'blitz', moves, variant: 'standard', status: 'resign', createdAt: Date.now(), players: { white: { user: { name: 'tester' } }, black: { user: { name: 'rival' } } },
    pgn: `[Event "Rated"]\n[Site "https://lichess.org/${id}"]\n[White "tester"]\n[Black "rival"]\n[Result "1-0"]\n\n${moves} 1-0` });
  let calls = 0;
  await page.route('https://lichess.org/api/games/user/tester?*', route => { calls++; return route.fulfill({ contentType: 'application/x-ndjson', body: [row('abcdefgh', '1. e4 e5 2. Nf3 Nc6'), row('abcdefgi', '1. e4 c5 2. Nf3')].map(r => JSON.stringify(r)).join('\n') + '\n' }); });
  await open(page);
  await engineOnly(page, 4);
  await page.locator('#connect-user').fill('tester');
  await page.getByRole('button', { name: 'Import games' }).click();
  await expect(page.locator('.taskbar')).toBeHidden({ timeout: 180000 });
  await expect(page.locator('.page-head h1')).toHaveText('tester’s repertoire');
  await expect(page.locator('.page-head .sub')).toContainText('2 games');
  await expect(page.locator('.train-cta h2')).toContainText('to train');
  await page.getByRole('button', { name: 'Sync new games' }).click();
  await expect(page.locator('.taskbar')).toBeHidden({ timeout: 60000 });
  await expect(page.getByRole('status')).toContainText('No new matching games');
  await expect(page.locator('.page-head .sub')).toContainText('2 games');
  expect(calls).toBe(2);
  const sync = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => { const g = q.result.transaction('state').objectStore('state').get('workspace'); g.onsuccess = () => r(g.result.profile); }; }));
  expect(sync.username).toBe('tester');
});

test('restored backups cannot inject markup and bad settings are rejected', async ({ page }) => {
  const graph = importPgn('[White "Me"]\n\n1. e4 e5 *');
  graph.nodes[graph.root].theory = { userBook: true, total: payload, moves: [{ san: payload, uci: 'e2e4', count: payload }] };
  graph.lines[0].white = payload;
  const fen = graph.nodes[graph.root].fen;
  await open(page);
  await restore(page, { format: 'repertoire-forge', version: 1, graph, sourceGraph: graph, cards: [{ id: graph.root, fen, uci: 'e2e4', san: payload, source: payload, kind: payload, due: 0, interval: 0, repetitions: 0, ease: 2.5, lapses: 0, playedSan: payload }],
    mistakes: [{ fen, uci: 'e2e4', best: 'd2d4', san: payload, bestSan: payload, by: 'you', loss: 50, count: 1, games: ['javascript:alert(1)'] }], profile: { platform: 'lichess', username: payload }, settings: SETTINGS, source: payload });
  await expect(page.getByRole('status')).toContainText('Backup restored');
  await page.keyboard.press('Escape');
  for (const view of ['home', 'repertoire', 'leaks', 'train', 'games']) await page.locator(`.nav [data-view="${view}"]`).click();
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  for (const view of ['leaks', 'train', 'games']) await page.locator(`.nav [data-view="${view}"]`).click();
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  expect(await page.locator('a[href^="javascript"]').count()).toBe(0);
  await restore(page, { format: 'repertoire-forge', version: 1, graph, cards: [], settings: { ...SETTINGS, mistakeCp: payload } });
  await expect(page.getByRole('alert')).toContainText('Restore failed');
});

test('theory outages are errors, not "out of theory"; cancelling keeps games', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'try sample games' }).click();
  await analyse(page).catch(() => {});
  await expect(page.getByRole('alert')).toContainText('Theory unavailable');
  await expect(page.locator('.page-head .sub')).toContainText('5 games');
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.locator('.deeper summary').click();
  await page.getByRole('button', { name: 'Opening database' }).click();
  await expect(page.getByRole('alert')).toContainText('Theory unavailable');
  await expect(page.locator('#insight')).not.toContainText('out of theory');
  await engineOnly(page, 18);
  await page.locator('.nav [data-view="home"]').click();
  await page.locator('[data-action="grow"]').click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('Cancelled');
  await expect(page.locator('.page-head .sub')).toContainText('5 games');
});

test('backup download carries cards, settings and the analysis cache', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'try sample games' }).click();
  await engineOnly(page, 4);
  await analyse(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Backup (JSON)' }).click();
  const data = JSON.parse(await fs.readFile(await (await event).path(), 'utf8'));
  expect(data.format).toBe('repertoire-forge');
  expect(data.cards.length).toBeGreaterThan(0);
  expect(Object.keys(data.analysisCache).length).toBeGreaterThan(0);
  expect(data.settings.username).toBe('You');
});

test('mobile: bottom navigation, no horizontal overflow, Maia stays opt-in', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await open(page);
  await page.getByRole('button', { name: 'try sample games' }).click();
  for (const view of ['home', 'repertoire', 'leaks', 'train', 'games']) {
    await page.locator(`.nav [data-view="${view}"]`).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await expect(page.locator('.nav')).toBeInViewport();
  }
  await page.locator('.nav [data-view="repertoire"]').click();
  const box = await page.locator('#board').boundingBox();
  expect(box.width).toBeLessThanOrEqual(320);
  await page.locator('.deeper summary').click();
  await page.getByRole('button', { name: 'Maia (human moves)' }).click();
  await expect(page.locator('#maia-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#maia-dialog')).toBeHidden();
});
