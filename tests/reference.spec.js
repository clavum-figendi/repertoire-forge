import { test, expect } from '@playwright/test';

const game = (white, black, moves) => `[White "${white}"]\n[Black "${black}"]\n[Result "1-0"]\n\n${moves} 1-0`;
/** Opens the app with a stand-in for the opening explorer; returns the positions it is asked about. */
async function open(page, answer) {
  const asked = [];
  await page.route('https://explorer.lichess.org/**', async route => { asked.push(new URL(route.request().url()).searchParams.get('fen')); await answer(route); });
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  return asked;
}
async function settings(page, values) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  for (const [name, value] of Object.entries(values)) { const field = page.locator(`#settings-form [name="${name}"]`); await (name === 'source' ? field.selectOption(value) : field.fill(String(value))); }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}
async function add(page, ...games) {
  await page.locator('.nav [data-view="games"]').click();
  await page.locator('#pgn').fill(games.join('\n\n'));
  await page.getByRole('button', { name: 'Add games' }).click();
  await expect(page.locator('#notification')).toContainText('Added');
  await page.locator('.nav [data-view="home"]').click();
}
const analyse = page => page.locator('.grow [data-action="grow"]').click();
const finished = page => expect(page.locator('.taskbar')).toHaveCount(0, { timeout: 60000 });
const heading = page => page.locator('.grow h2');
const cards = page => page.evaluate(() => new Promise(resolve => { const open = indexedDB.open('repertoire-forge', 1); open.onsuccess = () => { const read = open.result.transaction('state').objectStore('state').get('workspace'); read.onsuccess = () => { open.result.close(); resolve(read.result.cards); }; }; }));

