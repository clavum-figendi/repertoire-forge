import { test, expect } from '@playwright/test';
import { Chess } from 'chess.js';
import { importPgn, positionKey, DEFAULT_SETTINGS } from '../src/core.js';

const at = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return c.fen(); };
const card = (moves, uci, extra = {}) => ({ id: positionKey(at(...moves)), fen: at(...moves), uci, san: '', source: 'your games', kind: 'move', seen: 1, due: 0, interval: 0, repetitions: 0, lapses: 0, ease: 2.5, ...extra });
const game = (white, black, moves, result = '1-0', opening = 'Open Game: Test') => `[White "${white}"]\n[Black "${black}"]\n[Opening "${opening}"]\n[Result "${result}"]\n\n${moves} ${result}`;
function workspace(opening) {
  const graph = importPgn([game('Me', 'A', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6'), game('Me', 'B', '1. e4 e5 2. Nf3 Nf6 3. Nc3 Nc6', '0-1'), game('D', 'Me', '1. e4 c5 2. Nf3 d6', '1/2-1/2', opening)].join('\n\n'));
  Object.assign(graph.lines[0], { mistakePly: 5, mistakeBy: 'opponent' });
  Object.assign(graph.lines[1], { mistakePly: 4, mistakeBy: 'you' });
  const cards = [card([], 'e2e4'), card(['e4', 'e5'], 'g1f3'), card(['e4', 'e5', 'Nf3', 'Nc6'], 'f1b5'),
    card(['e4', 'e5', 'Nf3', 'Nf6'], 'f3e5', { kind: 'fix', source: 'stockfish', played: 'b1c3', playedSan: 'Nc3', loss: 60, lapses: 3, repetitions: 1, reviewed: true, interval: 1, due: Date.now() + 86400000 }), card(['e4'], 'c7c5'), card(['e4', 'c5', 'Nf3'], 'd7d6')];
  const slip = (moves, uci, san, by) => ({ id: positionKey(at(...moves)) + ':' + uci, key: positionKey(at(...moves)), fen: at(...moves), uci, san, best: by === 'you' ? 'f3e5' : 'g8f6', by, count: 1, loss: 60, games: [], punished: 0, missed: 0 });
  return { graph, sourceGraph: graph, cards, mistakes: [slip(['e4', 'e5', 'Nf3', 'Nf6'], 'b1c3', 'Nc3', 'you'), slip(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], 'a7a6', 'a6', 'opponent')], settings: { ...DEFAULT_SETTINGS, username: 'Me', theme: 'light', newPerDay: 100 }, grownAt: Date.now(), grownGames: 3, dismissed: [], reviewLog: [{ t: Date.now() - 86400000, id: 'x', grade: 'good', correct: true, fresh: false }] };
}
async function seeded(page, opening) {
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  await page.evaluate(async data => { const db = await new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('state', 'readwrite'); t.objectStore('state').put(data, 'workspace'); t.oncomplete = r; }); }, workspace(opening));
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
}
const stored = page => page.evaluate(() => new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => { const g = q.result.transaction('state').objectStore('state').get('workspace'); g.onsuccess = () => r(g.result); }; }));

