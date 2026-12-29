import { test, expect } from '@playwright/test';
import { importPgn, positionKey, DEFAULT_SETTINGS } from '../src/core.js';
import { Position, START } from '../src/position.js';

test('painting by difference gives the same page as writing it anew, and leaves what is unchanged alone', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  const result = await page.evaluate(async () => {
    const { paint } = await import('/src/dom.js');
    let seed = 7; const random = n => { seed = Math.imul(seed ^ seed >>> 15, 1 | seed) + 0x6D2B79F5 | 0; return ((seed ^ seed >>> 14) >>> 0) % n; }, pick = list => list[random(list.length)];
    const attrs = () => ['class', 'title', 'data-x', 'hidden', 'aria-label'].filter(() => !random(3)).map(name => ` ${name}="${pick(['a', 'b c', '', 'é&amp;'])}"`).join('');
    const tree = depth => Array.from({ length: random(5) }, () => pick([
      () => pick(['text', 'other &lt;', ' ', '5×']), () => `<b${attrs()}>${pick(['x', 'y'])}</b>`, () => `<p id="${pick(['p1', 'p2', 'p3'])}"${attrs()}>${depth ? tree(depth - 1) : ''}</p>`,
      () => `<ul>${['k1', 'k2', 'k3', 'k4', 'k5'].filter(() => random(2)).sort(() => random(3) - 1).map(key => `<li data-key="${key}"${attrs()}>${key}${pick(['', '!'])}</li>`).join('')}</ul>`,
      () => `<svg viewBox="0 0 8 ${random(3)}"><path d="M0 ${random(3)}h1"/>${random(2) ? '<image href="./pieces/wk.svg" x="1"/>' : ''}</svg>`,
      () => `<input value="${random(3)}"${random(2) ? ' type="checkbox" checked' : ''}><select>${[0, 1, 2].map(n => `<option${n === random(3) ? ' selected' : ''}>${n}</option>`).join('')}</select>`,
      () => `<div${attrs()}>${depth ? tree(depth - 1) : ''}</div>`])()).join('');
    const root = document.createElement('div'), reference = document.createElement('div'), fields = el => [...el.querySelectorAll('input, select')].map(f => [f.value, f.checked]);
    for (let i = 0; i < 3000; i++) {
      const html = tree(3);
      for (const f of root.querySelectorAll('input, select')) if (f.type === 'checkbox') f.checked = Boolean(random(2)); else f.value = String(random(3));
      paint(root, html); reference.innerHTML = html;
      if (!root.isEqualNode(reference)) return { html, got: root.innerHTML, want: reference.innerHTML };
      if (JSON.stringify(fields(root)) !== JSON.stringify(fields(reference))) return { html, fields: fields(root), want: fields(reference) };
    }
    // Neighbours come and go; a keyed row, its content and what a live element looks after stay.
    paint(root, '<ul><li data-key="a">a</li><li data-key="b">b</li><li data-key="c">c</li></ul><div id="live" data-live></div>');
    const [a, b, c] = root.querySelectorAll('li'), live = root.querySelector('#live'); live.textContent = 'mine';
    paint(root, '<ul><li data-key="n">n</li><li data-key="b">b</li><li data-key="c" class="on">c</li></ul><div id="live" class="x" data-live></div>');
    const now = [...root.querySelectorAll('li')];
    return { kept: now[1] === b && now[2] === c && !a.isConnected && c.className === 'on', live: root.querySelector('#live') === live && live.textContent === 'mine' && live.className === 'x' };
  });
  expect(result).toEqual({ kept: true, live: true });
});

