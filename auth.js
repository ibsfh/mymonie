// Supabase email and password sign-in. The session stays on this device until sign-out.
export const SUPABASE_URL = 'https://srefzcfejhytvpsmrwom.supabase.co';
// Public by design: it only identifies the project. Access is decided by the signed-in user.
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNyZWZ6Y2Zlamh5dHZwc21yd29tIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkzNjM2OTksImV4cCI6MjA5NDkzOTY5OX0.SIplK1qUnnP-uNs8ZZIcWLUxd3VUV80j2FTIgWDk8ao';

let session = null, refreshing = null;
try { session = JSON.parse(localStorage.getItem('mm_session')); } catch { /* sign in again */ }

export const userId = () => session?.uid || null;
function keep(s) {
  session = s && { access: s.access_token, refresh: s.refresh_token, until: Date.now() + s.expires_in * 1000, uid: s.user.id };
  if (session) localStorage.setItem('mm_session', JSON.stringify(session)); else localStorage.removeItem('mm_session');
}
const post = (path, body, token) => fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
  method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body),
});

export async function signIn(email, password) {
  let res;
  try { res = await post('token?grant_type=password', { email, password }); }
  catch { throw new Error('Could not connect. Check your internet and try again.'); }
  if (res.ok) return keep(await res.json());
  throw new Error(res.status === 429 ? 'Too many tries. Wait a minute, then try again.' : res.status < 500 ? 'That email or password is not right.' : 'Sign-in is not available right now. Try again soon.');
}
export function signOut() {
  if (session) post('logout?scope=local', {}, session.access).catch(() => {});
  keep(null);
}
// One refresh at a time, because each refresh token works only once.
function refresh() {
  return refreshing ??= (async () => {
    const res = await post('token?grant_type=refresh_token', { refresh_token: session.refresh });
    if (res.ok) keep(await res.json());
    else if (res.status < 500 && res.status !== 429) { keep(null); dispatchEvent(new Event('signedout')); }
    if (!res.ok) throw new Error('Sign-in expired');
  })().finally(() => { refreshing = null; });
}
// fetch() for the database, as the signed-in user.
export async function db(path, opts = {}) {
  if (!session) throw new Error('Not signed in');
  if (session.until < Date.now() + 60000) await refresh();
  const run = () => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...opts.headers, apikey: KEY, Authorization: 'Bearer ' + session.access } });
  let res = await run();
  if (res.status === 401) { await refresh(); res = await run(); }
  return res;
}
