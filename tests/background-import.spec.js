import { test, expect } from '@playwright/test';

// A progressive Lichess NDJSON stream installed before the app loads. It delivers one game
// every 25ms so the import genuinely spans time, letting the test browse/train mid-import
// and observe variants appearing batch by batch. Honours the request's AbortSignal.
const STREAM_INIT = `
window.__forgeStream = { total: 120, pushed: 0, done: false };
const __origFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = String((input && (input.href || input.url)) || input);
  if (url.includes('/api/games/user/')) {
    const total = window.__forgeStream.total;
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let i = 0;
        const tick = () => {
          if ((init && init.signal && init.signal.aborted)) { try { controller.close(); } catch (e) {} return; }
          if (i >= total) { window.__forgeStream.done = true; try { controller.close(); } catch (e) {} return; }
          const rec = {
            id: ('g' + String(i).padStart(7, '0')).slice(0, 8),
            variant: 'standard', status: 'resign', speed: 'rapid',
            createdAt: 1700000000000 + i * 1000,
            moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+',
            players: { white: { user: { name: 'StreamUser' } }, black: { user: { name: 'Rival' } } },
            winner: 'white', opening: { eco: 'C50', name: 'Italian Game' }
          };
          try { controller.enqueue(enc.encode(JSON.stringify(rec) + '\\n')); } catch (e) { return; }
          window.__forgeStream.pushed = ++i;
          setTimeout(tick, 25);
        };
        tick();
      }
    });
    return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }));
  }
  return __origFetch(input, init);
};
`;

async function open(page) {
  await page.addInitScript(STREAM_INIT);
  await page.goto('/');
  await page.waitForFunction(() => window.__forgeReady);
}
async function importedCount(page) {
  const text = await page.locator('.page-head .sub').textContent().catch(() => '');
  const m = (text || '').match(/(\d+) imported/);
  return m ? Number(m[1]) : 0;
}
async function startImport(page) {
  await page.locator('#auto-analyse-remote').uncheck();
  await page.locator('#connect-user').fill('StreamUser');
  await page.locator('#connect-form [type="submit"]').click();
}

test('total-history import runs in the background while the user browses, publishing variants batch by batch', async ({ page }) => {
  await open(page);
  await startImport(page);
  await expect(page.locator('.taskbar')).toBeVisible();

  // The user can leave the Games page and inspect the repertoire board while games stream in.
  await page.locator('.nav [data-view="repertoire"]').click();
  await expect(page.locator('.board')).toBeVisible();
  await expect(page.locator('.taskbar')).toBeVisible();

  // Back on Games, the imported count grows incrementally rather than appearing only at the end.
  await page.locator('.nav [data-view="games"]').click();
  let sawPartial = false, finished = false;
  for (let k = 0; k < 60; k++) {
    const busy = await page.locator('.taskbar').count();
    const n = await importedCount(page);
    if (busy && n > 0 && n < 120) sawPartial = true;
    if (!busy && n >= 120) { finished = true; break; }
    await page.waitForTimeout(150);
  }
  expect(sawPartial).toBe(true);
  expect(finished).toBe(true);
  await expect(page.locator('.taskbar')).toHaveCount(0);
  await expect(page.locator('.page-head .sub')).toContainText('120 imported');
});

test('cancelling a background import keeps the variants already published', async ({ page }) => {
  await open(page);
  await startImport(page);
  await expect(page.locator('.taskbar')).toBeVisible();

  // Read the growing count from the Games page while the import continues in the background.
  await page.locator('.nav [data-view="games"]').click();
  // Wait until at least one batch has been published, then cancel mid-stream.
  await expect.poll(() => importedCount(page), { timeout: 15000 }).toBeGreaterThan(0);
  const before = await importedCount(page);
  await page.locator('.taskbar [data-action="cancel"]').click();
  await expect(page.locator('.taskbar')).toHaveCount(0, { timeout: 15000 });

  const after = await importedCount(page);
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThan(120);
  expect(after).toBeGreaterThanOrEqual(before);
  // The kept prefix survives a reload (it was persisted, not just held in memory).
  await page.reload();
  await page.waitForFunction(() => window.__forgeReady);
  await page.locator('.nav [data-view="games"]').click();
  await expect(page.locator('.page-head .sub')).toContainText(`${after} imported`);
});
