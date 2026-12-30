// Uses the installed app the way its user would, on an emulator with a network connection. It reaches into the
// WebView through the debugging port, which emulator images without the Play Store open for every app.
import { _android } from '@playwright/test';
import assert from 'node:assert/strict';

const APP = 'org.repertoireforge.app', [device] = await _android.devices();
const shell = async command => (await device.shell(command)).toString().trim();
const until = async (what, probe, seconds = 30) => {
  for (const end = Date.now() + 1000 * seconds; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 500))) { const found = await probe(); if (found) return found; }
  assert.fail(`${what}: not within ${seconds} s`);
};
const inFront = async () => (await shell('dumpsys activity activities')).match(/(?:topResumed|mResumed|Resumed)Activity.*?\s([\w.]+)\//)?.[1];
/** The page of the app, once it is up. A new process has a new one. */
async function open(command = `am start -W -n ${APP}/.MainActivity`) {
  await shell(command);
  const page = await (await device.webView({ pkg: APP })).page();
  await page.waitForFunction(() => window.__forgeReady, null, { timeout: 60000 });
  return page;
}
const step = message => console.log(`${((performance.now()) / 1000).toFixed(0).padStart(4)} s  ${message}`);

await shell('settings put secure show_ime_with_hard_keyboard 1'); await shell('settings put global hide_error_dialogs 1'); // a busy emulator complains about its own launcher
let page = await open();
const { chrome } = await page.evaluate(() => ({ chrome: navigator.userAgent.match(/Chrome\/(\d+)/)[1] }));
const [, width, height] = (await shell('wm size')).match(/(\d+)x(\d+)/).map(Number), tall = () => page.evaluate(() => innerHeight * devicePixelRatio);
const room = await tall();
assert.ok(room < height - 60, `the page (${room} of ${height}) keeps clear of the system bars`);
step(`started: Android ${await shell('getprop ro.build.version.release')}, WebView ${chrome}, ${width}x${height}`);

await page.locator('#connect-user').click(); // The real keyboard needs a real touch, which a locator's click is not.
const field = await page.locator('#connect-user').evaluate(el => { const r = el.getBoundingClientRect(); return { x: (r.x + r.width / 2) * devicePixelRatio, y: (r.y + r.height / 2) * devicePixelRatio }; });
await shell(`input tap ${Math.round(field.x)} ${Math.round(field.y + height - room)}`);
await until('the keyboard makes the page smaller', async () => await tall() < room - 300);
assert.ok(await page.locator('#connect-user').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'the field stays in sight');
await shell('input keyevent KEYCODE_BACK');
await until('the page grows back', async () => await tall() === room);
step('the keyboard leaves the field in sight');

await page.getByRole('button', { name: 'try sample games' }).click();
await page.locator('.grow [data-action="grow"]').click();
const outcome = await until('the analysis ends', () => page.evaluate(() => document.querySelector('.taskbar') ? null : document.querySelector('#notification').textContent), 180);
assert.match(outcome, /Repertoire ready|HTTP (429|5\d\d)/, 'Stockfish runs and the opening explorer can be reached');
step(outcome.trim());

await page.getByRole('button', { name: 'Settings', exact: true }).click();
await shell('input keyevent KEYCODE_BACK');
await until('Back closes the dialog', () => page.evaluate(() => !document.querySelector('dialog')));
assert.equal(await inFront(), APP);
await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.getByRole('button', { name: 'Backup (JSON)' }).click();
await until('a backup asks where to go', async () => /documentsui/.test(await inFront()));
await shell('input keyevent KEYCODE_BACK');
await until('the app is back', async () => await inFront() === APP);
step('Back closes dialogs; a backup opens the document picker');

if (!await page.locator('#settings-dialog').count()) await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.getByRole('button', { name: 'Sign in with Lichess' }).evaluate(button => button.click()); // a locator's click waits for the page to change
// Asked at once: behind the browser, Android may freeze the app, and its page answers no more.
const state = await until('a sign-in starts', () => page.evaluate(() => JSON.parse(localStorage.getItem('repertoire-forge:lichess-sign-in'))?.state));
await until('the browser opens Lichess', async () => await inFront() !== APP && /dat=https:\/\/lichess\.org/.test(await shell('dumpsys activity activities')));
await shell(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "org.repertoireforge.app://sign-in?code=liu_made_up&state=${state}"`);
await until('Lichess turns the made-up code down', () => page.evaluate(() => /sign-in failed: authorization code invalid/.test(document.querySelector('#notification')?.textContent)).catch(() => false));
assert.equal(await inFront(), APP);
assert.equal((await shell(`dumpsys activity ${APP}`)).match(/ACTIVITY org\.repertoireforge\.app/g).length, 1, 'the sign-in returns to the same window');
step('a sign-in goes to the browser and comes back');

assert.deepEqual(await page.evaluate(async () => [await caches.keys(), (await navigator.serviceWorker.getRegistrations()).length]), [[], 0], 'the app keeps no second copy of itself');
await until('everything is saved', () => page.evaluate(() => new Promise(resolve => { const request = indexedDB.open('repertoire-forge', 1); request.onsuccess = () => { const read = request.result.transaction('state').objectStore('state').get('workspace'); read.onsuccess = () => resolve(read.result?.cards?.length > 0); }; })));
await shell(`am force-stop ${APP}`); await shell('cmd uimode night yes');
page = await open();
assert.match(await page.locator('.page-head').textContent(), /5 games/, 'the workspace survives a restart');
await page.emulateMedia({ colorScheme: null }); // Playwright's own default is light
assert.ok(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), 'the app follows a dark system');
await shell('cmd uimode night no');
step('after a restart the workspace is there, in the dark');
await device.close();
