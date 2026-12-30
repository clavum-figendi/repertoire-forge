// Signing in with Lichess: OAuth 2 with PKCE, which needs neither a secret nor a registration. The token asks for no
// permission, so it opens what is public and nothing else. It is kept apart from the workspace: no backup contains it.
const HOST = 'https://lichess.org', CLIENT = 'org.repertoireforge.app';
const ACCOUNT = 'repertoire-forge:lichess', PENDING = 'repertoire-forge:lichess-sign-in';

/** Storage can be blocked, and is not there at all outside a page. */
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_' })[c] || '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const bearer = token => ({ Authorization: `Bearer ${token}` });
/** Where Lichess sends the browser back to: this page, or the Android app. */
const home = () => globalThis.Android ? `${CLIENT}://sign-in` : location.origin + location.pathname;
async function answerOf(path, init) {
  const response = await fetch(HOST + path, { ...init, signal: AbortSignal.timeout(30000) }), answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error_description || `Lichess returned HTTP ${response.status}`);
  return answer;
}

/** Who is signed in: `{ username, token }`, or null. */
export const account = () => read(ACCOUNT);

/** Leave for Lichess. It asks the user and sends them back to `completeSignIn`. */
export async function signIn() {
  const verifier = random(), state = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  // An Android phone short of memory may close the app meanwhile, and a session's storage with it.
  write(PENDING, { verifier, state });
  location.assign(`${HOST}/oauth?${new URLSearchParams({ response_type: 'code', client_id: CLIENT, redirect_uri: home(), code_challenge_method: 'S256', code_challenge: challenge, state })}`);
}

/** Trade the answer that Lichess put in the page's address for a token. Resolves to the user's name if there was one. */
export async function completeSignIn() {
  const answer = new URLSearchParams(location.search), pending = read(PENDING);
  if (!answer.has('state')) return;
  history.replaceState(history.state, '', location.pathname + location.hash);
  // An answer that nobody here waits for has been used already, or was not asked for.
  if (answer.get('state') !== pending?.state) return;
  localStorage.removeItem(PENDING);
  if (answer.has('error')) throw new Error(answer.get('error') === 'access_denied' ? 'you cancelled it on Lichess' : answer.get('error_description') || answer.get('error'));
  const { access_token: token } = await answerOf('/api/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: answer.get('code'), code_verifier: pending.verifier, redirect_uri: home(), client_id: CLIENT }) });
  const { username } = await answerOf('/api/account', { headers: bearer(token) });
  write(ACCOUNT, { username, token });
  return username;
}

/** Hand the token back. Without a connection it is only forgotten here. */
export async function signOut() {
  const { token } = account();
  localStorage.removeItem(ACCOUNT);
  await fetch(`${HOST}/api/token`, { method: 'DELETE', headers: bearer(token) }).catch(() => {});
}

/** `fetch` for Lichess, in the name of whoever is signed in. A token that Lichess no longer accepts is forgotten. */
export async function lichessFetch(url, { headers, ...init } = {}) {
  const token = account()?.token;
  if (token) {
    const response = await fetch(url, { ...init, headers: { ...headers, ...bearer(token) } });
    if (response.status !== 401) return response;
    localStorage.removeItem(ACCOUNT);
  }
  return fetch(url, { ...init, headers });
}
