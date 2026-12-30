import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { account, signIn, completeSignIn, signOut, lichessFetch } from '../src/lichess.js';
import { fetchGames, getTheory } from '../src/services.js';

const PAGE = 'https://forge.example/app/', START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** A browser at `url`, and a Lichess that keeps to its API: one user, codes that work once, tokens that can be revoked. */
function world(url = PAGE) {
  const store = new Map(), tokens = new Set(), seen = []; let granted, issued = 0;
  const reply = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  globalThis.location = { assign(to) { world.left = new URL(to); } };
  globalThis.history = { state: null, replaceState(_, __, to) { at(new URL(to, location.href).href); } };
  const at = to => { const { origin, pathname, search, hash, href } = new URL(to); Object.assign(location, { origin, pathname, search, hash, href }); };
  at(url);
  globalThis.fetch = async (input, { method = 'GET', headers = {}, body } = {}) => {
    const { host, pathname } = new URL(input), token = headers.Authorization?.replace('Bearer ', '');
    seen.push({ host, pathname, method, token, headers });
    if (token && !tokens.has(token)) return reply({ error: 'No such token' }, 401);
    if (host === 'explorer.lichess.org') return pathname === '/masters' || token ? reply({ white: 1, draws: 1, black: 1, moves: [] }) : reply({}, 401);
    if (pathname === '/api/token' && method === 'DELETE') { tokens.delete(token); return reply(null, 204); }
    if (pathname === '/api/token') {
      const ask = Object.fromEntries(body), { code, ...agreed } = granted || {}; granted = null;
      const proven = ask.code === code && createHash('sha256').update(ask.code_verifier).digest('base64url') === agreed.code_challenge && ask.redirect_uri === agreed.redirect_uri && ask.client_id === agreed.client_id && ask.grant_type === 'authorization_code';
      if (!proven) return reply({ error: 'invalid_grant', error_description: 'authorization code invalid, expired or consumed' }, 400);
      const fresh = `lio_${++issued}`; tokens.add(fresh); return reply({ token_type: 'Bearer', access_token: fresh, expires_in: 31536000 });
    }
    if (pathname === '/api/account') return token ? reply({ id: 'forger', username: 'Forger' }) : reply({}, 401);
    return new Response('');
  };
  return { store, tokens, seen, at,
    /** The user agrees on the page that `signIn` went to; the browser comes back with the answer. */
    agree(change = {}) {
      const ask = Object.fromEntries(world.left.searchParams); granted = { ...ask, code: 'liu_1' };
      const answer = `?${new URLSearchParams({ code: 'liu_1', state: ask.state, ...change })}`; at(PAGE + answer + '#/games'); return ask;
    } };
}

test('signing in trades one answer for a token, and signing out hands it back', async () => {
  const { store, tokens, seen, agree } = world(PAGE + '?v=1#/home');
  assert.equal(account(), null);
  await signIn();
  assert.equal(world.left.origin + world.left.pathname, 'https://lichess.org/oauth');
  const { state, code_challenge, ...ask } = agree();
  assert.deepEqual(ask, { response_type: 'code', client_id: 'org.repertoireforge.app', redirect_uri: PAGE, code_challenge_method: 'S256' }, 'no permission is asked for');
  assert.match(state, /^[\w-]{43}$/); assert.match(code_challenge, /^[\w-]{43}$/);
  assert.equal(await completeSignIn(), 'Forger');
  assert.deepEqual(account(), { username: 'Forger', token: 'lio_1' });
  assert.equal(location.href, PAGE + '#/games', 'the code leaves the address');
  assert.equal(store.size, 1, 'nothing is left of the exchange');
  assert.equal(await completeSignIn(), undefined);
  await signOut();
  assert.equal(account(), null); assert.equal(tokens.size, 0); assert.equal(seen.at(-1).method, 'DELETE');
});

test('answers that were not asked for are ignored, refusals are reported', async () => {
  const { at, agree, seen } = world();
  at(PAGE + '?code=liu_1&state=stranger'); assert.equal(await completeSignIn(), undefined); assert.equal(location.search, '');
  await signIn(); agree({ state: 'stranger' }); assert.equal(await completeSignIn(), undefined); assert.equal(account(), null); assert.equal(seen.length, 0);
  await signIn(); agree({ error: 'access_denied' }); await assert.rejects(completeSignIn(), /cancelled/);
  await signIn(); agree({ code: 'liu_2' }); await assert.rejects(completeSignIn(), /authorization code invalid/); assert.equal(account(), null);
});

test('the Android app is sent back to by its own address', async () => {
  world(); globalThis.Android = {};
  try { await signIn(); assert.equal(world.left.searchParams.get('redirect_uri'), 'org.repertoireforge.app://sign-in'); } finally { delete globalThis.Android; }
});

test('Lichess, and nobody else, hears who is asking; a token it has revoked is forgotten', async () => {
  const { tokens, seen, agree } = world();
  await assert.rejects(getTheory(START, 'lichess'), /HTTP 401 .*sign in with Lichess in Settings/);
  await signIn(); agree(); await completeSignIn(); seen.length = 0;
  assert.equal((await getTheory(START, 'lichess')).source, 'lichess');
  await fetchGames('lichess', 'Forger', { maxGames: 1 });
  assert.deepEqual(seen.map(({ host, token }) => [host, token]), [['explorer.lichess.org', 'lio_1'], ['lichess.org', 'lio_1']]);
  assert.equal(seen[1].headers.Accept, 'application/x-ndjson');
  seen.length = 0; await fetchGames('chesscom', 'forger', { maxGames: 1 }).catch(() => {});
  assert.ok(seen.length); assert.ok(seen.every(({ host, headers }) => host === 'api.chess.com' && !headers.Authorization));
  tokens.clear(); seen.length = 0;
  assert.equal((await lichessFetch('https://explorer.lichess.org/masters')).status, 200);
  assert.deepEqual(seen.map(({ token }) => token), ['lio_1', undefined]); assert.equal(account(), null);
});