test('Lichess is asked only about moves Stockfish rejects, and what is settled can be trained meanwhile', async ({ page }) => {
  let answer; const hold = new Promise(resolve => { answer = resolve; });
  const asked = await open(page, async route => { await hold; await route.fulfill({ json: { white: 900, draws: 900, black: 900, moves: [] } }); });
  await page.getByRole('button', { name: 'try sample games' }).click();
  await settings(page, { depth: 8 }); await analyse(page);
  await expect(heading(page)).toHaveText('Analysis under way', { timeout: 60000 });
  await expect(page.locator('#progress')).toContainText(/· 0 of \d look-ups/);
  // The card on the table stays there while the last games are finished.
  await page.locator('[data-action="start-review"]').click(); await page.keyboard.press('Space');
  const shown = await page.locator('.answer-line').textContent();
  answer(); await finished(page);
  await expect(page.locator('#notification')).toContainText('Repertoire ready');
  await expect(page.locator('.answer-line')).toHaveText(shown);
  await page.keyboard.press('3'); await expect(page.locator('.progress-line')).toContainText('1 done');
  expect(asked.length).toBeGreaterThan(0); expect(asked.length).toBeLessThan(9); expect(new Set(asked).size).toBe(asked.length);
  // Answers are remembered: neither another analysis nor a look at the database asks again.
  const before = asked.length;
  await page.locator('.nav [data-view="games"]').click(); await page.locator('[data-action="grow"]').click(); await finished(page);
  await expect(page.locator('.game-list .tag', { hasText: 'unfinished' })).toHaveCount(0);
  expect(asked.length).toBe(before);
  await page.locator('.nav [data-view="repertoire"]').click();
  const look = async () => { await page.locator('.deeper summary').click(); await page.locator('[data-action="theory"]').click(); await expect(page.locator('#insight')).toContainText('Masters'); };
  await look(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await look();
  expect(asked.length).toBe(before + 1);
});

test('new games join a finished repertoire as soon as they are settled', async ({ page }) => {
  let answer = Promise.resolve(); const asked = await open(page, async route => { await answer; await route.fulfill({ json: { white: 900, draws: 900, black: 900, moves: [] } }); });
  await add(page, game('Me', 'A', '1. e4 e5 2. Nf3 Nc6'), game('Me', 'B', '1. e4 c5 2. Nf3 d6')); await settings(page, { depth: 8, mistakeCp: 200 }); await analyse(page); await finished(page);
  let release; answer = new Promise(resolve => { release = resolve; });
  await add(page, game('Me', 'C', '1. e4 e5 2. Nf3 Nc6 3. Nxe5 Nxe5'), game('Me', 'D', '1. d4 d5 2. c4 e6')); await analyse(page);
  await expect(heading(page)).toHaveText('Analysis under way', { timeout: 60000 }); await expect(page.locator('.grow')).toContainText('1 game still to finish');
  expect((await cards(page)).map(card => card.san).sort()).toEqual(['Nf3', 'Nf3', 'c4', 'e4']);
  release(); await finished(page); expect(asked.length).toBe(1);
  await expect(page.locator('.nav [data-view="leaks"] em')).toHaveText('1'); expect(await cards(page)).toHaveLength(5);
});

test('without the reference the settled games are kept, and a finished repertoire is left alone', async ({ page }) => {
  await open(page, route => route.abort());
  await page.getByRole('button', { name: 'try sample games' }).click();
  await settings(page, { depth: 8 }); await analyse(page); await finished(page);
  await expect(page.getByRole('alert')).toContainText(/Theory unavailable \(masters\).*still to finish: continue on Home later/);
  await expect(heading(page)).toHaveText('Analysis paused'); await expect(page.locator('.train-cta h2')).toContainText('to train');
  await page.locator('.nav [data-view="games"]').click(); await expect(page.locator('.game-list .tag', { hasText: 'unfinished' })).not.toHaveCount(0);
  // Under a stricter threshold more games have to wait. Their cards stay, and what has been learnt of them.
  await page.locator('.nav [data-view="train"]').click(); await page.keyboard.press('Space'); await page.keyboard.press('4');
  await expect.poll(async () => (await cards(page)).filter(card => card.reviewed).length).toBe(1);
  const settled = await cards(page), learnt = list => list.filter(card => settled.some(({ id }) => id === card.id)).map(({ id, uci, due, reviewed }) => [id, uci, reviewed && due]).sort();
  await page.locator('.nav [data-view="home"]').click();
  await settings(page, { mistakeCp: 1 }); await analyse(page); await finished(page);
  await expect(page.locator('.grow')).toContainText('5 games still to finish'); expect(learnt(await cards(page))).toEqual(learnt(settled));
  await settings(page, { source: 'none', mistakeCp: 25 }); await analyse(page); await finished(page);
  await expect(page.locator('#notification')).toContainText('Repertoire ready'); await expect(heading(page)).toHaveCount(0);
  const known = await page.locator('.sides').innerText();
  // From here on it is outdated, not unfinished: the next attempt may fail without touching it.
  await page.unroute('https://explorer.lichess.org/**'); let refused = 0;
  await page.route('https://explorer.lichess.org/lichess?**', route => { refused++; return route.fulfill({ status: 401 }); });
  await settings(page, { source: 'lichess' }); await analyse(page); await finished(page);
  await expect(page.getByRole('alert')).toContainText(/Theory unavailable \(lichess\).*sign in with Lichess in Settings.*Your repertoire is unchanged/); expect(refused, 'a refusal is final').toBe(1);
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await expect(heading(page)).toHaveText('Repertoire out of date'); expect(await page.locator('.sides').innerText()).toBe(known);
});

test('a book becomes the opening reference and makes its moves yours', async ({ page }) => {
  await open(page, route => route.abort());
  await add(page, game('Me', 'A', '1. e4 e5 2. Ke2 Nf6'), game('Me', 'B', '1. e4 c5 2. Nf3'));
  await settings(page, { source: 'none', depth: 8 }); await analyse(page); await finished(page);
  const explore = async () => { await page.locator('.nav [data-view="repertoire"]').click(); await page.keyboard.press('ArrowRight'); await page.locator('.replies button', { hasText: 'e5' }).click(); };
  await explore(); await expect(page.locator('.your-move')).toContainText('You played Ke2');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#book-file').setInputFiles({ name: 'book.pgn', mimeType: 'text/plain', buffer: Buffer.from('1. e4 e5 2. Ke2 *') });
  await expect(page.locator('#notification')).toContainText('Book loaded: 1 game. It is your opening reference now. Analyse again');
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
  await page.locator('.nav [data-view="home"]').click(); await expect(heading(page)).toHaveText('Repertoire out of date');
  await analyse(page); await finished(page);
  await explore(); await expect(page.locator('.your-move')).toContainText('Book move. You reached this in 1 game.');
});

test('a move added by hand is the only one marked as added, and counts as no game', async ({ page }) => {
  await open(page, route => route.abort());
  await add(page, game('Me', 'A', '1. e4 e5 2. Nf3 Nc6'), game('Me', 'B', '1. e4 c5 2. Nf3 d6'));
  await settings(page, { source: 'none', depth: 6, mistakeCp: 300 }); await analyse(page); await finished(page);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.keyboard.press('ArrowRight'); await page.locator('.replies button', { hasText: 'e5' }).click();
  await page.getByRole('button', { name: 'f1 white bishop' }).click(); await page.getByRole('button', { name: 'c4 empty' }).click();
  await expect(page.locator('#notification')).toContainText('Added Bc4');
  const rows = async () => (await page.locator('.replies > li').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
  const check = async after => {
    await page.keyboard.press('Home'); expect(await rows()).toEqual(['e4 2× repertoire']);
    await page.keyboard.press('ArrowRight'); expect(await rows()).toEqual(['e5 1×', 'c5 1×']);
    await expect(page.locator('[data-remove-move]')).toHaveCount(0);
    await page.locator('.replies button', { hasText: 'e5' }).click(); expect(await rows()).toEqual(after);
  };
  await check(['Nf3 1× repertoire', 'Bc4 added']);
  // Once the analysis has found it sound, it is the move to train, as it is in the consolidated tree.
  await page.locator('.nav [data-view="home"]').click(); await analyse(page); await finished(page);
  await page.locator('.nav [data-view="repertoire"]').click(); await check(['Nf3 1×', 'Bc4 added repertoire']);
  await expect(page.locator('.your-move')).toContainText('Added by you. You reached this in 1 game.');
  await page.getByRole('radio', { name: 'Consolidated' }).click(); expect(await rows()).toEqual(['Bc4 1× repertoire']);
  await page.getByRole('radio', { name: 'All lines' }).click();
  await page.getByRole('button', { name: 'Remove Bc4' }).click();
  await expect(page.locator('#notification')).toContainText('Removed Bc4'); expect(await rows()).toEqual(['Nf3 1×']);
});