test('insights: activity, forecast, turning points, hardest positions and openings', async ({ page }) => {
  await seeded(page);
  await page.getByRole('button', { name: 'All insights' }).click();
  await expect(page).toHaveURL(/#\/insights$/); await expect(page).toHaveTitle('Insights · Repertoire Forge');
  await expect(page.locator('.nav [data-view="home"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('img', { name: '1 reviews in the last 12 weeks' })).toBeVisible();
  await expect(page.locator('.heat i:not(.pad)')).toHaveCount(84);
  await expect(page.getByRole('img', { name: /^Today: 0 due; .*: 1 due/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /Move 3: 1 yours, 1 opponents’/ })).toBeVisible();
  await expect(page.locator('.hard-list li')).toHaveCount(1);
  await expect(page.locator('.hard-list')).toContainText('forgotten 3×');
  await expect(page.locator('table.openings tbody tr')).toHaveText([/Open Game\s*2\s*50%\s*1 \(50%\)/, /Open Game\s*1\s*50%\s*–/]);
  await page.locator('.hard-list').getByRole('button', { name: 'Practise' }).click();
  await expect(page.locator('.prompt .label')).toHaveText('Fix a leak');
  await page.goBack(); await expect(page.locator('.page-head h1')).toHaveText('Insights');
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await expect(page.locator('.page-head h1')).toHaveText('Insights');
  await page.keyboard.press('?');
  await expect(page.locator('#settings-dialog .help')).toHaveAttribute('open', '');
  await expect(page.locator('#settings-dialog')).toContainText('Consolidated tree');
});

test('consolidated outline jumps around the tree and a branch can be exported alone', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.getByRole('radio', { name: 'Consolidated' }).click();
  await expect(page.locator('.outline-body button')).toHaveText(['1.e4', 'e5', '2.Nf3', 'Nc6', '2…Nf6', '3.Nxe5', '3.Bb5']);
  await page.locator('.outline-body').getByRole('button', { name: '2…Nf6' }).click();
  await expect(page.locator('.outline-body .current')).toHaveText('2…Nf6');
  await expect(page.locator('.replies b')).toHaveText(['Nxe5']);
  await expect(page.locator('.crumb.current')).toHaveText('2…Nf6');
  await page.getByRole('button', { name: 'Export', exact: true }).last().click();
  await expect(page.locator('#export-branch')).toContainText('Only lines through 1.e4 e5 2.Nf3 Nf6');
  await expect(page.locator('#export-preview')).toContainText('Bb5');
  await page.locator('#export-branch input').check();
  await expect(page.locator('#export-preview')).toContainText('1. e4 e5 2. Nf3 Nf6 3. Nxe5 *');
  await expect(page.locator('#export-preview')).not.toContainText('Bb5');
  await expect(page.locator('#export-stats')).toContainText('1 line in this branch');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PGN' }).click();
  expect((await pending).suggestedFilename()).toBe('repertoire-white-consolidated-branch.pgn');
  await page.keyboard.press('Escape');
  // Opened from the rail there is no position to narrow to.
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  await expect(page.locator('#export-branch')).toBeHidden();
});

test('a practice round goes over positions that are not due without touching their schedule', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="train"]').click();
  for (let i = 0; i < 5; i++) { await expect(page.locator('.progress-line')).toContainText(`${i} done`); await page.locator('.prompt h2').click(); await page.keyboard.press('Space'); await page.keyboard.press('3'); }
  await expect(page.locator('.empty h2')).toHaveText('All caught up');
  const before = await stored(page);
  await page.getByRole('button', { name: 'Practise ahead' }).click();
  await expect(page.locator('.prompt .label')).toContainText('Practice');
  await expect(page.locator('.progress-line')).toContainText('0 done · 6 left');
  await page.locator('.prompt h2').click(); await page.keyboard.press('Space');
  await expect(page.locator('.grades.two button')).toHaveText([/Repeat/, /Next/]);
  await page.keyboard.press('1');
  await expect(page.locator('.progress-line')).toContainText('1 done · 6 left');
  for (let i = 0; i < 6; i++) { await page.locator('.prompt h2').click(); await page.keyboard.press('Space'); await page.keyboard.press('2'); }
  await expect(page.getByRole('status')).toContainText('Practice round done: 0 of 7 right. Your schedule is unchanged.');
  await expect(page.locator('.empty h2')).toHaveText('All caught up');
  const after = await stored(page);
  expect(after.cards).toEqual(before.cards); expect(after.reviewLog.length).toBe(before.reviewLog.length);
});

test('line drills can use the consolidated tree, and dropped PGN files are imported', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="train"]').click();
  await page.getByRole('radio', { name: 'Play lines' }).click();
  await page.getByRole('radio', { name: 'Correct lines only' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'e2 white pawn' }).click(); await page.getByRole('button', { name: 'e4 empty' }).click();
  await expect(page.locator('#drill-status .line')).toHaveText('1.e4 e5');
  await page.getByRole('button', { name: 'b1 white knight' }).click(); await page.getByRole('button', { name: 'c3 empty' }).click();
  await expect(page.locator('#drill-status')).toContainText('That is not your repertoire move here. Expected: Nf3.');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['[White "Me"]\n[Black "Z"]\n[Result "1-0"]\n\n1. c4 e5 1-0'], 'dropped.pgn', { type: 'application/x-chess-pgn' }));
    for (const type of ['dragenter', 'drop']) window.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.toast')).toContainText('1 game');
  await page.locator('.nav [data-view="games"]').click();
  await expect(page.locator('.page-head .sub')).toContainText('4 imported');
  await expect(page.locator('.drop-veil')).toBeHidden();
});

test('no page scrolls sideways on a phone, however long the name of an opening', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await seeded(page, "Queen's Gambit Declined, Semi-Slav with the Botvinnik System: Main Line");
  for (const view of ['home', 'repertoire', 'leaks', 'train', 'games', 'insights']) {
    await page.goto(`/#/${view}`); await expect(page.locator('#main')).toHaveAttribute('data-page', view);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBeLessThanOrEqual(360);
  }
});
