// Offline support.
//
// The page shell (index.html) is answered from the cache at once and checked against the network in the
// background. A changed shell is stored only together with every script and stylesheet it names, so the
// cache never holds a page whose files are missing; open pages are then told that a reload brings the
// new version. Everything else is cache-first. A response is never held back until it has been stored.
// Maia's models and their runtime, 35 to 106 MB loaded on demand, have a cache of their own: they stay the
// same from version to version, and an update does not download them again.
const BASE = new URL('./', self.location.href);
const PREFIX = `repertoire-forge:${BASE.pathname}:`;
const CACHE = `${PREFIX}26`, MODELS = `${PREFIX}models`;
const localURL = path => new URL(path, BASE).href;
const SHELL = [localURL('./'), localURL('index.html')];
const STATIC = ['manifest.webmanifest', 'credits.html', 'engine/stockfish-17.1-lite-single-03e3232.js', 'engine/stockfish-17.1-lite-single-03e3232.wasm', 'vendor/sql-wasm.wasm', ...['w', 'b'].flatMap(c => [...'kqrbnp'].map(t => `pieces/${c}${t}.svg`))].map(localURL);
const isModel = url => /\.(?:onnx|wasm)$/.test(url) && !STATIC.includes(url), unhashed = url => url.replace(/-[\w-]{8}(?=\.\w+$)/, '');
const assetsOf = html => [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)].map(m => new URL(m[1], BASE).href);

/** Make sure `urls` are in the cache: kept if present, copied from an older cache if possible, else fetched. */
async function ensure(cache, urls) {
  await Promise.all(urls.map(async url => {
    if (await cache.match(url)) return;
    const response = await caches.match(url) || await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    await cache.put(url, response);
  }));
}
/** Up to version 21 models were kept with the rest: take over what an older cache has. */
async function adoptModels() {
  const models = await caches.open(MODELS);
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== MODELS) {
    const cache = await caches.open(key);
    for (const request of await cache.keys()) if (isModel(request.url) && !await models.match(request)) await models.put(request, await cache.match(request));
  }
}
/** Store a response; a model in a new version (another hash in its name) takes the place of the one before. */
async function keep(cache, request, response) {
  await cache.put(request, response);
  if (isModel(request.url)) for (const old of await cache.keys()) if (old.url !== request.url && unhashed(old.url) === unhashed(request.url)) await cache.delete(old);
}
/** Fetch the current shell; if it differs from the cached one, store it with its assets. Resolves true when an older shell was replaced. */
async function refreshShell() {
  const cache = await caches.open(CACHE), response = await fetch(SHELL[1], { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.clone().text(), old = await cache.match(SHELL[1]), before = old ? await old.text() : null;
  if (html === before) return false;
  await ensure(cache, assetsOf(html));
  await Promise.all(SHELL.map(url => cache.put(url, response.clone())));
  return before !== null;
}
self.addEventListener('install', event => {
  event.waitUntil((async () => { await ensure(await caches.open(CACHE), STATIC); await refreshShell(); await adoptModels().catch(() => {}); await self.skipWaiting(); })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => { for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE && key !== MODELS) await caches.delete(key); await self.clients.claim(); })());
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_ASSETS' || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls.map(url => new URL(url, BASE)).filter(url => url.origin === BASE.origin && url.pathname.startsWith(BASE.pathname)).map(url => url.href);
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE), failed = [];
    for (const url of urls) try { await ensure(cache, [url]); } catch { failed.push(url); }
    event.source?.postMessage({ type: 'CACHE_STATUS', failed });
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return;
  const shell = request.mode === 'navigate' || SHELL.includes(url.origin + url.pathname);
  event.respondWith((async () => {
    const cache = await caches.open(isModel(url.href) ? MODELS : CACHE), cached = await cache.match(shell ? SHELL[1] : request);
    if (shell) {
      const update = refreshShell().then(async changed => { if (changed) for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage({ type: 'UPDATED' }); });
      if (!cached) { await update; return cache.match(SHELL[1]); }
      event.waitUntil(update.catch(() => {}));
      return cached;
    }
    if (cached) return cached;
    const response = await fetch(request);
    if (response.status === 200) event.waitUntil(keep(cache, request, response.clone()).catch(() => {}));
    return response;
  })());
});
