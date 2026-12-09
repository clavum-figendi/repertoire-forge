import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { Chess } from 'chess.js';
import { importPgn, positionKey, DEFAULT_SETTINGS } from '../src/core.js';

const at = (...moves) => { const c = new Chess(); for (const m of moves) c.move(m); return c.fen(); };
const card = (moves, uci, extra = {}) => ({ id: positionKey(at(...moves)), fen: at(...moves), uci, san: '', source: 'your games', kind: 'move', seen: 1, due: 0, interval: 0, repetitions: 0, lapses: 0, ease: 2.5, ...extra });
const game = (white, black, moves) => `[White "${white}"]\n[Black "${black}"]\n[Result "1-0"]\n\n${moves} 1-0`;
/** An analysed workspace: A erred with 3...a6 (4.Bxc6 punishes), I erred with 3.Nc3 (3...Nc6 punishes). */
function workspace() {
  const graph = importPgn([game('Me', 'A', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6'), game('Me', 'B', '1. e4 e5 2. Nf3 Nf6 3. Nc3 Nc6'), game('D', 'Me', '1. e4 c5 2. Nf3 d6')].join('\n\n'));
  Object.assign(graph.lines[0], { mistakePly: 5, mistakeBy: 'opponent' });
  Object.assign(graph.lines[1], { mistakePly: 4, mistakeBy: 'you' });
  const cards = [card([], 'e2e4'), card(['e4', 'e5'], 'g1f3'), card(['e4', 'e5', 'Nf3', 'Nc6'], 'f1b5'), card(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 'b5c6', { kind: 'punish', source: 'stockfish' }),
    card(['e4', 'e5', 'Nf3', 'Nf6'], 'f3e5', { kind: 'fix', source: 'stockfish', played: 'b1c3', playedSan: 'Nc3', loss: 60 }), card(['e4'], 'c7c5'), card(['e4', 'c5', 'Nf3'], 'd7d6')];
  return { graph, sourceGraph: graph, cards, mistakes: [], settings: { ...DEFAULT_SETTINGS, username: 'Me', theme: 'light', newPerDay: 100 }, grownAt: Date.now(), grownGames: 3, dismissed: [] };
}
async function seeded(page) {
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  await page.evaluate(async data => { const db = await new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('state', 'readwrite'); t.objectStore('state').put(data, 'workspace'); t.oncomplete = r; }); }, workspace());
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
}

test('consolidated tree shows correct moves only and exports them as PGN', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.getByRole('radio', { name: 'Consolidated' }).click();
  await expect(page.locator('.tree-switch')).toContainText('2 lines · 7 moves · 1 fix swapped in');
  for (const san of ['e4', 'e5', 'Nf3']) { await expect(page.locator('.replies b')).toHaveText([san]); await page.locator('.replies button[data-to]').click(); }
  await expect(page.locator('.replies b')).toHaveText(['Nc6', 'Nf6']);
  await page.locator('.replies button[data-to]').nth(1).click();
  // The fix replaces the move that was played; the mistake and its refutation are gone.
  await expect(page.locator('.replies b')).toHaveText(['Nxe5']);
  await expect(page.locator('.your-move')).toContainText('You played Nc3');
  await page.getByRole('radio', { name: 'All lines' }).click();
  await expect(page.locator('.replies b')).toHaveText(['Nc3']);

  await page.getByRole('button', { name: 'Export', exact: true }).last().click();
  const preview = page.locator('#export-preview');
  await expect(page.locator('#export-form [name="side"]')).toHaveValue('w');
  await expect(preview).toContainText('1. e4 e5 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5 *');
  await expect(page.locator('#export-stats')).toContainText('1 game stopped before an opponent’s mistake');
  await page.getByLabel('Comment each fix').check();
  await expect(preview).toContainText('3. Nxe5 {Fix: replaces Nc3}');
  await page.locator('#export-form [name="layout"]').selectOption('lines');
  await expect(preview).toContainText('[Round "2"]');
  await page.locator('#export-form [name="minReplies"]').fill('2'); await page.locator('#export-form [name="minReplies"]').blur();
  await expect(preview).toContainText('1. e4 e5 2. Nf3 *');
  await expect(page.locator('#export-stats')).toContainText('2 rare replies left out');
  await page.locator('#export-form [name="minReplies"]').fill('1'); await page.locator('#export-form [name="layout"]').selectOption('tree');
  await page.locator('#export-form [name="side"]').selectOption('both');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PGN' }).click();
  const file = await pending, pgn = await fs.readFile(await file.path(), 'utf8');
  expect(file.suggestedFilename()).toBe('repertoire-both-consolidated.pgn');
  expect(pgn).toContain('[White "Me"]\n[Black "Opponents"]'); expect(pgn).toContain('1. e4 c5 2. Nf3 d6 *');
  expect(pgn.replace(/\{[^}]*\}/g, '')).not.toMatch(/a6|Bxc6|Nc3/);
  const back = importPgn(pgn); expect(back.warnings).toEqual([]); expect(back.games).toBe(2);
  // The other content is still there for whoever wants the mistakes too.
  await page.getByText('Analysed lines', { exact: true }).click();
  await expect(preview).toContainText('a6'); await expect(preview).toContainText('Bxc6');
  await expect(page.locator('#export-form [name="minReplies"]')).toBeHidden();
});