const after = (...moves) => { const p = new Position(); for (const m of moves) p.move(m); return p; };
async function open(page, extra = {}) {
  const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'], graph = importPgn(`[White "Me"]\n[Black "A"]\n[Result "1-0"]\n\n${line.join(' ')} 1-0`), cards = [];
  for (let i = 0; i < line.length; i += 2) { const at = after(...line.slice(0, i)), fen = at.fen(), { uci, san } = at.move(line[i]); cards.push({ id: positionKey(fen), fen, uci, san, source: 'your games', kind: 'move', seen: 1, due: 0, interval: 0, repetitions: 0, lapses: 0, ease: 2.5 }); }
  await page.goto('/'); await page.waitForFunction(() => window.__forgeReady);
  await page.evaluate(async data => { const db = await new Promise(r => { const q = indexedDB.open('repertoire-forge', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('state', 'readwrite'); t.objectStore('state').put(data, 'workspace'); t.oncomplete = r; }); }, { graph, sourceGraph: graph, cards, mistakes: [], settings: { ...DEFAULT_SETTINGS, username: 'Me', theme: 'light' }, grownAt: Date.now(), grownGames: 1, dismissed: [], ...extra });
  await page.reload(); await page.waitForFunction(() => window.__forgeReady);
}

test('a step redraws the squares it touches, and the board stays in view on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.locator('.nav [data-view="repertoire"]').click();
  await page.evaluate(() => { for (const el of document.querySelectorAll('.sq, .nav button, .brand')) el.untouched = true; for (const img of document.querySelectorAll('.sq img')) img.untouched = true; });
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('position-label')).toHaveText('Black to move');
  expect(await page.evaluate(() => [...document.querySelectorAll('.sq, .nav button, .brand')].every(el => el.untouched))).toBe(true);
  expect(await page.evaluate(() => [...document.querySelectorAll('.sq')].filter(el => el.querySelector('img') && !el.querySelector('img').untouched).map(el => el.dataset.square))).toEqual(['e4']);
  await expect(page.getByRole('button', { name: 'e4 white pawn' })).toHaveClass(/last/); await expect(page.getByRole('button', { name: 'e2 empty' })).toHaveClass(/last/);
  await page.getByRole('radio', { name: 'Consolidated' }).click();
  await page.evaluate(() => scrollTo(0, 0));
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.outline-body .current')).toHaveText('4.Ba4');
  await expect(page.locator('.outline-body .current')).toHaveCount(1);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.locator('.outline-body button', { hasText: '2.Nf3' }).click();
  await expect(page.locator('.crumb.current')).toHaveText('2.Nf3');
});

test('a long list of leaks starts with one screen, fills up, and going back finds the place', async ({ page }) => {
  const moves = new Position().moves().map(m => m.from + m.to), mistakes = Array.from({ length: 230 }, (_, i) => ({ id: `${positionKey(START)}:${i}`, key: positionKey(START), fen: START, uci: moves[i % moves.length], san: `move ${i}`, best: 'e2e4', bestSan: 'e4', by: 'you', loss: 5000 - i, count: 1, games: [], punished: 0, missed: 0 }));
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, { mistakes });
  await page.locator('.nav [data-view="leaks"]').click();
  await expect(page.locator('.leak')).toHaveCount(100);
  await expect(page.locator('.leak .tag.bad').nth(99)).toHaveText('move 99');
  await page.locator('.leak').nth(60).scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const place = await page.evaluate(() => scrollY); expect(place).toBeGreaterThan(5000);
  await page.locator('.leak').nth(60).locator('.leak-board').click();
  await expect(page.locator('.page-head h1')).toHaveText('Repertoire');
  await page.goBack();
  await expect(page.locator('.leak')).toHaveCount(100);
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - place)).toBeLessThan(200);
  await page.locator('[data-action="more-leaks"]').click();
  await expect(page.locator('.leak')).toHaveCount(200); await expect(page.locator('#leak-count')).toContainText('Showing 200 of 230');
  await page.getByRole('button', { name: 'Dismiss mistake' }).first().click();
  await expect(page.locator('.leak .tag.bad').first()).toHaveText('move 1'); await expect(page.locator('.leak')).toHaveCount(200);
});

test('dialogs show the state they open in and take an edit with them when they are cancelled', async ({ page }) => {
  await open(page);
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(page.getByRole('searchbox', { name: 'Search help' })).toBeFocused();
  await page.locator('[name="username"]').fill('Somebody');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('[name="username"]')).toHaveValue('Me'); await expect(page.locator('.help')).not.toHaveAttribute('open', '');
});
