const PENDING = 'prepcove-lichess-signin';
const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'prepcove';
const RETURN_PATH = '/lichess';

interface Pending { verifier: string; state: string; signin?: boolean }

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (): string => base64url(crypto.getRandomValues(new Uint8Array(48)));

export async function challengeFor(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export async function connectLichess(): Promise<void> {
  await leaveFor({ verifier: random(), state: random() });
}

async function leaveFor(pending: Pending): Promise<void> {
  if (!globalThis.crypto?.subtle) throw new Error('Lichess needs a secure (https) address.');
  sessionStorage.setItem(PENDING, JSON.stringify(pending));
  location.assign(`${LICHESS}/oauth?${new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: location.origin + RETURN_PATH,
    code_challenge_method: 'S256', code_challenge: await challengeFor(pending.verifier), state: pending.state,
    ...(pending.signin ? { scope: 'email:read' } : {}),
  })}`);
}
