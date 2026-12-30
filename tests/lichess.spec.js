import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Opens the app with a stand-in for Lichess: its page asks the user, its explorer answers only who is signed in. */
async function open(page) {
  const lichess = { tokens: new Set(), asked: [] };
  await page.route('https://lichess.org/oauth?**', route => {
    const ask = lichess.ask = Object.fromEntries(new URL(route.request().url()).searchParams), back = query => `${ask.redirect_uri}?${new URLSearchParams({ ...query, state: ask.state })}`;
    return route.fulfill({ contentType: 'text/html', body: `<a href="${back({ code: 'liu_1' })}">Authorize</a> <a href="${back({ error: 'access_denied' })}">Cancel</a>`.replace(/&(?=\w+=)/g, '&amp;') });
  });
  await page.route('https://lichess.org/api/**', route => {
    const request = route.request(), token = request.headers().authorization?.slice(7), { pathname } = new URL(request.url());
    if (token && !lichess.tokens.has(token)) return route.fulfill({ status: 401, json: { error: 'No such token' } });
    if (pathname === '/api/account') return route.fulfill({ json: { username: 'Forger' } });
    if (pathname !== '/api/token') return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ id: 'abcdefgh', variant: 'standard', status: 'resign', speed: 'blitz', createdAt: 1.7e12, winner: 'white', moves: 'e4 e5 Nf3 Nc6', players: { white: { user: { name: 'Forger' } }, black: { user: { name: 'Other' } } } }) + '\n' });
    if (request.method() === 'DELETE') { lichess.tokens.delete(token); return route.fulfill({ status: 204 }); }
    const proof = Object.fromEntries(new URLSearchParams(request.postData()));
    expect(createHash('sha256').update(proof.code_verifier).digest('base64url')).toBe(lichess.ask.code_challenge);
    lichess.tokens.add('lio_secret'); return route.fulfill({ json: { token_type: 'Bearer', access_token: 'lio_secret', expires_in: 31536000 } });
  });
  await page.route('https://explorer.lichess.org/**', route => {
    const allowed = lichess.tokens.has(route.request().headers().authorization?.slice(7)); lichess.asked.push([new URL(route.request().url()).pathname, allowed]);
    return allowed ? route.fulfill({ json: { white: 900, draws: 900, black: 900, moves: [] } }) : route.fulfill({ status: 401 });
  });
  page.on('dialog', dialog => dialog.accept());
  await start(page, '/');
  return lichess;
}
const start = async (page, url) => { await page.goto(url); await page.waitForFunction(() => window.__forgeReady); };
const settings = page => page.getByRole('button', { name: 'Settings', exact: true }).click();
const notice = page => page.locator('#notification');
const finished = page => expect(page.locator('.taskbar')).toHaveCount(0, { timeout: 60000 });

test('signed in with Lichess, its 2200+ database vouches for moves; no backup knows the token', async ({ page }) => {
  const lichess = await open(page);
  await page.getByRole('button', { name: 'try sample games' }).click();
  await settings(page); await page.locator('[name="depth"]').fill('8'); await page.locator('#theory-source').selectOption('lichess');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.grow [data-action="grow"]').click(); await finished(page);
  await expect(page.getByRole('alert')).toContainText(/HTTP 401 .*sign in with Lichess in Settings\).*still to finish: continue on Home later/);
  expect(lichess.asked).toEqual([['/lichess', false]]);
  // A change that is not saved yet comes along.
  await settings(page); await page.locator('[name="newPerDay"]').fill('7');
  await page.getByRole('button', { name: 'Sign in with Lichess' }).click();
  await page.getByRole('link', { name: 'Authorize' }).click();
  await expect(notice(page)).toContainText('Signed in to Lichess as Forger');
  await expect(page).toHaveURL(/\/#\/home$/);
  await page.locator('.grow [data-action="grow"]').click(); await finished(page);
  await expect(notice(page)).toContainText('Repertoire ready');
  expect(lichess.asked.length).toBeGreaterThan(1); expect(lichess.asked.slice(1).every(([path, allowed]) => path === '/lichess' && allowed)).toBe(true);
  await settings(page); await expect(page.locator('[name="newPerDay"]')).toHaveValue('7'); await expect(page.locator('#lichess-account')).toContainText('Signed in to Lichess as Forger');
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Backup (JSON)' }).click()]);
  expect(await readFile(await saved.path(), 'utf8')).not.toContain('lio_');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with Lichess' })).toBeVisible();
  expect(lichess.tokens.size, 'the token is handed back').toBe(0); expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test('a sign-in can be cancelled; one that Lichess has ended does not stop an import', async ({ page }) => {
  const lichess = await open(page), signIn = async answer => { await settings(page); await page.getByRole('button', { name: 'Sign in with Lichess' }).click(); await page.getByRole('link', { name: answer }).click(); };
  await signIn('Cancel');
  await expect(page.getByRole('alert')).toContainText('Lichess sign-in failed: you cancelled it on Lichess.');
  await signIn('Authorize'); await expect(notice(page)).toContainText('Signed in to Lichess as Forger');
  // Going back to the answer, or reloading it, does nothing.
  await start(page, `/?code=liu_1&state=${lichess.ask.state}`); await expect(page).toHaveURL(/\/#\/home$/); await expect(notice(page)).toBeEmpty();
  await expect(page.locator('#connect-user')).toHaveValue('Forger');
  lichess.tokens.clear();
  await page.locator('#auto-analyse-remote').uncheck(); await page.locator('#connect-form [type="submit"]').click();
  await expect(notice(page)).toContainText('Imported 1 new game');
  await settings(page); await expect(page.getByRole('button', { name: 'Sign in with Lichess' })).toBeVisible();
});
