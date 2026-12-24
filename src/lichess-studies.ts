import { lichessCan, lichessToken } from './lichess.js';

const LICHESS = 'https://lichess.org';

export interface LichessStudy { id: string; name: string; updatedAt?: number }

export type StudyQuery = { study: string } | { user: string };

const STUDY_ID = /^[a-zA-Z0-9]{8}$/;
const USERNAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,29}$/;

export function readStudyQuery(text: string): StudyQuery | null {
  const value = text.trim();
  if (!value) return null;
  const link = value.match(/^(?:https?:\/\/)?(?:www\.)?lichess\.org(\/[^?#]*)?/i);
  if (link) {
    const path = link[1] ?? '';
    const study = path.match(/^\/study\/([a-zA-Z0-9]{8})(?:\/|$)/);
    if (study) return { study: study[1] };
    const user = path.match(/^\/@\/([a-zA-Z0-9_-]{1,30})(?:\/|$)/);
    if (user) return { user: user[1] };
    return null;
  }
  const bare = value.replace(/^@/, '');
  return USERNAME.test(bare) ? { user: bare } : null;
}

export const isStudyId = (id: string): boolean => STUDY_ID.test(id);

class LichessError extends Error {}

async function ask(path: string, accept: string, keyed = lichessCan('study:read')): Promise<Response> {
  const token = keyed ? lichessToken() : null;
  let response: Response;
  try {
    response = await fetch(LICHESS + path, { headers: { Accept: accept, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new LichessError('Could not reach Lichess. Check your connection and try again.');
  }
  if (token && (response.status === 401 || response.status === 403)) return ask(path, accept, false);
  if (response.status === 429) throw new LichessError('Lichess asked PrepCove to slow down. Wait a minute, then try again.');
  return response;
}

export async function lichessUsername(): Promise<string | null> {
  if (!lichessToken()) return null;
  try {
    const response = await ask('/api/account', 'application/json', true);
    if (!response.ok) return null;
    const data = await response.json() as { username?: string };
    return data.username ?? null;
  } catch { return null; }
}

export async function listStudies(user: string): Promise<LichessStudy[]> {
  const response = await ask(`/api/study/by/${encodeURIComponent(user)}`, 'application/x-ndjson');
  if (response.status === 404) throw new LichessError(`There is no Lichess player called “${user}”.`);
  if (!response.ok) throw new LichessError('Lichess did not send the list of studies. Try again.');
  const studies: LichessStudy[] = [];
  for (const line of (await response.text()).split('\n')) {
    if (!line.trim()) continue;
    try {
      const study = JSON.parse(line) as LichessStudy;
      if (study.id && isStudyId(study.id)) studies.push({ id: study.id, name: study.name?.trim() || 'Untitled study', updatedAt: study.updatedAt });
    } catch {}
  }
  return studies.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function studyPgn(id: string): Promise<string> {
  const response = await ask(`/api/study/${id}.pgn?clocks=false&comments=true&variations=true&orientation=true`, 'application/x-chess-pgn');
  if (response.status === 404 || response.status === 403) {
    throw new LichessError('That study was not found. If it is private, allow PrepCove to read your Lichess studies, or ask its owner to make it public or unlisted.');
  }
  if (!response.ok) throw new LichessError('Lichess did not send the study. Try again.');
  return response.text();
}

export const studyNameOf = (pgn: string): string => pgn.match(/\[StudyName\s+"((?:[^"\\]|\\.)*)"\]/)?.[1].replace(/\\(.)/g, '$1').trim() ?? '';

export function isPlayableVariant(headers: Record<string, string>): boolean {
  const variant = (headers.Variant ?? '').trim().toLowerCase();
  return !variant || variant === 'standard' || variant === 'from position';
}
