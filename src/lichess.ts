const TOKEN = 'pgnreader-lichess-token';
const PENDING = 'prepcove-lichess-signin';
const SCOPES = 'prepcove-lichess-scopes';
const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'prepcove';
const RETURN_PATH = '/lichess';
const API_URL = (import.meta.env.VITE_PREPCOVE_API_URL as string | undefined)?.replace(/\/$/, '') || '/api';

interface Pending { verifier: string; state: string; from: string; signin?: boolean; scope?: string }
export interface LichessUser { name?: string; email: string; handle?: string; avatar?: string }

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (): string => base64url(crypto.getRandomValues(new Uint8Array(48)));

export async function challengeFor(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export function lichessToken(): string | null {
  try { return localStorage.getItem(TOKEN); } catch { return null; }
}

export function lichessCan(scope: string): boolean {
  try { return Boolean(lichessToken()) && (localStorage.getItem(SCOPES) ?? '').split(' ').includes(scope); } catch { return false; }
}

function setToken(token: string | null, scope = ''): void {
  if (token) { localStorage.setItem(TOKEN, token); localStorage.setItem(SCOPES, scope); }
  else { localStorage.removeItem(TOKEN); localStorage.removeItem(SCOPES); }
  document.dispatchEvent(new Event('prepcove:lichess-changed'));
}

export const forgetLichess = (): void => { localStorage.removeItem(TOKEN); localStorage.removeItem(SCOPES); };

export async function connectLichess(scope?: string): Promise<void> {
  await leaveFor({ verifier: random(), state: random(), from: location.pathname + location.search + location.hash, ...(scope ? { scope } : {}) });
}

export async function signInWithLichess(next: string): Promise<void> {
  await leaveFor({ verifier: random(), state: random(), from: next, signin: true });
}

async function leaveFor(pending: Pending): Promise<void> {
  if (!globalThis.crypto?.subtle) throw new Error('Lichess needs a secure (https) address.');
  sessionStorage.setItem(PENDING, JSON.stringify(pending));
  location.assign(`${LICHESS}/oauth?${new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: location.origin + RETURN_PATH,
    code_challenge_method: 'S256', code_challenge: await challengeFor(pending.verifier), state: pending.state,
    ...(pending.signin || pending.scope ? { scope: [pending.signin ? 'email:read' : '', pending.scope ?? ''].filter(Boolean).join(' ') } : {}),
  })}`);
}

export async function disconnectLichess(): Promise<boolean> {
  const token = lichessToken();
  setToken(null);
  if (!token) return true;
  try {
    const response = await fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    return response.ok || response.status === 401;
  } catch { return false; }
}

export interface Landing { connected: boolean; message: string; user?: LichessUser; signin?: boolean }

async function finish(answer: URLSearchParams, pending: Pending | null): Promise<Landing> {
  const failed = (message: string): Landing => ({ connected: false, message, signin: pending?.signin });
  if (!pending || answer.get('state') !== pending.state) return failed('That Lichess sign-in expired. Try connecting again.');
  const code = answer.get('code');
  if (!code) return failed('Lichess was not connected.');
  try {
    const response = await fetch(`${LICHESS}/api/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, code_verifier: pending.verifier,
        redirect_uri: location.origin + RETURN_PATH, client_id: CLIENT_ID,
      }),
    });
    const data = await response.json().catch(() => null) as { access_token?: string } | null;
    if (!response.ok || !data?.access_token) return failed('Lichess did not accept the sign-in. Try connecting again.');
    if (pending.signin) {
      const account = await fetch(`${API_URL}/auth/lichess`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: data.access_token }),
      });
      const answer = await account.json().catch(() => null) as { user?: LichessUser; message?: string } | null;
      if (account.status === 404) return failed('This PrepCove server cannot sign in with Lichess yet. Restart its account service, then try again.');
      if (!account.ok || !answer?.user) return failed(answer?.message || 'Could not sign in with Lichess. Try again.');
      setToken(data.access_token, 'email:read');
      return { connected: true, message: 'Signed in with Lichess', user: answer.user, signin: true };
    }
    setToken(data.access_token, pending.scope ?? '');
    const imported = await fetch(`${API_URL}/auth/lichess/connect`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: data.access_token }),
    }).catch(() => null);
    return { connected: true, message: imported?.ok ? 'Lichess connected. Your Lichess ratings are on your profile.' : 'Lichess connected' };
  } catch { return failed('Could not reach Lichess. Try connecting again.'); }
}

export const lichessLanding: Promise<Landing> | null = (() => {
  if (typeof location === 'undefined' || location.pathname !== RETURN_PATH) return null;
  const answer = new URLSearchParams(location.search);
  let pending: Pending | null = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as Pending | null;
    sessionStorage.removeItem(PENDING);
  } catch {}
  history.replaceState({}, '', pending?.from ?? '/settings');
  return finish(answer, pending);
})();