test('flipping keeps the colour, added moves can be removed, and sections have addresses', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="repertoire"]').click();
  await expect(page).toHaveURL(/#\/repertoire$/); await expect(page).toHaveTitle('Repertoire · Repertoire Forge');
  await page.getByRole('button', { name: 'Flip board' }).click();
  await expect(page.getByRole('radio', { name: 'White' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.replies b')).toHaveText(['e4']);
  await expect(page.locator('[data-square]').first()).toHaveAttribute('data-square', 'h1');
  await page.keyboard.press('f');
  await expect(page.locator('[data-square]').first()).toHaveAttribute('data-square', 'a8');
  await page.getByRole('button', { name: 'd2 white pawn' }).click(); await page.getByRole('button', { name: 'd4 empty' }).click();
  await expect(page.getByRole('status')).toContainText('Added d4');
  await page.keyboard.press('Home');
  await expect(page.locator('.replies b')).toHaveText(['e4', 'd4']);
  // Playing a move the tree already has follows it instead of adding it twice.
  await page.getByRole('button', { name: 'd2 white pawn' }).click(); await page.getByRole('button', { name: 'd4 empty' }).click();
  await expect(page.getByTestId('position-label')).toHaveText('Black to move');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.replies .tag', { hasText: 'added' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove d4' }).click();
  await expect(page.getByRole('status')).toContainText('Removed d4');
  await expect(page.locator('.replies b')).toHaveText(['e4']);
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await expect(page.locator('.page-head h1')).toHaveText('Repertoire');
  await expect(page.locator('.replies b')).toHaveText(['e4']);
  await page.locator('.nav [data-view="leaks"]').click(); await expect(page).toHaveURL(/#\/leaks$/);
  await page.goBack(); await expect(page.locator('.page-head h1')).toHaveText('Repertoire');
});

test('review offers a hint, keyboard reveal, an undo for the last grade and a focus', async ({ page }) => {
  await seeded(page);
  await page.locator('.nav [data-view="train"]').click();
  await expect(page.locator('.progress-line')).toContainText('0 done · 7 left');
  await page.locator('#train-focus').selectOption('fix');
  await expect(page.locator('.progress-line')).toContainText('0 done · 1 left');
  await page.keyboard.press('h');
  await expect(page.locator('.sq.mark-hint')).toHaveAttribute('data-square', 'f3');
  await page.locator('.prompt h2').click();
  await page.keyboard.press('Space');
  await expect(page.locator('.answer-line')).toContainText('The move is Nxe5');
  await page.keyboard.press('3');
  await expect(page.locator('.empty h2')).toHaveText('Nothing due in this focus');
  await expect(page.locator('.empty')).toContainText('6 positions are due elsewhere');
  await page.keyboard.press('u');
  await expect(page.locator('.progress-line')).toContainText('0 done · 1 left');
  await expect(page.locator('.prompt h2')).toHaveText('White to move');
  const log = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => { const g = q.result.transaction('state').objectStore('state').get('workspace'); g.onsuccess = () => r(g.result.reviewLog.length); }; }));
  expect(log).toBe(0);
  await page.locator('#train-focus').selectOption('b');
  await expect(page.locator('.prompt h2')).toHaveText('Black to move');
});

test('work finishing in the background never closes Settings or wipes what is being typed', async ({ page }) => {
  await page.route('https://explorer.lichess.ovh/**', route => route.abort());
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  await page.getByRole('button', { name: 'try sample games' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#theory-source').selectOption('none'); await page.locator('[name="depth"]').fill('6');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('[data-action="grow"]').first().click();
  await expect(page.locator('.taskbar')).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[name="username"]').fill('Somebody Else');
  await expect(page.locator('.taskbar')).toHaveCount(0, { timeout: 180000 });
  await expect(page.locator('#settings-dialog')).toHaveAttribute('open', '');
  await expect(page.locator('[name="username"]')).toHaveValue('Somebody Else');
  await page.getByRole('button', { name: 'Cancel' }).click();
  // The deferred repaint arrives as the dialog closes, and the unsaved edit is discarded.
  await expect(page.locator('.train-cta h2')).toContainText('to train');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('[name="username"]')).toHaveValue('You');
});
