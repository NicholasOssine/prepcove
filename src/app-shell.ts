import './shell.css';

import { currentSharedPosition, displaySharedSnapshot, driveLive, flushLocalWorkspace, followLive, liveState, onlineLink, stopTraining } from './main.js';
import { makeLibraryArchive, restoreArchive } from './backup.js';
import { download } from './export.js';
import { parseGame, scanGames } from './parser.js';
import { accessChoice, avatarOf, createSharing, onlineCards, profileUrl } from './sharing.js';
import { createAccountSync, editableCopy } from './account-sync.js';
import { createLiveSync, type SyncStatus } from './live-sync.js';
import { COVER_COUNT, coveCover } from './cover.js';
import { readCollection, readPgn, searchLibrary, sideOf, warmLibrarySearch } from './library-search.js';
import { cardTagLine, factsText, tagEditor, tagFilter, type CardSide } from './tag-ui.js';
import { suggestedOpenings } from '../server/tags.mjs';
import { renderSoundSettings } from './sound-settings.js';
import { createArranger } from './library-arrange.js';
import { inOrder, placeBeside } from './library-order.js';
import { mountHomeDemo } from './home-demo.js';
import { renderProfilePage, renderProfileSettings, type ProfileContext } from './profile.js';
import { connectLichess, disconnectLichess, lichessCan, lichessLanding, lichessToken, signInWithLichess } from './lichess.js';
import { isPlayableVariant, lichessUsername, listStudies, readStudyQuery, studyNameOf, studyPgn, type LichessStudy } from './lichess-studies.js';
import type { CollectionChanges, CollectionSummary, CollectionVisibility, LiveState, Person, SharedCollection } from './sharing-types.js';

import {
  emptyTrash,
  listDeletedWorkspaces,
  TRASH_DAYS,
  listSources,
  listWorkspaces,
  markWorkspaceOpened,
  permanentlyRemoveWorkspace,
  restoreDeletedWorkspace,
  storeWorkspace,
  useProfile,
  removeProfile,
  storeImportedCollection,
  trashWorkspace,
  type StoredChapter,
  type StoredSourceMeta,
  type StoredWorkspace,
} from './storage.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const views = {
  home: $('home-view'), library: $('library-view'), auth: $('auth-view'),
  settings: $('settings-view'), prose: $('prose-view'), workspace: $('workspace-view'),
  discover: $('discover-view'), shared: $('shared-status-view'), profile: $('profile-view'),
};

const siteHeader = $('site-header');
const libraryGrid = $('library-grid');
const deletedSection = $('recently-deleted');
const deletedGrid = $('deleted-grid');
const libraryFilter = $<HTMLInputElement>('library-filter');
const librarySort = $<HTMLSelectElement>('library-sort');
const SORT_KEY = 'prepcove-library-sort';
const ORDER_KEY = 'prepcove-library-order';
const RETURNING_DEVICE = 'prepcove-library-started';
librarySort.value = localStorage.getItem(SORT_KEY) || 'recent';
if (!librarySort.value) librarySort.value = 'recent';
const collectionName = $('workspace-collection-name');
const globalSave = $('global-save-state');
const workspaceSave = $('workspace-save-state');
const ACTIVE_COLLECTION = 'pgnreader-active-collection';
const API_URL = (import.meta.env.VITE_PREPCOVE_API_URL as string | undefined)?.replace(/\/$/, '') || '/api';
const SUPPORT_EMAIL = (import.meta.env.VITE_PREPCOVE_SUPPORT_EMAIL as string | undefined)?.trim() ?? '';

type Route = 'home' | 'library' | 'workspace' | 'shared' | 'discover' | 'profile' | 'login' | 'signup' | 'settings' | 'privacy' | 'terms';
type SettingsSection = 'profile' | 'appearance' | 'sound' | 'storage' | 'account';
type Account = { id?: string; name?: string; email: string; handle?: string; avatar?: string };
let route: Route = 'home';
let currentCollectionId = localStorage.getItem(ACTIVE_COLLECTION) ?? '';
let account: Account | null = null;
let afterAuth: (() => void) | null = null;
let afterAuthReason = '';
let afterAuthFrom = '';
let activeShared: SharedCollection | null = null;
let sharingRequest = 0;
let discoverRequest = 0;
const sharing = createSharing(API_URL, openWorkspace, (resume, reason) => {
  if (account) return true;
  signInFor(resume, Boolean(reason), reason);
  return false;
});
let openCollection = '';
let syncStatus: SyncStatus | null = null;
const SYNC_TEXT: Record<SyncStatus, string> = {
  synced: '', syncing: 'Saving…', offline: 'Offline, saved on this device', stopped: '',
};
function paintSaved(status: SyncStatus | null): void {
  workspaceSave.textContent = status ? SYNC_TEXT[status] : '';
  workspaceSave.title = status === 'synced' || status === 'syncing' ? 'Changes save to your PrepCove account by themselves, so they are on every device you sign in on, and collaborators see them.'
    : status === 'offline' ? 'Your changes are safe in this browser and go to your account when you are back online.'
      : account ? 'This collection is kept in this browser.' : 'This collection is kept in this browser. Log in to have it on your other devices too.';
}
const accountSync = createAccountSync(sharing.request, (id) => route === 'workspace' && openCollection === id, () => {
  if (route === 'library') void renderLibrary();
}, () => {
  window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: 'This collection was deleted on another device. It is in Trash here.' }));
  navigate('library');
}, (id) => liveSync.isLive(id));
document.addEventListener('prepcove:account-check', () => { if (account) void accountSync.run(); });
const liveSync = createLiveSync(sharing.request, () => Boolean(account), (status, detail) => {
  syncStatus = status;
  paintSaved(status);
  if (detail) window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail }));
});
for (const name of ['prepcove:ready', 'prepcove:collection-opened']) {
  document.addEventListener(name, (event) => { openCollection = (event as CustomEvent<{ id: string }>).detail.id; });
}
document.addEventListener('prepcove:collection-opened', () => { if (account) accountSync.soon(); });
document.addEventListener('prepcove:online-linked', (event) => {
  const { id } = (event as CustomEvent<{ id: string }>).detail;
  if (id === openCollection) liveSync.refresh(id);
});
let openDeleted = false;
let landingSection: SettingsSection = lichessLanding ? 'account' : 'appearance';

const icon = (path: string): string => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`;

function pathRoute(pathname = location.pathname): { route: Route; id?: string } {
  const workspace = pathname.match(/^\/workspace\/([^/]+)/);
  if (workspace) return { route: 'workspace', id: decodeURIComponent(workspace[1]) };
  const shared = pathname.match(/^\/shared\/([a-zA-Z0-9_-]{16,64})\/?$/);
  if (shared) return { route: 'shared', id: shared[1] };
  const person = pathname.match(/^\/u\/([^/]{1,40})\/?$/);
  if (person) return { route: 'profile', id: decodeURIComponent(person[1]) };
  if (pathname === '/discover') return { route: 'discover' };
  if (pathname === '/library') return { route: 'library' };
  if (pathname === '/login') return { route: 'login' };
  if (pathname === '/signup') return { route: 'signup' };
  if (pathname === '/settings') return { route: 'settings' };
  if (pathname === '/privacy') return { route: 'privacy' };
  if (pathname === '/terms') return { route: 'terms' };
  return { route: 'home' };
}

function routePath(next: Route, id = currentCollectionId): string {
  if (next === 'home') return '/';
  if (next === 'workspace') return `/workspace/${encodeURIComponent(id || 'current')}`;
  if (next === 'profile') return profileUrl(id || account?.handle || '');
  return `/${next}`;
}

function navigate(next: Route, id?: string, replace = false): void {
  showPassword(false);
  const path = routePath(next, id);
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState']({}, '', path);
  void renderRoute(next, id);
}

async function renderRoute(next = pathRoute().route, id = pathRoute().id): Promise<void> {
  if (next === 'home' && (account || localStorage.getItem(RETURNING_DEVICE))) {
    navigate('library', undefined, true);
    return;
  }
  stopTraining();
  const fromShared = route === 'shared' || document.body.classList.contains('shared-workspace');
  const request = ++sharingRequest;
  activeShared = null;
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('.sharing-dialog[open]')) dialog.close();
  if (next !== 'login' && next !== 'signup') afterAuth = null;
  if (next !== 'library') arranger.release();
  route = next;
  Object.values(views).forEach((view) => { view.hidden = true; });
  document.body.classList.toggle('product-page', next !== 'workspace');
  $('site-footer').hidden = ['workspace', 'shared', 'login', 'signup'].includes(next);
  siteHeader.hidden = next === 'workspace' || next === 'login' || next === 'signup';
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('active', (link as HTMLElement).dataset.route === next);
  });

  if (next === 'workspace') {
    views.workspace.hidden = false;
    $('shared-tools').hidden = true;
    $('live-toggle').hidden = true;
    $('shared-star').hidden = true;
    paintSaved(liveSync.onlineId() ? syncStatus : null);
    const activeId = localStorage.getItem(ACTIVE_COLLECTION);
    if (id && (id !== activeId || fromShared)) {
      currentCollectionId = id;
      document.dispatchEvent(new CustomEvent('prepcove:open-workspace', { detail: { id } }));
    } else if (id) {
      currentCollectionId = id;
    }
    if (id && id === activeId && !fromShared) void markWorkspaceOpened(id).catch(() => undefined);
    document.title = `${collectionName.textContent || 'Workspace'} - PrepCove`;
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return;
  }

  if (['shared', 'discover', 'profile'].includes(next)) {
    await liveSync.flush();
    if (request !== sharingRequest) return;
  }

  if (next === 'library') {
    views.library.hidden = false;
    document.title = 'My Cove - PrepCove';
    await renderLibrary();
  } else if (next === 'settings') {
    views.settings.hidden = false;
    document.title = 'Settings - PrepCove';
    await renderSettings(landingSection);
    landingSection = 'appearance';
  } else if (next === 'login' || next === 'signup') {
    views.auth.hidden = false;
    renderAuth(next);
  } else if (next === 'privacy' || next === 'terms') {
    views.prose.hidden = false;
    renderProse(next);
  } else if (next === 'shared') {
    if (id) await renderShared(id, request);
  } else if (next === 'discover') {
    views.discover.hidden = false;
    document.title = 'Free chess opening repertoires - PrepCove';
    await renderDiscover();
  } else if (next === 'profile') {
    views.profile.hidden = false;
    await renderProfile(id ?? '', request);
  } else {
    views.home.hidden = false;
    document.title = 'PrepCove: free chess opening trainer for your own PGN files';
    renderHome();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openWorkspace(id = currentCollectionId): void {
  navigate('workspace', id || localStorage.getItem(ACTIVE_COLLECTION) || 'current');
}

function signInFor(action: () => void, signup = false, reason = ''): void {
  afterAuth = action;
  afterAuthReason = reason;
  afterAuthFrom = location.pathname + location.search;
  navigate(signup ? 'signup' : 'login');
}

let homeReady = false;
function renderHome(): void {
  if (homeReady) return;
  homeReady = true;
  mountHomeDemo($('home-demo'));
  const featured = $('home-featured');
  void sharing.request<{ collections: CollectionSummary[] }>('discover?').then(({ collections }) => {
    onlineCards(featured, [...collections].sort((a, b) => b.entries - a.entries).slice(0, 3), sharing.cardActions(account?.handle));
    featured.hidden = !collections.length;
  }).catch(() => undefined);
}

function lichessRow(): HTMLElement {
  const row = document.createElement('div');
  row.className = 'setting-row';
  const connected = Boolean(lichessToken());
  row.innerHTML = `<span><strong>Lichess</strong><small role="status">${connected ? 'Connected. The opening explorer is live.' : 'Connect to see how often each move is played. No permissions are asked for.'}</small></span>`;
  const note = row.querySelector('small')!;
  const button = sharedAction(connected ? 'Disconnect' : 'Connect Lichess', () => {
    button.disabled = true;
    if (!connected) {
      void flushLocalWorkspace().then(() => connectLichess()).catch((error: Error) => { note.textContent = error.message; button.disabled = false; });
      return;
    }
    void disconnectLichess().then((told) => {
      const fresh = lichessRow();
      row.replaceWith(fresh);
      if (!told) fresh.querySelector('small')!.textContent = 'Disconnected here, but Lichess could not be reached. You can also remove PrepCove in your Lichess security settings.';
    });
  });
  row.append(button);
  return row;
}

const discoverFilters = $<HTMLFormElement>('discover-filters');
const discoverSearch = discoverFilters.elements.namedItem('q') as HTMLInputElement;
let discoverTimer = 0;

async function leaning(): Promise<string> {
  const sides = (await listWorkspaces().catch(() => [])).map((workspace) => workspace.side).filter(Boolean);
  const black = sides.filter((side) => side === 'black').length;
  return sides.length < 2 || black * 2 === sides.length ? '' : black * 2 > sides.length ? 'black' : 'white';
}

async function renderDiscover(): Promise<void> {
  const run = ++discoverRequest;
  const status = $('discover-status');
  const grid = $('discover-grid');
  const words = discoverSearch.value.trim();
  const form = new FormData(discoverFilters);
  const side = form.get('side') as string || '';
  const sort = form.get('sort') as string || '';
  const tags = discoverTags.value();
  const filtered = Boolean(words || side || tags.length);
  (discoverFilters.elements.namedItem('sort') as HTMLSelectElement).options[0].text = words ? 'Best match' : 'Most popular';
  $('discover-clear').hidden = !filtered;
  const address = [words && 'q=' + encodeURIComponent(words), tags.length && 'tags=' + tags.join(',')].filter(Boolean).join('&');
  history.replaceState({}, '', '/discover' + (address ? '?' + address : ''));
  if (!grid.children.length) status.textContent = 'Loading public collections…';
  const query = new URLSearchParams({ q: words, side, sort, tags: tags.join(','), lean: await leaning() });
  const people = words.length >= 2
    ? apiRequest<{ people: Person[] }>('people?' + new URLSearchParams({ q: words })).catch(() => ({ people: [] as Person[] }))
    : Promise.resolve({ people: [] as Person[] });
  try {
    const [{ collections }, { people: found }] = await Promise.all([
      sharing.request<{ collections: CollectionSummary[] }>('discover?' + query), people]);
    if (run !== discoverRequest || route !== 'discover') return;
    const peopleSection = $('discover-people');
    peopleSection.hidden = !found.length;
    peopleSection.querySelector('.people-row')!.replaceChildren(...found.map(personCard));
    onlineCards(grid, collections, sharing.cardActions(account?.handle));
    status.textContent = collections.length ? `${collections.length.toLocaleString()} ${collections.length === 1 ? 'result' : 'results'}` : '';
    if (!collections.length) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      if (filtered) {
        const what = `${side ? `${side[0].toUpperCase()}${side.slice(1)} ` : ''}collections${words ? ` matching “${words}”` : ''}${tags.length ? ` with ${tags.length === 1 ? 'that tag' : 'those tags'}` : ''}`;
        empty.innerHTML = `<h2>No ${escapeHtml(what)}</h2><p>${words ? 'Try an opening, such as Sicilian, or its moves, such as 1. e4 c5. ' : ''}${side ? 'Any side shows both colours. ' : ''}${tags.length ? 'Try removing a tag.' : ''}</p><button class="btn" type="button">Clear search</button>`;
        empty.querySelector('button')!.addEventListener('click', clearDiscover);
      } else empty.innerHTML = `${coveCover(0, 'empty-cove')}<h2>No public collections yet</h2><p>Make one of yours public and it will appear here.</p>`;
      grid.append(empty);
    }
  } catch (error) { if (run === discoverRequest) status.textContent = sharing.errorText(error); }
}
function clearDiscover(): void {
  discoverFilters.reset();
  discoverTags.clear();
  void renderDiscover();
  discoverSearch.focus();
}
discoverFilters.addEventListener('submit', (event) => { event.preventDefault(); window.clearTimeout(discoverTimer); void renderDiscover(); });
discoverSearch.addEventListener('input', () => { window.clearTimeout(discoverTimer); discoverTimer = window.setTimeout(() => void renderDiscover(), 250); });
discoverFilters.addEventListener('change', (event) => { if (['side', 'sort'].includes((event.target as HTMLInputElement).name)) void renderDiscover(); });
$('discover-clear').addEventListener('click', clearDiscover);
const discoverTags = tagFilter(pathRoute().route === 'discover' ? (new URLSearchParams(location.search).get('tags') ?? '').split(',') : [], () => void renderDiscover());
discoverFilters.querySelector('.side-chips')!.after(discoverTags.button);
discoverFilters.append(discoverTags.panel);
discoverSearch.value = pathRoute().route === 'discover' ? new URLSearchParams(location.search).get('q') ?? '' : '';

async function apiRequest<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${API_URL}/${path}`, {
    credentials: 'include', cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.message || 'The account service is unavailable.'), { status: response.status });
  return data as T;
}

const joinDialog = document.createElement('dialog');
joinDialog.id = 'join-dialog';
joinDialog.className = 'sharing-dialog join-dialog';
joinDialog.setAttribute('aria-labelledby', 'join-title');
document.body.append(joinDialog);

function askToJoin(resume: () => void, why = { title: 'Join PrepCove', text: 'Create a free account to put collections online, work on them with others and add friends.' }): void {
  const header = document.createElement('header');
  header.className = 'sharing-dialog-head';
  header.innerHTML = `<h2 id="join-title">${escapeHtml(why.title)}</h2><button class="icon-btn" type="button" aria-label="Close"><svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.8 5.8 8.4 8.4M14.2 5.8l-8.4 8.4"/></svg></button>`;
  header.querySelector('button')!.addEventListener('click', () => joinDialog.close());
  const text = document.createElement('p');
  text.className = 'sharing-about';
  text.textContent = why.text;
  const message = document.createElement('p');
  message.className = 'sharing-status';
  message.setAttribute('role', 'status');
  const here = location.pathname + location.search + location.hash;
  const google = $<HTMLAnchorElement>('auth-google').cloneNode(true) as HTMLAnchorElement;
  google.removeAttribute('id');
  google.href = `${API_URL}/auth/google/start?next=${encodeURIComponent(here)}`;
  providers ??= apiRequest<{ google: boolean; lichess: boolean; recovery?: boolean }>('auth/providers').catch(() => ({ google: false, lichess: true }));
  google.addEventListener('click', async (event) => {
    if ((await providers!).google) return;
    event.preventDefault();
    message.textContent = 'Google sign-in is not set up on this server yet. Use Lichess or email.';
  });
  const lichess = $<HTMLButtonElement>('auth-lichess').cloneNode(true) as HTMLButtonElement;
  lichess.removeAttribute('id');
  lichess.disabled = false;
  lichess.addEventListener('click', () => {
    lichess.disabled = true;
    void flushLocalWorkspace().then(() => signInWithLichess(here)).catch((error: Error) => { message.textContent = error.message; lichess.disabled = false; });
  });
  const email = sharedAction('Continue with email', () => { joinDialog.close(); signInFor(resume, true); });
  email.classList.add('primary', 'large');
  const choices = document.createElement('div');
  choices.className = 'auth-providers';
  choices.append(google, lichess, email);
  const login = document.createElement('p');
  login.className = 'auth-switch';
  login.innerHTML = 'Already have an account? <a href="/login">Log in</a>';
  login.querySelector('a')!.addEventListener('click', (event) => { event.preventDefault(); joinDialog.close(); signInFor(resume); });
  joinDialog.replaceChildren(header, text, choices, message, login);
  if (!joinDialog.open) joinDialog.showModal();
}

const profileContext: ProfileContext = {
  api: apiRequest,
  signedIn: () => Boolean(account),
  signIn: (resume, why) => askToJoin(resume, why),
  editProfile: () => { landingSection = 'profile'; navigate('settings'); },
  cards: () => sharing.cardActions(account?.handle),
  saved: (profile) => {
    if (!account) return;
    account = { ...account, name: profile.name, handle: profile.handle, avatar: profile.avatar };
    updateAccountUI();
    if (route === 'settings') navigate('profile', profile.handle);
  },
};

async function renderProfile(handle: string, run: number): Promise<void> {
  await accountReady;
  if (run !== sharingRequest) return;
  if (!handle) {
    if (account?.handle) navigate('profile', account.handle, true);
    else { navigate(currentCollectionId ? 'library' : 'home', undefined, true); askToJoin(() => navigate('profile'), { title: 'Make your profile', text: 'Add a photo, your ratings and chess accounts, share your collections and find friends. It is free.' }); }
    return;
  }
  document.title = 'Profile - PrepCove';
  const name = await renderProfilePage(views.profile, handle, profileContext, () => run === sharingRequest);
  if (name && run === sharingRequest) document.title = `${name} - PrepCove`;
}

function personCard(person: Person): HTMLElement {
  const card = document.createElement('a');
  card.className = 'person-card';
  card.href = profileUrl(person.handle);
  card.dataset.route = 'profile';
  const text = document.createElement('span');
  text.innerHTML = `<strong>${escapeHtml(person.name)}</strong><small>@${escapeHtml(person.handle)}${person.location ? ` · ${escapeHtml(person.location)}` : ''}</small>`;
  card.append(avatarOf(person, 40), text);
  return card;
}

function sharedAction(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'btn';
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

async function renderShared(id: string, run: number): Promise<void> {
  const status = $('shared-status');
  const actions = $('shared-status-actions');
  const anchor = new URLSearchParams(location.hash.slice(1));
  views.shared.hidden = false;
  status.textContent = 'Opening collection…';
  actions.replaceChildren();
  document.title = 'Shared collection - PrepCove';
  try {
    await accountReady;
    if (run !== sharingRequest) return;
    const invite = anchor.get('invite');
    if (invite) {
      const back = location.pathname + location.hash;
      const resume = () => { history.replaceState({}, '', back); void renderRoute(); };
      if (!account) {
        status.textContent = 'You were invited to edit this collection. Log in or create an account to join.';
        actions.append(sharedAction('Join', () => askToJoin(resume, { title: 'Join this collection', text: 'Create a free account or log in to edit it together with the owner.' })));
        askToJoin(resume, { title: 'Join this collection', text: 'Create a free account or log in to edit it together with the owner.' });
        return;
      }
      await sharing.request(id + '/join', { invite });
      history.replaceState({}, '', location.pathname);
      window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: 'You joined. Your edits and theirs now appear for everyone.' }));
    }
    const shared = await sharing.request<SharedCollection>(id);
    if (run !== sharingRequest) return;
    if (shared.canEdit) {
      const local = await editableCopy(shared);
      if (run !== sharingRequest) return;
      navigate('workspace', local, true);
      return;
    }
    const entry = Number(anchor.get('entry'));
    const path = anchor.get('move') ?? '';
    const position = Number.isInteger(entry) && entry >= 0 && path.length <= 2048 &&
      /^(?:\d{1,5}(?:\.\d{1,5})*)?$/.test(path) ? { entry, path } : { entry: 0, path: '' };
    await displaySharedSnapshot(shared.snapshot, position);
    if (run !== sharingRequest) return;
    activeShared = shared;
    collectionName.textContent = shared.collection.title;
    const tools = $('shared-tools');
    tools.textContent = shared.canComment ? 'Feedback' : 'Details';
    tools.hidden = false;
    paintStar(shared);
    $('workspace-save-state').textContent = '';
    views.shared.hidden = true;
    views.workspace.hidden = false;
    siteHeader.hidden = true;
    document.body.classList.remove('product-page');
    document.title = `${shared.collection.title} - PrepCove`;
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    if (shared.collection.live) void keepTogether(shared, run);
    void followEdits(shared, run);
  } catch (error) {
    if (run !== sharingRequest) return;
    status.textContent = sharing.errorText(error);
    if (!account) {
      const returnUrl = location.pathname + location.hash;
      actions.append(sharedAction('Log in to check access', () => signInFor(() => {
        history.replaceState({}, '', returnUrl);
        void renderRoute();
      })));
    }
  }
}

function paintStar(shared: SharedCollection): void {
  const star = $<HTMLButtonElement>('shared-star');
  const { collection } = shared;
  star.hidden = Boolean(shared.owner) || !(collection.visibility === 'public' || collection.visibility === 'unlisted');
  if (star.hidden) return;
  star.setAttribute('aria-pressed', String(Boolean(shared.saved)));
  star.querySelector('span')!.textContent = collection.favourites ? collection.favourites.toLocaleString() : '';
  const label = shared.saved ? 'Remove from favourites' : 'Add to favourites';
  star.setAttribute('aria-label', label);
  star.title = label;
  star.onclick = async () => {
    star.disabled = true;
    try {
      collection.saved = Boolean(shared.saved);
      const saved = await sharing.cardActions(account?.handle).favourite!(collection);
      if (saved !== undefined) shared.saved = saved;
      paintStar(shared);
    } finally { star.disabled = false; }
  };
}

async function followEdits(shared: SharedCollection, run: number): Promise<void> {
  const here = () => run === sharingRequest;
  let revision = shared.collection.revision, failures = 0;
  while (here()) {
    try {
      const asked = Date.now();
      const news = await sharing.request<CollectionChanges>(`${shared.collection.id}/changes?since=${revision}&wait=1`);
      failures = 0;
      if (!here()) return;
      if (!(typeof news.revision === 'number' && news.revision > revision)) {
        if (Date.now() - asked < 1000) await new Promise((resolve) => setTimeout(resolve, 5000));
        continue;
      }
      const fresh = await sharing.request<SharedCollection>(shared.collection.id);
      if (!here()) return;
      const at = currentSharedPosition();
      const uid = shared.snapshot.chapters[at.entry]?.uid;
      const entry = Math.max(0, fresh.snapshot.chapters.findIndex((chapter) => chapter.uid === uid));
      Object.assign(shared, fresh);
      revision = fresh.collection.revision;
      await displaySharedSnapshot(fresh.snapshot, { entry, path: at.path });
      collectionName.textContent = fresh.collection.title;
    } catch (error) {
      if (!here()) return;
      if ((error as { status?: number }).status === 404) { void renderRoute(); return; }
      await new Promise((resolve) => setTimeout(resolve, Math.min(30000, 2000 * ++failures)));
    }
  }
}

async function keepTogether(shared: SharedCollection, run: number): Promise<void> {
  const { id, revision } = shared.collection;
  const here = () => run === sharingRequest;
  const toggle = $('live-toggle');
  let following = true;
  let latest: LiveState | null = null;
  const paint = () => {
    toggle.hidden = false;
    toggle.querySelectorAll<HTMLButtonElement>('button').forEach((button) => button.setAttribute('aria-pressed', String((button.dataset.follow === 'true') === following)));
    toggle.title = following ? 'Your board follows the shared position, live.' : 'You are looking around by yourself. Choose Follow live to rejoin.';
  };
  const lead = () => { driveLive(following && shared.canComment ? send : null); };
  let sending = false, again = false;
  async function send(): Promise<void> {
    if (sending) { again = true; return; }
    sending = true;
    do {
      again = false;
      const state = liveState();
      if (!state || !here()) break;
      latest = state;
      try { await sharing.request(id + '/live', { ...state, revision, by: sharing.viewerId }); } catch {}
      await new Promise((resolve) => setTimeout(resolve, 80));
    } while (again);
    sending = false;
  }
  toggle.onclick = (event) => {
    const chosen = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-follow]');
    if (!chosen || (chosen.dataset.follow === 'true') === following) return;
    following = !following;
    paint();
    if (following && latest) followLive(latest);
    lead();
  };
  paint();
  let seq = -1, led = false;
  while (here()) {
    try {
      const news = await sharing.request<{ live: boolean; revision: number; seq: number; state: LiveState | null; by: string }>(id + '/live?since=' + seq);
      if (!here()) return;
      if (!news.live) break;
      if (news.seq !== seq && news.state && (!led || news.by !== sharing.viewerId) && !again) {
        latest = news.state;
        if (following) followLive(news.state);
      }
      seq = news.seq;
    } catch (error) {
      if (!here()) return;
      if ((error as { status?: number }).status === 404) { void renderRoute(); return; }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    if (!led) { led = true; lead(); }
  }
  toggle.hidden = true;
  driveLive(null);
}

const quickDialog = $<HTMLDialogElement>('quick-start-dialog');
const quickForm = $<HTMLFormElement>('quick-start-form');
const quickTitle = quickForm.elements.namedItem('title') as HTMLInputElement;
const quickFile = quickForm.elements.namedItem('files') as HTMLInputElement;
const quickPgn = quickForm.elements.namedItem('pgn') as HTMLTextAreaElement;
const quickStatus = $('quick-start-status');
const quickCancel = $('quick-start-close');
let droppedFiles: File[] = [];
let quickBusy = false;

function openQuickStart(files: File[] = []): void {
  if (quickBusy) return;
  if (!quickDialog.open) {
    quickForm.reset();
    droppedFiles = [];
    resetLichessImport();
    resetAdvanced();
    quickDialog.showModal();
    quickTitle.focus();
  }
  quickStatus.textContent = '';
  if (files.length) droppedFiles = files;
  paintQuickStart();
  inferAdvanced();
}

function paintQuickStart(): void {
  const files = droppedFiles;
  $('quick-start-files').textContent = files.length > 3 ? `${files.length} files` : files.map((file) => file.name).join(', ');
  quickForm.querySelector('.drop-zone')!.classList.toggle('has-files', files.length > 0);
  const fromLichess = lichessMode;
  quickForm.querySelector<HTMLElement>('.quick-paste')!.hidden = files.length > 0 || fromLichess;
  quickForm.querySelector<HTMLElement>('.drop-zone')!.hidden = fromLichess;
  quickForm.querySelector<HTMLElement>('.quick-drop-label')!.hidden = fromLichess;
  lichessDetails.hidden = !fromLichess;
  lichessSwitch.hidden = files.length > 0 && !fromLichess;
  lichessSwitch.textContent = fromLichess ? 'Use a PGN file instead' : 'Import from Lichess';
  advancedSwitch.hidden = fromLichess;
  advancedPanel.hidden = fromLichess || !advancedOpen;
  quickClear.hidden = !files.length || fromLichess;
  const submit = quickForm.querySelector<HTMLButtonElement>('[type=submit]')!;
  if (fromLichess) {
    const chosen = chosenStudies();
    quickTitle.closest('label')!.hidden = chosen.length > 1;
    quickTitle.placeholder = chosen[0]?.name || 'Untitled collection';
    submit.textContent = chosen.length > 1 ? `Import ${chosen.length} studies` : 'Import study';
    return;
  }
  quickTitle.closest('label')!.hidden = false;
  submit.textContent = 'Create collection';
  quickTitle.placeholder = files[0]?.name.replace(/\.pgn$/i, '') || 'Untitled collection';
}

const quickClear = $('quick-start-clear');
quickClear.addEventListener('click', () => { droppedFiles = []; quickFile.value = ''; paintQuickStart(); inferAdvanced(); });
$('quick-start-close').addEventListener('click', () => { if (!quickBusy) quickDialog.close(); });
{
  const zone = quickForm.querySelector<HTMLElement>('.drop-zone')!;
  zone.addEventListener('dragover', (event) => { event.preventDefault(); event.stopPropagation(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault(); event.stopPropagation();
    zone.classList.remove('over');
    const files = [...event.dataTransfer?.files ?? []];
    if (files.length) openQuickStart(files);
  });
}
quickPgn.addEventListener('input', () => { paintQuickStart(); inferAdvanced(); });
quickDialog.addEventListener('cancel', (event) => { if (quickBusy) event.preventDefault(); });
quickDialog.addEventListener('close', () => { droppedFiles = []; quickForm.reset(); });
quickFile.addEventListener('change', () => {
  if (quickFile.files?.length) openQuickStart([...quickFile.files]);
});

const advancedPanel = $('quick-advanced');
const advancedSwitch = $<HTMLButtonElement>('quick-advanced-switch');
let advancedOpen = false;
let advanced: {
  value: () => { side?: 'white' | 'black'; tags: string[]; openings: string[]; visibility: CollectionVisibility };
  inferred: (side: 'white' | 'black' | undefined, openings: string[]) => void;
} | null = null;
let inferTimer = 0, inferRun = 0;

function inferAdvanced(): void {
  window.clearTimeout(inferTimer);
  if (!advanced) return;
  const run = ++inferRun;
  inferTimer = window.setTimeout(async () => {
    const files = droppedFiles.length ? await Promise.all(droppedFiles.map(async (file) => new Uint8Array(await file.arrayBuffer())))
      : quickPgn.value.trim() ? [new TextEncoder().encode(quickPgn.value)] : [];
    const index = files.length ? await readPgn(files).catch(() => undefined) : undefined;
    if (run === inferRun) advanced?.inferred(sideOf(index), suggestedOpenings(index));
  }, droppedFiles.length ? 0 : 350);
}

function resetAdvanced(): void {
  advancedOpen = false;
  advanced = null;
  advancedPanel.replaceChildren();
  advancedSwitch.setAttribute('aria-expanded', 'false');
  advancedSwitch.textContent = 'Advanced settings';
}

function buildAdvanced(): void {
  const part = (label: string, control: HTMLElement) => {
    const wrap = document.createElement('div');
    wrap.className = 'quick-advanced-part';
    const title = document.createElement('span');
    title.className = 'quick-advanced-label';
    title.textContent = label;
    wrap.append(title, control);
    return wrap;
  };
  const side = document.createElement('select');
  side.setAttribute('aria-label', 'Board side');
  for (const [value, label] of [['', 'Not set'], ['white', 'White'], ['black', 'Black']]) side.add(new Option(label, value));
  let sideChosen = false, sideGuess = '';
  side.addEventListener('change', () => { sideChosen = true; });
  const tagging = tagEditor({}, Promise.resolve([]));
  const [visibility, who] = accessChoice('private');
  advancedPanel.replaceChildren(part('Board side', side), part('Tags', tagging.element), part('Who can open it', who));
  advanced = {
    value: () => ({ side: (side.value || undefined) as 'white' | 'black' | undefined, ...tagging.value(), visibility: visibility() }),
    inferred: (guess, openings) => {
      if (!sideChosen && side.value === sideGuess) side.value = sideGuess = guess ?? '';
      tagging.suggest(openings);
    },
  };
  inferAdvanced();
}

advancedSwitch.addEventListener('click', () => {
  advancedOpen = !advancedOpen;
  if (advancedOpen && !advanced) buildAdvanced();
  advancedSwitch.setAttribute('aria-expanded', String(advancedOpen));
  advancedSwitch.textContent = advancedOpen ? 'Hide advanced settings' : 'Advanced settings';
  paintQuickStart();
  if (advancedOpen) advancedPanel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

const lichessDetails = $('quick-lichess');
const lichessSwitch = $<HTMLButtonElement>('quick-lichess-switch');
let lichessMode = false;
const lichessQuery = $<HTMLInputElement>('lichess-query');
const lichessFind = $<HTMLButtonElement>('lichess-find');
const lichessHint = $('lichess-hint');
const lichessResults = $('lichess-results');
const lichessList = $('lichess-studies');
const lichessAll = $<HTMLInputElement>('lichess-all');
const lichessPrivate = $<HTMLButtonElement>('lichess-private');
const LICHESS_HINT = 'Each study becomes a collection, and its chapters become entries.';
const STUDIES_RETURN = 'prepcove-lichess-studies';
let foundStudies: LichessStudy[] = [];
const studyText = new Map<string, string>();
let lichessOwner: string | null | undefined;
let lichessSearch = 0;

function resetLichessImport(): void {
  lichessMode = false;
  foundStudies = [];
  studyText.clear();
  lichessList.replaceChildren();
  lichessResults.hidden = true;
  lichessPrivate.hidden = true;
  lichessHint.textContent = LICHESS_HINT;
}

const chosenStudies = (): LichessStudy[] => foundStudies.filter((study) =>
  lichessList.querySelector<HTMLInputElement>(`input[value="${study.id}"]`)?.checked);

function paintStudies(): void {
  lichessList.replaceChildren(...foundStudies.map((study) => {
    const item = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'sharing-check';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.value = study.id; box.checked = foundStudies.length === 1;
    const name = document.createElement('span');
    name.textContent = study.name;
    label.append(box, name);
    if (study.updatedAt) {
      const when = document.createElement('small');
      when.textContent = new Date(study.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      label.append(when);
    }
    item.append(label);
    return item;
  }));
  $('lichess-all-row').hidden = foundStudies.length < 2;
  lichessAll.checked = foundStudies.length === 1;
  lichessResults.hidden = !foundStudies.length;
  paintQuickStart();
}

async function findStudies(): Promise<void> {
  const query = readStudyQuery(lichessQuery.value);
  if (!query) { lichessHint.textContent = 'Paste a Lichess study link, or type a Lichess username.'; return; }
  const search = ++lichessSearch;
  lichessFind.disabled = true;
  lichessHint.textContent = 'Asking Lichess…';
  try {
    if (lichessOwner === undefined) lichessOwner = await lichessUsername();
    let studies: LichessStudy[];
    if ('study' in query) {
      const pgn = studyText.get(query.study) ?? await studyPgn(query.study);
      studyText.set(query.study, pgn);
      studies = [{ id: query.study, name: studyNameOf(pgn) || 'Lichess study' }];
    } else studies = await listStudies(query.user);
    if (search !== lichessSearch) return;
    foundStudies = studies;
    const own = 'user' in query && lichessOwner?.toLowerCase() === query.user.toLowerCase();
    lichessPrivate.hidden = !('user' in query) || lichessCan('study:read') || Boolean(lichessOwner && !own);
    lichessHint.textContent = !studies.length
      ? `${'user' in query ? query.user : 'This player'} has no ${own && lichessCan('study:read') ? '' : 'public '}studies on Lichess.`
      : 'user' in query ? `Choose the studies to bring in. ${LICHESS_HINT}` : LICHESS_HINT;
    paintStudies();
  } catch (error) {
    if (search !== lichessSearch) return;
    foundStudies = []; paintStudies();
    lichessHint.textContent = (error as Error).message;
    lichessPrivate.hidden = !('study' in query) || lichessCan('study:read');
  } finally { if (search === lichessSearch) lichessFind.disabled = false; }
}

function setLichessMode(on: boolean): void {
  lichessMode = on;
  quickStatus.textContent = '';
  paintQuickStart();
  if (!on) return;
  lichessQuery.focus();
  if (!lichessQuery.value && lichessToken()) {
    void (async () => {
      lichessOwner ??= await lichessUsername();
      if (lichessOwner && !lichessQuery.value && lichessMode) { lichessQuery.value = lichessOwner; void findStudies(); }
    })();
  }
}
lichessSwitch.addEventListener('click', () => setLichessMode(!lichessMode));
lichessFind.addEventListener('click', () => void findStudies());
lichessQuery.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); void findStudies(); }
});
lichessList.addEventListener('change', () => {
  const boxes = [...lichessList.querySelectorAll<HTMLInputElement>('input')];
  lichessAll.checked = boxes.every((box) => box.checked);
  lichessAll.indeterminate = !lichessAll.checked && boxes.some((box) => box.checked);
  paintQuickStart();
});
lichessAll.addEventListener('change', () => {
  lichessList.querySelectorAll<HTMLInputElement>('input').forEach((box) => { box.checked = lichessAll.checked; });
  lichessAll.indeterminate = false;
  paintQuickStart();
});
lichessPrivate.addEventListener('click', () => {
  lichessPrivate.disabled = true;
  sessionStorage.setItem(STUDIES_RETURN, lichessQuery.value.trim());
  void flushLocalWorkspace().then(() => connectLichess('study:read')).catch((error: Error) => {
    sessionStorage.removeItem(STUDIES_RETURN);
    lichessHint.textContent = error.message;
    lichessPrivate.disabled = false;
  });
});

async function importStudies(): Promise<void> {
  const chosen = chosenStudies();
  if (!chosen.length) { quickStatus.textContent = foundStudies.length ? 'Choose at least one study.' : 'Find a study first.'; return; }
  quickBusy = true;
  const initialRoute = route;
  const submit = quickForm.querySelector<HTMLButtonElement>('[type=submit]')!;
  submit.disabled = true; lichessFind.disabled = true;
  quickCancel.setAttribute('disabled', '');
  const made: string[] = [];
  let skipped = 0;
  const empty: string[] = [];
  try {
    for (const [n, study] of chosen.entries()) {
      quickStatus.textContent = chosen.length > 1 ? `Bringing in ${n + 1} of ${chosen.length}: ${study.name}…` : 'Bringing in the study…';
      const pgn = studyText.get(study.id) ?? await studyPgn(study.id);
      const data = new TextEncoder().encode(pgn);
      const games = scanGames(data);
      const playable = games.filter((game) => isPlayableVariant(game.headers));
      skipped += games.length - playable.length;
      if (!playable.length) { empty.push(studyNameOf(pgn) || study.name); continue; }
      const now = Date.now();
      const sourceId = crypto.randomUUID();
      const name = (chosen.length === 1 && quickTitle.value.trim()) || studyNameOf(pgn) || study.name;
      const workspace: StoredWorkspace = {
        id: crypto.randomUUID(), name: name.slice(0, 160),
        chapters: playable.map((game) => {
          const chapter = game.headers.ChapterName?.trim();
          return { title: chapter || game.title, subtitle: chapter ? '' : game.subtitle, group: '', sourceId, entryIndex: game.index };
        }),
        currentIndex: 0, groups: [], createdAt: now, updatedAt: now, pinned: false,
      };
      workspace.coverColour = coverIndex(workspace);
      await storeImportedCollection(workspace, [{ id: sourceId, name: `${name}.pgn`, size: data.byteLength, addedAt: now, data: data.buffer as ArrayBuffer }]);
      made.push(workspace.id);
    }
    if (!made.length) throw new Error(empty.length ? `${chosen.length === 1 ? 'That study has' : 'Those studies have'} only chess variants PrepCove cannot show, such as crazyhouse.` : 'Nothing was brought in.');
    localStorage.setItem(RETURNING_DEVICE, '1');
    quickDialog.close();
    const notes = empty.length
      ? `Left out ${empty.map((name) => `“${name}”`).join(', ')}: only chess variants PrepCove cannot show.`
      : skipped ? `${skipped} chapter${skipped === 1 ? '' : 's'} in other chess variants ${skipped === 1 ? 'was' : 'were'} left out.` : '';
    if (made.length === 1) { if (initialRoute === route) openWorkspace(made[0]); }
    else if (route === 'library') void renderRoute(); else navigate('library');
    const done = made.length === 1 ? 'Study imported from Lichess.' : `${made.length} studies imported from Lichess. Each is its own collection.`;
    window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: notes ? `${done} ${notes}` : done }));
  } catch (error) { quickStatus.textContent = (error as Error).message; }
  finally {
    quickBusy = false;
    submit.disabled = false; lichessFind.disabled = false;
    quickCancel.removeAttribute('disabled');
  }
}

quickForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (quickBusy) return;
  if (lichessMode) { await importStudies(); return; }
  quickBusy = true;
  const initialRoute = route;
  const submit = quickForm.querySelector<HTMLButtonElement>('[type=submit]')!;
  submit.disabled = true;
  quickCancel.setAttribute('disabled', '');
  const title = quickTitle.value.trim();
  const files = [...droppedFiles];
  if (files.length) quickStatus.textContent = 'Reading PGN…';
  const sources: (StoredSourceMeta & { data: ArrayBuffer })[] = [];
  const chapters: StoredChapter[] = [];
  let eventTitle = '';
  const now = Date.now();
  try {
    const pasted = quickPgn.value.trim();
    const inputs = files.length ? files : pasted ? [new File([pasted], 'Pasted PGN.pgn')] : [];
    for (const file of inputs) {
      const data = await file.arrayBuffer();
      const bytes = new Uint8Array(data);
      const header = new TextDecoder().decode(bytes.subarray(0, 4096)).replace(/^\uFEFF/, '');
      const games = scanGames(bytes);
      if (!games.length) throw new Error(`“${file.name}” has no PGN in it.`);
      if (games.length === 1 && !games[0].hasSetup && !/^\s*\[\s*Event\s+"/i.test(header) &&
          parseGame(bytes, games[0]).tree.size <= 1) {
        throw new Error(`No chess moves found in “${file.name}”.`);
      }
      const id = crypto.randomUUID();
      sources.push({ id, name: file.name, size: data.byteLength, addedAt: now, data });
      if (!eventTitle) eventTitle = games[0]?.headers.Event?.trim() ?? '';
      for (const game of games) chapters.push({ title: game.title, subtitle: game.subtitle, group: '', sourceId: id, entryIndex: game.index });
    }
    const fallback = files.length ? files[0].name.replace(/\.pgn$/i, '') : (eventTitle === '?' ? '' : eventTitle);
    const workspace: StoredWorkspace = {
      id: crypto.randomUUID(), name: (title || fallback || 'Untitled collection').slice(0, 160),
      chapters, currentIndex: 0, groups: [],
      createdAt: now, updatedAt: now, pinned: false,
    };
    workspace.coverColour = coverIndex(workspace);
    const extra = advanced?.value();
    if (extra?.side) workspace.side = extra.side;
    if (extra?.tags.length) workspace.tags = extra.tags;
    if (extra?.openings.length) workspace.openings = extra.openings;
    await storeImportedCollection(workspace, sources);
    localStorage.setItem(RETURNING_DEVICE, '1');
    quickDialog.close();
    if (extra && extra.visibility !== 'private') void openVisibility(workspace.id, extra.visibility);
    else if (initialRoute === route) openWorkspace(workspace.id);
  } catch (error) { quickStatus.textContent = sharing.errorText(error); }
  finally {
    quickBusy = false;
    submit.disabled = false;
    quickCancel.removeAttribute('disabled');
  }
});

function relativeTime(timestamp?: number): string {
  if (!timestamp) return 'New';
  const days = Math.floor((Date.now() - timestamp) / 86_400_000);
  if (days <= 0) return 'Opened today';
  if (days === 1) return 'Opened yesterday';
  if (days < 30) return `Opened ${days} days ago`;
  return `Opened ${new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

function creationDate(workspace: StoredWorkspace): string {
  const timestamp = workspace.createdAt ?? workspace.updatedAt;
  return timestamp
    ? `Created ${new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : 'Creation date unavailable';
}

let libraryOrder: string[] = [];

function savedOrder(): string[] {
  try { return JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as string[]; } catch { return []; }
}

async function arrangeLibrary(order: string[]): Promise<void> {
  localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  localStorage.setItem(SORT_KEY, librarySort.value = 'custom');
  await renderLibrary();
}

async function duplicateWorkspace(id: string): Promise<string | null> {
  const original = (await listWorkspaces()).find((item) => item.id === id);
  if (!original) return null;
  const copy = crypto.randomUUID();
  const now = Date.now();
  await storeWorkspace({ ...original, id: copy, name: `${original.name || 'Untitled collection'} copy`, createdAt: now, updatedAt: now, pinned: false, online: undefined });
  return copy;
}

const arranger = createArranger({
  grid: libraryGrid, bar: $('library-clip'),
  active: () => route === 'library' && !document.querySelector('dialog[open], .product-popover'),
  move: async (id, target, after) => {
    if (id === target || !libraryOrder.includes(id)) return;
    await arrangeLibrary(placeBeside(libraryOrder, id, target, after));
  },
  copy: async (id, target) => {
    const copy = await duplicateWorkspace(id);
    if (copy) await arrangeLibrary(placeBeside(libraryOrder, copy, target, true));
    else arranger.release();
  },
});

async function togglePinned(workspace: StoredWorkspace): Promise<void> {
  await storeWorkspace({ ...workspace, pinned: !workspace.pinned });
  await renderLibrary();
}

function coverIndex(workspace: StoredWorkspace): number {
  if (Number.isInteger(workspace.coverColour)) return Math.max(0, Math.min(COVER_COUNT - 1, workspace.coverColour!));
  return [...`${workspace.id}${workspace.name ?? ''}`].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 6;
}

function collectionCard(workspace: StoredWorkspace): HTMLElement {
  const card = document.createElement('article');
  card.className = 'collection-card';
  card.dataset.search = (workspace.name ?? '').toLowerCase();
  card.dataset.id = workspace.id;
  card.dataset.name = workspace.name || 'Untitled collection';
  card.dataset.pinned = String(Boolean(workspace.pinned));
  const title = workspace.name || 'Untitled collection';
  card.title = [title, `${creationDate(workspace)} · ${relativeTime(workspace.openedAt)}`,
    `${workspace.chapters.length.toLocaleString()} ${workspace.chapters.length === 1 ? 'entry' : 'entries'}`,
    workspace.attribution ? `From ${workspace.attribution.title} by ${workspace.attribution.author} · rev. ${workspace.attribution.revision}` : ''].filter(Boolean).join('\n');
  card.innerHTML = `
    <button class="collection-card-main" type="button" aria-label="Open ${escapeHtml(title)}">
      ${coveCover(coverIndex(workspace))}
      <span class="collection-copy"><strong>${escapeHtml(title)}</strong><small class="card-facts"></small></span>
    </button>
    <div class="collection-card-foot"><span class="card-tag-line"></span><span class="card-grip" aria-hidden="true" title="Drag to reorder">⠿</span><button class="card-pin${workspace.pinned ? ' active' : ''}" type="button" aria-pressed="${Boolean(workspace.pinned)}" aria-label="${workspace.pinned ? 'Unpin' : 'Pin'} ${escapeHtml(title)}" title="${workspace.pinned ? 'Pinned to the top' : 'Pin to the top'}">${icon('M7 3h6l-.8 4 2.8 3v1H5v-1l2.8-3L7 3Zm3 8v6')}</button><button class="card-menu" type="button" aria-label="Options for ${escapeHtml(title)}">${icon('M4.5 10h.01M10 10h.01M15.5 10h.01')}</button></div>`;
  fillCard(card, workspace);
  card.querySelector('.collection-card-main')!.addEventListener('click', () => openWorkspace(workspace.id));
  card.querySelector('.card-pin')!.addEventListener('click', () => void togglePinned(workspace));
  card.querySelector('.card-menu')!.addEventListener('click', (event) => openCardMenu(event.currentTarget as HTMLElement, workspace));
  return card;
}

const CARD_FACTS = 'prepcove-card-facts';
type CardFacts = Record<string, { stamp: string; lines: number; side?: CardSide }>;
function cardFacts(): CardFacts {
  try { return JSON.parse(localStorage.getItem(CARD_FACTS) ?? '{}') as CardFacts; } catch { return {}; }
}
const factsStamp = (workspace: StoredWorkspace): string =>
  [workspace.updatedAt, workspace.chapters.length, workspace.chapters.reduce((sum, chapter) => sum + (chapter.pgn?.length ?? 0), 0)].join();

function sortedDate(workspace: StoredWorkspace): string {
  const sort = librarySort.value;
  if (sort === 'recent') return relativeTime(workspace.openedAt);
  if (sort === 'newest' || sort === 'oldest') {
    const timestamp = workspace.createdAt ?? workspace.updatedAt;
    if (!timestamp) return '';
    const date = new Date(timestamp);
    return `Created ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}`;
  }
  return '';
}

function fillCard(card: HTMLElement, workspace: StoredWorkspace): void {
  const facts = card.querySelector<HTMLElement>('.card-facts')!;
  const tagLine = card.querySelector<HTMLElement>('.card-tag-line')!;
  const chapterSides = new Set(workspace.chapters.map((chapter) => chapter.side).filter(Boolean));
  const known: CardSide = chapterSides.size > 1 ? 'both' : workspace.side ?? [...chapterSides][0];
  const stamp = factsStamp(workspace);
  const saved = cardFacts()[workspace.id];
  const fresh = saved?.stamp === stamp ? saved : undefined;
  const paint = (lines: number | undefined, side: CardSide) => {
    const empty = !workspace.chapters.length || lines === 0;
    facts.textContent = factsText(side, empty ? 0 : lines, empty ? 'No moves yet' : '', sortedDate(workspace));
  };
  paint(fresh?.lines, known ?? fresh?.side);
  const tags = cardTagLine(workspace.tags, workspace.openings);
  if (tags) tagLine.replaceWith(tags);
  if (!workspace.chapters.length || fresh) return;
  void readCollection(workspace).then((index) => {
    if (!index) return;
    const { white = 0, black = 0 } = index.sides ?? {};
    const voted = white + black;
    const guessed: CardSide = voted ? (white >= voted * .7 ? 'white' : black >= voted * .7 ? 'black' : 'both') : undefined;
    const all = cardFacts();
    all[workspace.id] = { stamp, lines: index.lines ?? 0, ...(guessed ? { side: guessed } : {}) };
    localStorage.setItem(CARD_FACTS, JSON.stringify(all));
    if (card.isConnected) paint(index.lines ?? 0, known ?? guessed);
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

function openCardMenu(anchor: HTMLElement, workspace: StoredWorkspace): void {
  document.querySelector('.product-popover')?.remove();
  const popover = document.createElement('div');
  popover.className = 'product-popover';
  popover.innerHTML = `
    <button data-action="open">${icon('M4 10h12M11 5l5 5-5 5')}Open</button>
    <button data-action="share">${icon('M10 13V3M6 7l4-4 4 4M4 12v5h12v-5')}Visibility</button>
    <button data-action="settings">${icon('M9 2.4h2l.5 2 1.5.6 1.8-1 1.4 1.4-1 1.8.6 1.5 2 .5v2l-2 .5-.6 1.5 1 1.8-1.4 1.4-1.8-1-1.5.6-.5 2H9l-.5-2-1.5-.6-1.8 1-1.4-1.4 1-1.8-.6-1.5-2-.5v-2l2-.5.6-1.5-1-1.8L5.2 4l1.8 1 1.5-.6.5-2ZM12.7 10a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0Z')}Collection settings</button>
    <button data-action="pin">${icon('M7 3h6l-.8 4 2.8 3v1H5v-1l2.8-3L7 3Zm3 8v6')}${workspace.pinned ? 'Unpin' : 'Pin to top'}</button>
    <button data-action="cover">${icon('M10 2.8a7.2 7.2 0 0 0 0 14.4c1 0 1.6-.7 1.6-1.5 0-.4-.2-.8-.4-1-.3-.3-.4-.6-.4-1 0-.8.7-1.4 1.5-1.4h1.3a3.6 3.6 0 0 0 3.6-3.6c0-3.2-3.2-5.9-7.2-5.9Z')}Choose cover colour</button>
    <button data-action="duplicate">${icon('M7 6V4h8a1 1 0 0 1 1 1v8h-2M5 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z')}Duplicate</button>
    <button data-action="cut">${icon('M7 13.5 14.5 4M13 13.5 5.5 4M5.5 16.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM14.5 16.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8Z')}Cut<kbd>Ctrl X</kbd></button>
    <button data-action="copy">${icon('M8 8h8v8H8zM12 8V4H4v8h4')}Copy<kbd>Ctrl C</kbd></button>
    ${arranger.holding() ? `<button data-action="paste">${icon('M7 4H5v13h10V4h-2M7 2.8h6v3H7z')}Paste after<kbd>Ctrl V</kbd></button>` : ''}
    <button data-action="export">${icon('M10 3v9M6.5 8.5 10 12l3.5-3.5M4 16h12')}Export PGN</button>
    <hr><button class="danger" data-action="delete">${icon('M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6')}Move to Trash</button>`;
  document.body.appendChild(popover);
  const rect = anchor.getBoundingClientRect();
  popover.style.top = `${Math.min(innerHeight - popover.offsetHeight - 12, rect.bottom + 7)}px`;
  popover.style.left = `${Math.max(12, rect.right - popover.offsetWidth)}px`;
  popover.addEventListener('click', async (event) => {
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.action;
    popover.remove();
    if (action === 'open') openWorkspace(workspace.id);
    if (action === 'share') void openVisibility(workspace.id);
    if (action === 'settings') {
      openWorkspace(workspace.id);
      document.dispatchEvent(new Event('prepcove:collection-settings'));
    }
    if (action === 'pin') await togglePinned(workspace);
    if (action === 'cover') openCoverPicker(anchor, workspace);
    if (action === 'duplicate') {
      const copy = await duplicateWorkspace(workspace.id);
      if (copy && librarySort.value === 'custom') await arrangeLibrary(placeBeside(libraryOrder, copy, workspace.id, true));
      else await renderLibrary();
    }
    if (action === 'cut' || action === 'copy') arranger.hold(workspace.id, workspace.name || 'Untitled collection', action === 'cut');
    if (action === 'paste') await arranger.paste(workspace.id);
    if (action === 'export') {
      openWorkspace(workspace.id);
      document.dispatchEvent(new Event('prepcove:export'));
    }
    if (action === 'delete') {
      await trashWorkspace(workspace.id);
      if (currentCollectionId === workspace.id) currentCollectionId = '';
      await renderLibrary();
    }
  });
}

function openCoverPicker(anchor: HTMLElement, workspace: StoredWorkspace): void {
  document.querySelector('.product-popover')?.remove();
  const picker = document.createElement('div');
  picker.className = 'product-popover cover-picker';
  picker.innerHTML = `<strong>Collection cover</strong><div>${Array.from({ length: COVER_COUNT }, (_, colour) => `<button type="button" data-cover-colour="${colour}" aria-label="Choose cover colour ${colour + 1}" aria-pressed="${coverIndex(workspace) === colour}">${coveCover(colour, 'mini')}</button>`).join('')}</div><small>The cover identifies this collection. Group colours inside it stay unchanged.</small>`;
  document.body.appendChild(picker);
  const rect = anchor.getBoundingClientRect();
  picker.style.top = `${Math.min(innerHeight - picker.offsetHeight - 12, rect.bottom + 7)}px`;
  picker.style.left = `${Math.max(12, rect.right - picker.offsetWidth)}px`;
  picker.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-cover-colour]');
    if (!button) return;
    const colour = Number(button.dataset.coverColour);
    await storeWorkspace({ ...workspace, coverColour: colour });
    document.dispatchEvent(new CustomEvent('prepcove:cover-colour', { detail: { id: workspace.id, colour } }));
    picker.remove();
    const online = account ? await onlineLink(workspace.id).catch(() => undefined) : undefined;
    if (online) {
      await sharing.request(online.id + '/cover', { coverColour: colour })
        .then(() => document.dispatchEvent(new Event('prepcove:online-library-changed')))
        .catch(() => undefined);
    }
    await renderLibrary();
  });
}

let libraryRun = 0;
async function renderLibrary(): Promise<void> {
  const run = ++libraryRun;
  void renderOnlineLibrary();
  if (account) void accountSync.run();
  let workspaces = await listWorkspaces();
  const latest = workspaces.filter((item) => item.chapters.length && item.openedAt)
    .sort((a, b) => b.openedAt! - a.openedAt!)[0];
  const resume = $<HTMLButtonElement>('library-continue');
  $('library-resume').hidden = !latest;
  $('library-resume-name').textContent = latest?.name || 'Untitled collection';
  resume.setAttribute('aria-label', latest?.name ? `Continue ${latest.name}` : 'Continue last collection');
  resume.onclick = latest ? () => openWorkspace(latest.id) : null;
  const query = libraryFilter.value.trim();
  if (librarySort.value === 'newest') workspaces.sort((a, b) => (b.createdAt ?? b.updatedAt ?? 0) - (a.createdAt ?? a.updatedAt ?? 0));
  if (librarySort.value === 'oldest') workspaces.sort((a, b) => (a.createdAt ?? a.updatedAt ?? 0) - (b.createdAt ?? b.updatedAt ?? 0));
  if (librarySort.value === 'recent') workspaces.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0));
  if (librarySort.value === 'name' || librarySort.value === 'name-desc') {
    const direction = librarySort.value === 'name' ? 1 : -1;
    workspaces.sort((a, b) => direction * (a.name ?? '').localeCompare(b.name ?? '', undefined, { numeric: true, sensitivity: 'base' }));
  }
  if (librarySort.value === 'size' || librarySort.value === 'size-asc') {
    const direction = librarySort.value === 'size' ? -1 : 1;
    workspaces.sort((a, b) => direction * (a.chapters.length - b.chapters.length));
  }
  if (librarySort.value === 'custom') workspaces = inOrder(workspaces, savedOrder());
  workspaces.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  libraryOrder = workspaces.map((item) => item.id);
  if (query) workspaces = await searchLibrary(query, workspaces, () => { if (run === libraryRun && route === 'library') void renderLibrary(); });
  if (run !== libraryRun) return;
  libraryGrid.replaceChildren(...workspaces.map(collectionCard));
  arranger.refresh();
  if (!workspaces.length) {
    const empty = document.createElement('div');
    empty.className = 'library-empty';
    empty.innerHTML = query
      ? '<h2>No matching collections</h2><p>Try a title, an entry’s name, an opening, or moves such as 1. e4 c5.</p>'
      : `${coveCover(0, 'empty-cove')}<h2>No collections yet</h2><p>Import or paste a PGN, or create a collection to start from an empty board.</p>`;
    libraryGrid.appendChild(empty);
  }

  const deleted = await listDeletedWorkspaces();
  deletedSection.hidden = !deleted.length;
  $('deleted-count').textContent = `${deleted.length}`;
  deletedGrid.hidden = !openDeleted;
  $('empty-trash').hidden = !openDeleted;
  deletedGrid.replaceChildren(...deleted.map((item) => {
    const row = document.createElement('div');
    row.className = 'deleted-row';
    const days = Math.max(1, Math.ceil((item.deletedAt + TRASH_DAYS * 86_400_000 - Date.now()) / 86_400_000));
    row.innerHTML = `<span><strong>${escapeHtml(item.name || 'Untitled collection')}</strong><small>Deleted for good in ${days} ${days === 1 ? 'day' : 'days'}</small></span><button class="btn" data-restore>Restore</button><button class="btn danger subtle" data-remove>Delete now</button>`;
    row.querySelector('[data-restore]')!.addEventListener('click', async () => { await restoreDeletedWorkspace(item.id); await renderLibrary(); });
    row.querySelector('[data-remove]')!.addEventListener('click', async () => {
      if (!confirm(`Permanently delete “${item.name || 'Untitled collection'}”? This cannot be undone.`)) return;
      if (account) await accountSync.forget(item);
      await permanentlyRemoveWorkspace(item.id); await renderLibrary();
    });
    return row;
  }));
}

async function renderOnlineLibrary(): Promise<void> {
  const section = $('online-library');
  section.hidden = true;
  await accountReady;
  if (!account || route !== 'library') return;
  try {
    const { collections } = await sharing.request<{ collections: CollectionSummary[] }>('mine');
    if (!account || route !== 'library') return;
    const starred = collections.filter((collection) => collection.saved && collection.role !== 'owner' && collection.authorHandle !== account?.handle);
    if (!starred.length) return;
    const base = sharing.cardActions(account?.handle);
    const actions = {
      ...base,
      favourite: async (collection: CollectionSummary) => {
        const saved = await base.favourite?.(collection);
        if (saved === false) void renderOnlineLibrary();
        return saved;
      },
    };
    const head = document.createElement('header');
    head.className = 'favourites-head';
    const heading = document.createElement('h2');
    heading.textContent = 'Favourites';
    const more = document.createElement('a');
    more.className = 'favourites-more';
    more.href = '/discover';
    more.dataset.route = 'discover';
    more.textContent = 'Find more in Discover';
    head.append(heading, more);
    const grid = document.createElement('div');
    grid.className = 'collection-grid';
    onlineCards(grid, starred, actions);
    section.replaceChildren(head, grid);
    section.hidden = false;
  } catch {}
}

async function openVisibility(id = currentCollectionId, choice?: CollectionVisibility): Promise<void> {
  if (!id) return;
  await accountReady;
  if (route !== 'workspace' || currentCollectionId !== id || document.body.classList.contains('shared-workspace')) {
    openWorkspace(id);
  }
  void sharing.manage(id, choice, account ? undefined : (chosen) => signInFor(() => void openVisibility(id, chosen)));
}

type ReshapeStep = 'source' | 'merged' | 'split';
let reshapeTimer = 0;
let reshapeRun = 0;

function setReshapeStep(step: ReshapeStep): void {
  const demo = $('reshape-demo');
  demo.dataset.step = step;
  demo.dataset.phase = step;
  demo.querySelectorAll<HTMLElement>('[data-reshape-step]').forEach((button) => button.classList.toggle('active', button.dataset.reshapeStep === step));
  $('reshape-result-label').textContent = step === 'split' ? 'AFTER SPLIT' : 'MERGED ENTRY';
  $('reshape-status').textContent = step === 'source' ? 'Two focused entries' : step === 'merged' ? 'One repertoire with two continuations' : 'Two branches ready as separate entries';
}

function stopReshapeDemo(): void {
  window.clearTimeout(reshapeTimer);
  reshapeTimer = 0;
  reshapeRun += 1;
  $('reshape-demo').classList.remove('playing');
  $('reshape-play').textContent = $('reshape-demo').dataset.step === 'split' ? 'Replay demo' : 'Play demo';
}

function toggleReshapeDemo(): void {
  if (reshapeTimer) return stopReshapeDemo();
  const demo = $('reshape-demo');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) { setReshapeStep('split'); $('reshape-play').textContent = 'Replay demo'; return; }
  setReshapeStep('source');
  demo.classList.add('playing');
  $('reshape-play').textContent = 'Pause';
  const run = ++reshapeRun;
  const phases: [string, ReshapeStep, string, number][] = [
    ['drag-grab', 'source', 'Drag one related entry onto the other', 1600],
    ['drag-over', 'source', 'The destination clearly changes to a merge target', 2300],
    ['merge-confirm', 'source', 'Confirm that these are the entries you meant to combine', 2600],
    ['merge-review', 'source', 'Review the title, subtitle and group before committing', 3200],
    ['merged', 'merged', 'The source entries become one branching repertoire', 2300],
    ['split-target', 'merged', 'Move to the position with two immediate continuations', 2200],
    ['split-menu', 'merged', 'Right-click the branching move and choose Split', 2500],
    ['split-dialog', 'merged', 'Name each resulting continuation', 3300],
    ['split', 'split', 'Two focused entries, each retaining the common path', 1900],
  ];
  let index = 0;
  const advance = (): void => {
    if (run !== reshapeRun) return;
    const [phase, step, status, delay] = phases[index];
    demo.dataset.phase = phase;
    demo.dataset.step = step;
    $('reshape-result-label').textContent = step === 'split' ? 'AFTER SPLIT' : 'MERGED ENTRY';
    demo.querySelectorAll<HTMLElement>('[data-reshape-step]').forEach((button) => button.classList.toggle('active', button.dataset.reshapeStep === step));
    $('reshape-status').textContent = status;
    index += 1;
    if (index === phases.length) {
      reshapeTimer = window.setTimeout(() => {
        if (run !== reshapeRun) return;
        reshapeTimer = 0; demo.classList.remove('playing'); $('reshape-play').textContent = 'Replay demo';
      }, delay);
    } else reshapeTimer = window.setTimeout(advance, delay);
  };
  advance();
}

let providers: Promise<{ google: boolean; lichess: boolean; recovery?: boolean }> | null = null;

function renderAuth(kind: 'login' | 'signup'): void {
  const signup = kind === 'signup';
  $('auth-title').textContent = signup ? 'Bring all your theory home.' : 'Welcome back to your cove.';
  $('auth-intro').textContent = afterAuth && afterAuthReason ? afterAuthReason
    : signup ? 'One warm, quiet place for every line you play. Free, with no limits.' : 'Your repertoire is right where you left it.';
  $('auth-handle-field').hidden = !signup;
  $<HTMLInputElement>('auth-handle').required = signup;
  const login = $<HTMLInputElement>('auth-email');
  login.type = signup ? 'email' : 'text';
  login.autocomplete = signup ? 'email' : 'username';
  $('auth-login-label').textContent = signup ? 'Email' : 'Username or email';
  $('auth-or-text').textContent = signup ? 'or with email' : 'or with your password';
  $('auth-forgot').hidden = signup;
  const password = $<HTMLInputElement>('auth-password');
  password.autocomplete = signup ? 'new-password' : 'current-password';
  $('auth-submit').textContent = signup ? 'Create account' : 'Log in';
  $('auth-switch').innerHTML = signup ? 'Already have an account? <a href="/login" data-auth-link>Log in</a>' : 'New to PrepCove? <a href="/signup" data-auth-link>Create an account</a>';
  $('auth-switch').querySelector('a')!.addEventListener('click', (event) => { event.preventDefault(); navigate(signup ? 'login' : 'signup'); });
  const error = new URLSearchParams(location.hash.slice(1)).get('error');
  $('auth-message').textContent = error === 'google' ? 'Google sign-in did not finish. Try again, or use email.' : '';
  if (error) history.replaceState({}, '', location.pathname);
  const next = afterAuth ? afterAuthFrom || location.pathname : '/library';
  $<HTMLAnchorElement>('auth-google').href = `${API_URL}/auth/google/start?next=${encodeURIComponent(next === '/login' || next === '/signup' ? '/library' : next)}`;
  providers ??= apiRequest<{ google: boolean; lichess: boolean; recovery?: boolean }>('auth/providers').catch(() => ({ google: false, lichess: true }));
  void providers.then((offered) => { if (offered.recovery === false) $('auth-forgot').hidden = true; });
  document.title = `${signup ? 'Create account' : 'Log in'} - PrepCove`;
}

$('auth-google').addEventListener('click', async (event) => {
  const offered = await (providers ?? Promise.resolve({ google: false }));
  if (offered.google) return;
  event.preventDefault();
  $('auth-message').textContent = 'Google sign-in is not set up on this server yet. Use Lichess or email.';
});
$('auth-lichess').addEventListener('click', () => {
  const button = $<HTMLButtonElement>('auth-lichess');
  button.disabled = true;
  void flushLocalWorkspace().then(() => signInWithLichess('/library')).catch((error: Error) => {
    $('auth-message').textContent = error.message;
    button.disabled = false;
  });
});

async function submitAuth(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const message = $('auth-message');
  const signup = route === 'signup';
  const button = $<HTMLButtonElement>('auth-submit');
  button.disabled = true; button.textContent = signup ? 'Creating account…' : 'Logging in…';
  const value = (id: string) => $<HTMLInputElement>(id).value.trim();
  try {
    const response = await fetch(`${API_URL}/auth/${signup ? 'signup' : 'login'}`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(signup
        ? { handle: value('auth-handle'), email: value('auth-email'), password: $<HTMLInputElement>('auth-password').value }
        : { login: value('auth-email'), password: $<HTMLInputElement>('auth-password').value }),
    });
    const data = await response.json().catch(() => ({})) as { user?: Account; message?: string };
    if (!response.ok || !data.user) throw new Error(data.message || 'Could not log in.');
    $<HTMLFormElement>('auth-form').reset();
    signedIn(data.user);
  } catch (error) { message.textContent = error instanceof Error ? error.message : 'Could not reach the account service.'; }
  finally { button.disabled = false; button.textContent = signup ? 'Create account' : 'Log in'; }
}

function signedIn(user: Account): void {
  account = user;
  accountKnown = true;
  updateAccountUI();
  const resume = afterAuth;
  afterAuth = null;
  if (resume) resume(); else navigate('library');
}

const handleInput = $<HTMLInputElement>('auth-handle');
let handleCheck = 0;
function paintHandle(): void {
  const handle = handleInput.value.trim();
  const run = ++handleCheck;
  const note = $('auth-handle-note');
  handleInput.setCustomValidity('');
  note.hidden = true;
  if (!/^[A-Za-z0-9_-]{3,24}$/.test(handle)) return;
  window.setTimeout(() => {
    if (run !== handleCheck) return;
    void apiRequest<{ free: boolean }>('auth/handle?handle=' + encodeURIComponent(handle)).then(({ free }) => {
      if (run !== handleCheck) return;
      handleInput.setCustomValidity(free ? '' : 'That username is taken.');
      note.hidden = free;
    }).catch(() => undefined);
  }, 300);
}
handleInput.addEventListener('input', paintHandle);
$<HTMLFormElement>('auth-form').addEventListener('reset', () => window.setTimeout(paintHandle));

const recoverDialog = $<HTMLDialogElement>('recover-dialog');
const recoverSteps = { ask: $<HTMLFormElement>('recover-ask'), code: $<HTMLFormElement>('recover-code-form'), finish: $<HTMLFormElement>('recover-finish') };
const codeInput = $<HTMLInputElement>('recover-code');
let recoverLogin = '';
let recoverCode = '';
function recoverStep(step: keyof typeof recoverSteps): void {
  for (const [key, form] of Object.entries(recoverSteps)) form.hidden = key !== step;
  $('recover-title').textContent = step === 'ask' ? 'Forgot your password?' : step === 'code' ? 'Enter the code we emailed you' : 'Choose a new password';
  for (const status of recoverDialog.querySelectorAll('.sharing-status')) status.textContent = '';
  (step === 'ask' ? $<HTMLInputElement>('recover-login') : step === 'code' ? codeInput : $<HTMLInputElement>('recover-password')).focus();
}
function openRecovery(): void {
  for (const form of Object.values(recoverSteps)) form.reset();
  $<HTMLInputElement>('recover-login').value = $<HTMLInputElement>('auth-email').value.trim();
  recoverDialog.showModal();
  recoverStep('ask');
}
async function sendCode(status: HTMLElement): Promise<boolean> {
  status.textContent = 'Sending…';
  try {
    await apiRequest('auth/recover/start', { login: recoverLogin });
    status.textContent = '';
    return true;
  } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not send the code.'; return false; }
}
$('auth-forgot').addEventListener('click', openRecovery);
$('recover-close').addEventListener('click', () => recoverDialog.close());
recoverSteps.ask.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = recoverSteps.ask.querySelector<HTMLButtonElement>('[type=submit]')!;
  recoverLogin = $<HTMLInputElement>('recover-login').value.trim();
  button.disabled = true;
  if (await sendCode($('recover-ask-status'))) recoverStep('code');
  button.disabled = false;
});
let checking = false;
async function checkCode(): Promise<void> {
  const code = codeInput.value.replace(/\D/g, '');
  if (code.length !== 6 || checking) return;
  checking = true;
  const status = $('recover-code-status');
  status.textContent = 'Checking…';
  try {
    await apiRequest('auth/recover/verify', { login: recoverLogin, code });
    recoverCode = code;
    recoverStep('finish');
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'That code didn’t work.';
  } finally { checking = false; }
}
codeInput.addEventListener('input', () => {
  const digits = codeInput.value.replace(/\D/g, '').slice(0, 6);
  if (codeInput.value !== digits) codeInput.value = digits;
  void checkCode();
});
recoverSteps.code.addEventListener('submit', (event) => { event.preventDefault(); void checkCode(); });
$('recover-again').addEventListener('click', async () => {
  const status = $('recover-code-status');
  codeInput.value = '';
  if (await sendCode(status)) status.textContent = 'New code sent.';
  codeInput.focus();
});
recoverSteps.finish.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = recoverSteps.finish.querySelector<HTMLButtonElement>('[type=submit]')!;
  const status = $('recover-finish-status');
  button.disabled = true; status.textContent = 'Saving…';
  try {
    const { user } = await apiRequest<{ user: Account }>('auth/recover/finish', {
      login: recoverLogin, code: recoverCode, password: $<HTMLInputElement>('recover-password').value,
    });
    recoverDialog.close();
    window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: 'Password saved. You’re logged in.' }));
    signedIn(user);
  } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not save the password.'; }
  finally { button.disabled = false; }
});

let accountKnown = false;
async function showOwnCollections(): Promise<void> {
  if (!accountKnown) return;
  const profile = account ? account.id || account.email : '';
  if (await useProfile(profile) !== 'switched') { if (account) void accountSync.run(); return; }
  if (route === 'workspace' || route === 'library') location.assign('/library');
  else location.reload();
}

function updateAccountUI(): void {
  void showOwnCollections();
  const signedIn = Boolean(account);
  $('login-link').hidden = signedIn; $('signup-link').hidden = signedIn;
  const chip = $('account-chip'); chip.hidden = !signedIn;
  const face = chip.querySelector('span')!;
  face.textContent = account?.avatar ? '' : (account?.name || account?.email || '').slice(0, 1).toUpperCase();
  face.style.backgroundImage = account?.avatar ? `url("${account.avatar}")` : '';
  chip.classList.toggle('has-photo', Boolean(account?.avatar));
  chip.setAttribute('aria-label', 'Your profile');
  chip.title = 'Your profile';
  if (account && openCollection) void liveSync.attach(openCollection);
  else if (!account) liveSync.stop();
}

const LOOKS = [
  ['pebble', 'Pebble', '#f4f4f4 #ffffff #696969 #000000 #ffffff #c3cfe7', '#131313 #000000 #8f8f8f #ffffff #e9eef7 #b3c1da'],
  ['informator', 'Informator', '#f4f5f8 #ffffff #626774 #1035a6 #ffffff #c3cfe7', '#151b2d #0e1220 #8a91a4 #7c9bff #dfe5f3 #8f9fc6'],
  ['walnut', 'Walnut', '#f1ede6 #fbf9f5 #6c645a #6e4526 #e9d2ac #9c6b43', '#141210 #1c1915 #9d927f #d8a46a #e3cba4 #93653f'],
  ['baize', 'Baize', '#d9e2d3 #fbf8f1 #5e6b62 #24543f #efe6d0 #6f9377', '#142a23 #1d3a30 #a8b5a8 #d6b670 #efe6d0 #6f9377'],
  ['lichess', 'Lichess', '#edebe9 #ffffff #787878 #1b78d0 #f0d9b5 #b58863', '#161512 #262421 #8c8c8c #3692e7 #f0d9b5 #b58863'],
  ['chesscom', 'Chess.com', '#f1f1f1 #ffffff #666564 #81b64c #ebecd0 #739552', '#312e2b #262522 #ffffff80 #81b64c #ebecd0 #739552'],
  ['riso', 'Riso', '#e9eff9 #fefdf9 #5f606b #ff4b8b #f8f7f1 #b2c8e8', '#0f0f13 #17171c #a3a3ae #ff6199 #8c9dc2 #5a6d96'],
  ['tidepool', 'Tidepool', '#e2edef #fbfdfd #4b636d #0f6072 #e9f1ef #6c9daa', '#091920 #0f2730 #8aa7af #7cc9d4 #dfeae8 #5a8c99'],
  ['velvet', 'Velvet', '#ebe4f0 #fdfbfe #625270 #6b2c82 #f0e7ee #a486b4', '#17101e #241a2d #a493af #dcb872 #ebdfe9 #8d6f9e'],
] as const;
const LOOKS_SHOWN = 6;

const PIECE_SETS = [
  ['cburnett', 'Cburnett', 'The Lichess default.'],
  ['merida', 'Merida', 'Classic, like a printed book.'],
  ['staunty', 'Staunty', 'Soft and shaded.'],
  ['mpchess', 'MPChess', 'Crisp, thin outlines.'],
] as const;

const PICKER_POSITION = 'rnbqk2r/1p2bppp/p2p1n2/4p3/4P3/1NN5/PPP1BPPP/R1BQK2R';
const ROLE: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
function piecePicker(): string {
  const saved = document.documentElement.dataset.pieces ?? 'cburnett';
  const squares = PICKER_POSITION.split('/').flatMap((rank, r) => [...rank.replace(/\d/g, (n) => '.'.repeat(+n))].map((c, f) =>
    `<span class="${(r + f) % 2 ? 'dark' : 'light'}">${c === '.' ? '' : `<piece class="${ROLE[c.toLowerCase()]} ${c === c.toLowerCase() ? 'black' : 'white'}"></piece>`}</span>`)).join('');
  return `<h3 class="setting-sub">Pieces</h3><div class="piece-picker">
    <div class="cg-wrap piece-board" data-pieces="${saved}" aria-hidden="true">${squares}</div>
    <div class="piece-list" role="radiogroup" aria-label="Pieces">${PIECE_SETS.map(([id, name]) =>
      `<button class="piece-item${saved === id ? ' selected' : ''}" data-piece-choice="${id}" role="radio" aria-checked="${saved === id}"><span class="cg-wrap piece-icon" data-pieces="${id}" aria-hidden="true"><piece class="knight white"></piece></span><strong>${name}</strong><span class="piece-radio" aria-hidden="true"></span></button>`).join('')}</div></div>`;
}
function lookPicker(): string {
  const saved = document.documentElement.dataset.look ?? 'pebble';
  const vars = (prefix: string, colours: string) => colours.split(' ').map((colour, n) => `--${prefix}${n}:${colour}`).join(';');
  const card = ([id, name, light, dark]: typeof LOOKS[number]) =>
    `<button class="look-card${saved === id ? ' selected' : ''}" data-look-choice="${id}" aria-pressed="${saved === id}"><span class="look-screen" style="${vars('l', light)};${vars('d', dark)}" aria-hidden="true"><span class="look-pane"><u class="mark"></u><u></u><u></u><u></u></span><i class="look-board"></i><span class="look-pane"><u></u><u></u><u></u><u class="mark"></u></span></span><strong>${name}</strong></button>`;
  const more = LOOKS.slice(LOOKS_SHOWN);
  const open = more.some(([id]) => id === saved);
  return `<h3 class="setting-sub">Theme</h3><div class="look-options">${LOOKS.slice(0, LOOKS_SHOWN).map(card).join('')}</div>${more.length
    ? `<div class="look-options look-more" id="look-more"${open ? '' : ' hidden'}>${more.map(card).join('')}</div><button class="text-btn look-more-toggle" type="button" aria-expanded="${open}" aria-controls="look-more" data-look-more>${open ? 'Fewer themes' : 'More themes'}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 7.8 4.5 4.5 4.5-4.5"/></svg></button>` : ''}`;
}

const MOVE_STYLE_CHOICES: [string, string, string][] = [
  ['columns', 'Two columns', '<i class="c"><b>1.</b> e4 <em>c5</em></i><i class="c"><b>2.</b> Nf3 <em>d6</em></i><i class="v">2… Nc6 3. d4</i>'],
  ['inline', 'Inline', '<i>1. e4 c5 2. Nf3 d6</i><i class="v">2… Nc6 3. d4 cxd4</i><i>3. d4 cxd4 4. Nxd4</i>'],
  ['tree', 'Tree', '<i class="t">1. e4 c5 2. Nf3</i><i class="t k">2… d6 3. d4</i><i class="t k">2… Nc6 3. d4</i>'],
  ['outline', 'Outline', '<i class="o">▾ 2… d6 <em>4</em></i><i class="o k">▸ 6. Be3 <em>3</em></i><i class="o">▸ 2… Nc6 <em>2</em></i>'],
];

function movePicker(): string {
  const saved = localStorage.getItem('prepcove-move-style') ?? 'columns';
  return `<h3 class="setting-sub">Move list</h3><div class="move-style-options" role="radiogroup" aria-label="Move list">${MOVE_STYLE_CHOICES.map(([id, name, sample]) =>
    `<button class="move-style-card${saved === id ? ' selected' : ''}" type="button" role="radio" aria-checked="${saved === id}" data-move-style="${id}"><span class="move-style-sample" aria-hidden="true">${sample}</span><strong>${name}</strong></button>`).join('')}</div>`;
}

async function renderSettings(section: SettingsSection): Promise<void> {
  document.querySelectorAll('.settings-nav button').forEach((button) => button.classList.toggle('active', (button as HTMLElement).dataset.settings === section));
  const content = $('settings-content');
  if (section === 'appearance') {
    const saved = localStorage.getItem('pgnreader-theme') ?? 'system';
    content.innerHTML = `<div class="setting-head"><h2>Personalization</h2><p>Make the board and pages look the way you like.</p></div>${lookPicker()}${piecePicker()}${movePicker()}<h3 class="setting-sub">Mode</h3><div class="theme-options">${['system', 'light', 'dark'].map((value) => `<button class="theme-card${saved === value ? ' selected' : ''}" data-theme-choice="${value}"><span class="theme-preview ${value}"><i></i><b></b><em></em></span><strong>${value[0].toUpperCase() + value.slice(1)}</strong><small>${value === 'system' ? 'Follow this device' : `${value[0].toUpperCase() + value.slice(1)} surfaces`}</small></button>`).join('')}</div>`;
    content.querySelectorAll<HTMLElement>('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => {
      const value = button.dataset.themeChoice!;
      document.dispatchEvent(new CustomEvent('prepcove:set-theme', { detail: { theme: value } }));
      content.querySelectorAll('.theme-card').forEach((card) => card.classList.remove('selected')); button.classList.add('selected');
    }));
    content.querySelectorAll<HTMLElement>('[data-move-style]').forEach((button) => button.addEventListener('click', () => {
      const style = button.dataset.moveStyle!;
      try { localStorage.setItem('prepcove-move-style', style); } catch { }
      document.dispatchEvent(new CustomEvent('prepcove:set-move-style', { detail: { style } }));
      content.querySelectorAll('[data-move-style]').forEach((card) => { card.classList.toggle('selected', card === button); card.setAttribute('aria-checked', String(card === button)); });
    }));
    content.querySelector<HTMLButtonElement>('[data-look-more]')?.addEventListener('click', (event) => {
      const toggle = event.currentTarget as HTMLButtonElement;
      const extra = $('look-more');
      extra.hidden = !extra.hidden;
      toggle.setAttribute('aria-expanded', String(!extra.hidden));
      toggle.firstChild!.textContent = extra.hidden ? 'More themes' : 'Fewer themes';
    });
    content.querySelectorAll<HTMLElement>('[data-look-choice]').forEach((button) => button.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('prepcove:set-look', { detail: { look: button.dataset.lookChoice } }));
      const pieces = ({ lichess: 'cburnett', chesscom: 'staunty' } as Record<string, string>)[button.dataset.lookChoice!];
      if (pieces) content.querySelector<HTMLElement>(`[data-piece-choice="${pieces}"]`)?.click();
      content.querySelectorAll('[data-look-choice]').forEach((card) => { card.classList.toggle('selected', card === button); card.setAttribute('aria-pressed', String(card === button)); });
    }));
    const pieceBoard = content.querySelector<HTMLElement>('.piece-board')!;
    let chosenPieces = pieceBoard.dataset.pieces!;
    content.querySelectorAll<HTMLElement>('[data-piece-choice]').forEach((button) => {
      button.addEventListener('pointerenter', () => { pieceBoard.dataset.pieces = button.dataset.pieceChoice!; });
      button.addEventListener('pointerleave', () => { pieceBoard.dataset.pieces = chosenPieces; });
      button.addEventListener('click', () => {
        chosenPieces = pieceBoard.dataset.pieces = button.dataset.pieceChoice!;
        document.dispatchEvent(new CustomEvent('prepcove:set-pieces', { detail: { pieces: chosenPieces } }));
        content.querySelectorAll('[data-piece-choice]').forEach((item) => { item.classList.toggle('selected', item === button); item.setAttribute('aria-checked', String(item === button)); });
      });
    });
  } else if (section === 'sound') renderSoundSettings(content);
  else if (section === 'storage') {
    const [workspaces, sources] = await Promise.all([listWorkspaces(), listSources()]);
    const estimate = await navigator.storage?.estimate?.();
    const used = estimate?.usage ? formatBytes(estimate.usage) : 'Unavailable';
    content.innerHTML = `<div class="setting-head"><h2>Storage</h2><p>Large files remain quick because PrepCove reads and saves them in this browser.</p></div><div class="storage-summary"><div><strong>${workspaces.length}</strong><span>Collections</span></div><div><strong>${sources.length}</strong><span>Imported sources</span></div><div><strong>${used}</strong><span>Browser storage used</span></div></div>`;
    mountBackupSettings(content);
  } else if (section === 'account') {
    content.innerHTML = account
      ? `<div class="setting-head"><h2>Account</h2><p>How you sign in, and the services PrepCove connects to.</p></div><div class="setting-row account-row"><span class="account-face"></span><span><strong>${escapeHtml(account.name || account.handle || 'You')}</strong><small>${escapeHtml([account.email, account.handle ? '@' + account.handle : ''].filter(Boolean).join(' · '))}</small></span><button id="logout" class="btn" type="button">Log out</button></div>`
      : `<div class="setting-head"><h2>Account</h2><p>Log in to put collections online, collaborate and add friends.</p></div><div class="account-callout"><div><strong>Your collections are ready.</strong><p>You can keep editing and exporting collections in this browser as a guest.</p></div><a class="btn primary" href="/signup" data-settings-signup>Create account</a><a class="btn" href="/login" data-settings-login>Log in</a></div>`;
    if (account) content.querySelector('.account-face')!.replaceWith(avatarOf({ name: account.name || account.handle || '?', avatar: account.avatar ?? '' }, 44));
    content.append(lichessRow());
    if (account) content.append(deleteAccountPanel());
    content.querySelector('[data-settings-signup]')?.addEventListener('click', (event) => { event.preventDefault(); navigate('signup'); });
    content.querySelector('[data-settings-login]')?.addEventListener('click', (event) => { event.preventDefault(); navigate('login'); });
    content.querySelector<HTMLButtonElement>('#logout')?.addEventListener('click', async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      button.disabled = true;
      try {
        const response = await fetch(`${API_URL}/auth/logout`, { method: 'POST', credentials: 'include' });
        if (!response.ok) throw new Error();
        account = null; updateAccountUI();
        navigate('home');
      } catch {
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = 'Could not log out. Check your connection and try again.';
        content.querySelector('[role="status"]')?.remove();
        content.append(status);
      } finally { button.disabled = false; }
    });
  } else {
    await accountReady;
    await renderProfileSettings(content, profileContext);
  }
}

function deleteAccountPanel(): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'delete-account';
  const handle = account?.handle ?? '';
  panel.innerHTML = `<h3>Delete account</h3>
    <p>This permanently deletes your account, your profile and every collection in it, including the ones you made public. Comments you left on others' collections, your favourites and your friends go too. Collections on this device are removed as well. This cannot be undone, so export anything you want to keep first.</p>
    <button class="btn danger" type="button" data-start>Delete account…</button>
    <form hidden>
      <label for="delete-confirm">Type your username, <strong>${escapeHtml(handle)}</strong>, to confirm</label>
      <div class="delete-account-row"><input id="delete-confirm" autocomplete="off" spellcheck="false" autocapitalize="off"><button class="btn danger" type="submit" disabled>Delete my account</button><button class="btn quiet" type="button" data-cancel>Cancel</button></div>
      <p role="status"></p>
    </form>`;
  const start = panel.querySelector<HTMLButtonElement>('[data-start]')!;
  const form = panel.querySelector('form')!;
  const input = form.querySelector('input')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  const matches = () => input.value.trim().replace(/^@/, '').toLowerCase() === handle.toLowerCase();
  const warning = document.createElement('dialog');
  warning.className = 'sharing-dialog delete-account-dialog';
  warning.setAttribute('aria-labelledby', 'delete-dialog-title');
  warning.innerHTML = `<header class="sharing-dialog-head"><h2 id="delete-dialog-title"><svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.2 18 16.8H2zM10 8.4v3.8M10 14.3v.2"/></svg>Delete your account?</h2></header>
    <p>Everything below is deleted for good. Nobody, including PrepCove, can bring it back.</p>
    <ul><li>Your account, profile and username</li><li>Every collection in your account, including public ones others have saved</li><li>Your comments, favourites and friends</li><li>The collections from this account on this device</li></ul>
    <p>If you want a copy, export your collections from Settings &gt; Storage first.</p>
    <div class="sharing-actions"><button class="btn" type="button" data-keep autofocus>Keep my account</button><button class="btn danger" type="button" data-go>Continue</button></div>`;
  panel.append(warning);
  warning.querySelector('[data-keep]')!.addEventListener('click', () => warning.close());
  warning.querySelector('[data-go]')!.addEventListener('click', () => { warning.close(); start.hidden = true; form.hidden = false; input.focus(); });
  start.addEventListener('click', () => warning.showModal());
  form.querySelector('[data-cancel]')!.addEventListener('click', () => { form.hidden = true; start.hidden = false; input.value = ''; submit.disabled = true; status.textContent = ''; });
  input.addEventListener('input', () => { submit.disabled = !matches(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!matches() || !account) return;
    submit.disabled = true;
    status.textContent = 'Deleting…';
    try {
      const response = await fetch(`${API_URL}/auth/delete`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: input.value }) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Could not delete your account. Try again.');
      const profile = account.id || account.email;
      await removeProfile(profile);
      account = null; updateAccountUI();
      navigate('home');
      window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: 'Your account has been deleted.' }));
    } catch (error) {
      status.textContent = error instanceof Error && error.message ? error.message : 'Could not delete your account. Check your connection and try again.';
      submit.disabled = !matches();
    }
  });
  return panel;
}

function mountBackupSettings(content: HTMLElement): void {
  const panel = document.createElement('section');
  panel.className = 'backup-settings';
  panel.innerHTML = `<h2>Backups</h2>
    <p>Save everything in My Cove (collections, original PGNs and training progress) and bring it back later.</p>
    <section class="backup-group"><div><h3>This device</h3><p>A backup file you can keep anywhere.</p></div><div class="sharing-actions" data-local></div></section>
    <section class="backup-group"><div><h3>Online <button type="button" class="backup-when" hidden aria-label="Last online backup"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/><path d="M10 6.2V10l2.6 1.6"/></svg><span role="tooltip"></span></button></h3><p data-online-note>A private copy on your account, for your other devices.</p></div><div class="sharing-actions" data-online></div></section>
    <p class="backup-status" role="status"></p>`;
  const status = panel.querySelector<HTMLElement>('.backup-status')!;
  const local = panel.querySelector<HTMLElement>('[data-local]')!;
  const onlineActions = panel.querySelector<HTMLElement>('[data-online]')!;
  const onlineNote = panel.querySelector<HTMLElement>('[data-online-note]')!;
  const when = panel.querySelector<HTMLButtonElement>('.backup-when')!;
  let busy = false;
  const update = async (description: string, run: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    panel.querySelectorAll<HTMLButtonElement>('.sharing-actions button').forEach((button) => { button.disabled = true; });
    status.textContent = description;
    try { await run(); }
    catch (error) { status.textContent = sharing.errorText(error); }
    finally {
      busy = false;
      panel.querySelectorAll<HTMLButtonElement>('.sharing-actions button').forEach((button) => { button.disabled = false; });
    }
  };
  const archive = async () => {
    await flushLocalWorkspace();
    return makeLibraryArchive();
  };
  const restore = async (blob: Blob) => {
    await flushLocalWorkspace();
    const count = await restoreArchive(blob);
    if (count) localStorage.setItem(RETURNING_DEVICE, '1');
    status.textContent = count ? `Restored ${count} collections to My Cove.` : 'No collections were added.';
  };
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.prepcove';
  file.hidden = true;
  file.onchange = () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (chosen) void update('Reading backup…', () => restore(chosen));
  };
  local.append(
    sharedAction('Save to file', () => void update('Preparing backup…', async () => {
      download(`PrepCove-${new Date().toISOString().slice(0, 10)}.prepcove`, await archive());
      status.textContent = '';
    })),
    sharedAction('Restore from file', () => file.click()),
    file,
  );
  content.append(panel);
  const request = async (path = '', options: RequestInit = {}) => {
    const response = await fetch(API_URL + '/backup' + path, { credentials: 'include', cache: 'no-store', ...options });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || 'Online backup is unavailable right now.');
    }
    return response;
  };
  void accountReady.then(async () => {
    if (!panel.isConnected) return;
    if (!account) {
      onlineNote.textContent = 'Log in to keep a private copy on your account for your other devices.';
      onlineActions.append(sharedAction('Log in', () => signInFor(() => {
        navigate('settings');
        void renderSettings('storage');
      })));
      return;
    }
    let updatedAt: number | null = null;
    try { ({ updatedAt } = await (await request('/status')).json()); }
    catch (error) { onlineNote.textContent = sharing.errorText(error); return; }
    const restoreOnline = sharedAction('Restore', () => void update('Downloading online backup…', async () => {
      await restore(await (await request()).blob());
    }));
    const showWhen = () => {
      when.hidden = !updatedAt;
      restoreOnline.hidden = !updatedAt;
      const text = updatedAt ? `Last backed up ${new Date(updatedAt).toLocaleString()}` : '';
      when.querySelector('span')!.textContent = text;
      when.setAttribute('aria-label', text);
    };
    onlineActions.append(sharedAction('Back up', () => void update('Preparing online backup…', async () => {
      const body = await archive();
      if (body.size > 128 * 1024 * 1024) throw new Error('Online backups support up to 128 MiB. Use Save to file instead.');
      if (updatedAt && !confirm('Replace your online backup with the collections on this device?')) {
        status.textContent = '';
        return;
      }
      status.textContent = 'Uploading online backup…';
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': String(updatedAt ?? 0) }, body });
      ({ updatedAt } = await response.json());
      showWhen();
      status.textContent = 'Online backup saved.';
    })), restoreOnline);
    showWhen();
  });
}

const reportDialog = $<HTMLDialogElement>('report-dialog');
const reportForm = $<HTMLFormElement>('report-form');
const reportPreview = $('report-preview');
const reportDiagnostics = $<HTMLInputElement>('report-diagnostics');
function openReport(): void {
  const detail: { approxBytes?: number } = {};
  if (route === 'workspace') document.dispatchEvent(new CustomEvent('prepcove:report-diagnostics', { detail }));
  reportPreview.textContent = [
    `PrepCove ${typeof __PREPCOVE_VERSION__ === 'string' ? __PREPCOVE_VERSION__ : 'development'}`,
    navigator.userAgent,
    detail.approxBytes !== undefined ? `Approximate PGN size ${formatBytes(detail.approxBytes)}` : '',
  ].filter(Boolean).join(' · ').slice(0, 500);
  reportPreview.hidden = !reportDiagnostics.checked;
  if (!reportDialog.open) reportDialog.showModal();
}
$('report-close').addEventListener('click', () => reportDialog.close());
reportDiagnostics.addEventListener('change', () => { reportPreview.hidden = !reportDiagnostics.checked; });
document.addEventListener('prepcove:report', openReport);
reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = reportForm.querySelector<HTMLButtonElement>('[type=submit]')!;
  const status = $('report-status');
  submit.disabled = true;
  status.textContent = 'Sending report…';
  try {
    const response = await fetch(API_URL + '/support/report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...Object.fromEntries(new FormData(reportForm)), diagnostics: reportDiagnostics.checked ? reportPreview.textContent : '' }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.id) throw new Error(result?.message || 'Could not send your report. Try again later.');
    reportForm.reset();
    reportPreview.hidden = true;
    status.textContent = `Report received. Reference ${result.id}.`;
  } catch (error) { status.textContent = sharing.errorText(error); }
  finally { submit.disabled = false; }
});

const feedbackDialog = $<HTMLDialogElement>('site-feedback-dialog');
const feedbackForm = $<HTMLFormElement>('site-feedback-form');
const feedbackList = feedbackDialog.querySelector<HTMLUListElement>('.feedback-file-list')!;
const feedbackPicker = feedbackDialog.querySelector<HTMLInputElement>('.feedback-drop input')!;
const feedbackDrop = feedbackDialog.querySelector<HTMLElement>('.feedback-drop')!;
const feedbackStatus = feedbackForm.querySelector<HTMLElement>('[role="status"]')!;
const feedbackThanks = feedbackDialog.querySelector<HTMLElement>('.feedback-thanks')!;
const FEEDBACK_FILES = 5, FEEDBACK_FILE_BYTES = 8 * 1024 * 1024, FEEDBACK_TOTAL_BYTES = 20 * 1024 * 1024;
const FEEDBACK_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'pdf', 'txt', 'pgn', 'log', 'json', 'csv', 'mp4', 'webm', 'mov'];
const FEEDBACK_PLACEHOLDERS: Record<string, string> = {
  idea: 'What would make PrepCove better for you?',
  confusing: 'What were you trying to do, and where did it get confusing?',
  like: 'What’s working well for you?',
  other: 'What’s on your mind?',
};
let feedbackFiles: { file: File; url: string }[] = [];

function paintFeedbackFiles(): void {
  feedbackList.replaceChildren(...feedbackFiles.map(({ file, url }, index) => {
    const item = document.createElement('li');
    item.innerHTML = `${url ? `<img alt="" src="${url}">` : `<span class="feedback-file-icon" aria-hidden="true">${escapeHtml((file.name.split('.').pop() || 'file').slice(0, 4).toUpperCase())}</span>`}<span class="feedback-file-name"><strong></strong><small>${formatBytes(file.size)}</small></span><button type="button" class="icon-btn" aria-label="Remove ${escapeHtml(file.name)}"><svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.8 5.8 8.4 8.4M14.2 5.8l-8.4 8.4"/></svg></button>`;
    item.querySelector('strong')!.textContent = file.name;
    item.querySelector('button')!.addEventListener('click', () => {
      if (url) URL.revokeObjectURL(url);
      feedbackFiles.splice(index, 1);
      paintFeedbackFiles();
    });
    return item;
  }));
  feedbackDrop.hidden = feedbackFiles.length >= FEEDBACK_FILES;
}

function addFeedbackFiles(files: Iterable<File>): void {
  const problems: string[] = [];
  for (const original of files) {
    const file = /^image\.\w+$/.test(original.name) && original.type.startsWith('image/')
      ? new File([original], `screenshot-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${original.type.split('/')[1] || 'png'}`, { type: original.type })
      : original;
    const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
    const total = feedbackFiles.reduce((sum, item) => sum + item.file.size, 0);
    if (feedbackFiles.length >= FEEDBACK_FILES) { problems.push(`Only ${FEEDBACK_FILES} files can be attached.`); break; }
    if (!FEEDBACK_EXTENSIONS.includes(extension)) problems.push(`${file.name} can’t be attached. Use pictures, PDFs, PGN or text files, or short videos.`);
    else if (file.size > FEEDBACK_FILE_BYTES) problems.push(`${file.name} is over 8 MB.`);
    else if (total + file.size > FEEDBACK_TOTAL_BYTES) problems.push(`${file.name} would take the attachments over 20 MB.`);
    else feedbackFiles.push({ file, url: file.type.startsWith('image/') && extension !== 'heic' ? URL.createObjectURL(file) : '' });
  }
  feedbackStatus.textContent = problems.join(' ');
  feedbackStatus.classList.toggle('problem', problems.length > 0);
  paintFeedbackFiles();
}

function resetFeedback(): void {
  feedbackFiles.forEach(({ url }) => url && URL.revokeObjectURL(url));
  feedbackFiles = [];
  feedbackForm.reset();
  feedbackForm.hidden = false;
  feedbackThanks.hidden = true;
  feedbackStatus.textContent = '';
  feedbackStatus.classList.remove('problem');
  feedbackForm.querySelector('textarea')!.placeholder = FEEDBACK_PLACEHOLDERS.idea;
  paintFeedbackFiles();
}

function openFeedback(): void {
  if (!feedbackThanks.hidden) resetFeedback();
  const email = feedbackForm.querySelector<HTMLInputElement>('[name="email"]')!;
  if (!email.value && account?.email) email.value = account.email;
  if (!feedbackDialog.open) feedbackDialog.showModal();
  feedbackForm.querySelector('textarea')!.focus();
}

$('footer-feedback').addEventListener('click', openFeedback);
document.addEventListener('prepcove:feedback', openFeedback);
feedbackDialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => feedbackDialog.close()));
feedbackDialog.addEventListener('close', () => { if (!feedbackThanks.hidden) resetFeedback(); });
feedbackForm.addEventListener('change', (event) => {
  const target = event.target as HTMLInputElement;
  if (target.name === 'kind') feedbackForm.querySelector('textarea')!.placeholder = FEEDBACK_PLACEHOLDERS[target.value] ?? FEEDBACK_PLACEHOLDERS.other;
});
feedbackPicker.addEventListener('change', () => { addFeedbackFiles(feedbackPicker.files ?? []); feedbackPicker.value = ''; });
for (const name of ['dragenter', 'dragover'] as const) {
  feedbackDialog.addEventListener(name, (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    feedbackDrop.classList.add('over');
  });
}
feedbackDialog.addEventListener('dragleave', (event) => { if (!feedbackDialog.contains(event.relatedTarget as Node | null)) feedbackDrop.classList.remove('over'); });
feedbackDialog.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  feedbackDrop.classList.remove('over');
  addFeedbackFiles(event.dataTransfer.files);
});
feedbackDialog.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  addFeedbackFiles(files);
});

const asBase64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.readAsDataURL(file);
});

feedbackForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = feedbackForm.querySelector<HTMLButtonElement>('[type=submit]')!;
  const data = new FormData(feedbackForm);
  const message = String(data.get('message') || '').trim();
  const email = String(data.get('email') || '').trim();
  feedbackStatus.classList.add('problem');
  if (!message) { feedbackStatus.textContent = 'Write a few words before sending.'; feedbackForm.querySelector('textarea')!.focus(); return; }
  if (email && !/^\S+@\S+\.\S+$/.test(email)) { feedbackStatus.textContent = 'That reply email doesn’t look right. Fix it, or leave it empty.'; return; }
  feedbackStatus.classList.remove('problem');
  submit.disabled = true;
  feedbackStatus.textContent = feedbackFiles.length ? 'Uploading…' : 'Sending…';
  try {
    const files = await Promise.all(feedbackFiles.map(async ({ file }) => ({ name: file.name, data: await asBase64(file) })));
    const response = await fetch(API_URL + '/support/feedback', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: data.get('kind'), message, email, page: location.pathname, files }),
    });
    const result = await response.json().catch(() => null);
    if (response.status === 413) throw new Error('The attachments are too big to send. Leave some out and try again.');
    if (!response.ok || !result?.id) throw new Error(result?.message || 'Could not send your feedback. Try again in a moment.');
    feedbackForm.hidden = true;
    feedbackThanks.hidden = false;
    feedbackThanks.querySelector('p')!.textContent = email ? 'Your feedback has been sent. If it needs an answer, you’ll hear back by email.' : 'Your feedback has been sent.';
    feedbackThanks.querySelector<HTMLButtonElement>('[data-close]')!.focus();
  } catch (error) {
    feedbackStatus.classList.add('problem');
    feedbackStatus.textContent = error instanceof Error && error.message ? error.message : sharing.errorText(error);
  } finally { submit.disabled = false; }
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function renderProse(kind: 'privacy' | 'terms'): void {
  const content = kind === 'privacy'
      ? `<h1>Privacy</h1><p class="prose-lede">Your chess preparation belongs to you.</p><h2>Who runs PrepCove</h2><p>PrepCove is run by an independent developer, who decides what is kept and why. For any question about your data, or to use your rights below, write to ${SUPPORT_EMAIL ? `<a href="mailto:${escapeHtml(SUPPORT_EMAIL)}">${escapeHtml(SUPPORT_EMAIL)}</a>` : 'the Help email at the bottom of the page'}.</p><h2>Local data</h2><p>Collections, imported PGNs and analysis settings are stored in this browser. Without an account, they stay there. When you are signed in, they are also kept in your PrepCove account, so they are on all your devices. They stay private unless you change who can open them.</p><h2>Accounts</h2><p>For an account, PrepCove keeps your username, display name, email address, a hash of your password (never the password itself), your login sessions, and what you add to your profile, such as a picture, ratings and links. If you sign in with Google, PrepCove receives your name and email address from Google. If you sign in with or connect Lichess, it receives your Lichess username and ratings.</p><h2>What others can see</h2><p>Your profile, username and the collections you make public can be seen by anyone. Collections shared with collaborators or by link can be opened by those people. Comments you leave on a collection can be read by everyone who can open it.</p><h2>Feedback and bug reports</h2><p>When you send feedback or report a bug, PrepCove keeps what you write, any files you attach, your reply email if you give one, your username if you are signed in, the page you were on and your browser type. It is emailed to the person running PrepCove, so it can be read and answered. It is deleted with your account, or sooner if you ask.</p><h2>Opening explorer</h2><p>When you use the Lichess opening explorer, the current position and database filters are sent to the Lichess explorer service. Your full PGN is not sent. Lichess asks for an account to use its explorer. If you connect yours, the key Lichess issues is kept in this browser, sent only to Lichess, and gives no permissions on your account. Disconnect in Settings at any time.</p><h2>Engine</h2><p>Stockfish analysis runs on this device.</p><h2>Analytics</h2><p>PrepCove uses Google Analytics to count visits and see which pages are used, so it can be improved. Google receives the pages you open, your browser and device type, and your approximate location. It does not receive your collections or PGNs. You can block it with any ad or tracker blocker, and PrepCove works the same.</p><h2>Services PrepCove uses</h2><p>These companies handle data on PrepCove’s behalf, only to provide these services:</p><ul><li><strong>Resend</strong> sends PrepCove’s emails, such as password reset codes and feedback.</li><li><strong>Google</strong> provides “Continue with Google” and Google Analytics.</li><li><strong>Lichess</strong> provides Lichess sign-in, ratings and the opening explorer.</li></ul><h2>How long</h2><p>Your account and its collections are kept until you delete them. When you delete your account, it is removed from PrepCove’s database straight away, along with your collections, comments, favourites, friends and feedback.</p><h2>Your rights</h2><p>You can see and change your profile in Settings, export your collections from Settings &gt; Storage, and delete your account in Settings &gt; Account. You can also ask for a copy of what PrepCove holds about you, ask for something to be corrected or deleted, or object to how it is used, by writing to ${SUPPORT_EMAIL ? `<a href="mailto:${escapeHtml(SUPPORT_EMAIL)}">${escapeHtml(SUPPORT_EMAIL)}</a>` : 'the Help email at the bottom of the page'}. If you are in Europe or the UK and are unhappy with the answer, you can complain to your data protection authority.</p><h2>Changes</h2><p>If this page changes in a way that matters, PrepCove will say so on the site.</p><p class="prose-updated">Last updated 24 December 2026.</p>`
      : `<h1>Terms of use</h1><p class="prose-lede">PrepCove is a tool for working with chess notation you are entitled to use.</p><h2>Your data</h2><p>You retain ownership of imported collections and annotations. Keep independent exports of preparation you cannot afford to lose.</p><h2>Third-party services</h2><p>Opening explorer results come from Lichess and are subject to that service’s availability and policies.</p><h2>No competitive assistance</h2><p>Do not use engine or explorer features where outside assistance is prohibited.</p>`;
  views.prose.innerHTML = `<div class="prose-card">${content}</div>`;
  document.title = `${kind[0].toUpperCase() + kind.slice(1)} - PrepCove`;
}

document.addEventListener('click', (event) => {
  const routeLink = (event.target as HTMLElement).closest<HTMLAnchorElement>('[data-route]');
  if (routeLink && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    if (routeLink.dataset.route === 'shared' || routeLink.dataset.route === 'profile') {
      history.pushState({}, '', routeLink.pathname + routeLink.hash);
      void renderRoute();
    } else navigate(routeLink.dataset.route as Route);
    return;
  }
  if (!(event.target as HTMLElement).closest('.product-popover, .card-menu')) document.querySelector('.product-popover')?.remove();
});
document.addEventListener('drop', (event) => {
  if (route !== 'library' && route !== 'home') return;
  const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.name.toLowerCase().endsWith('.pgn'));
  if (!files.length || (event.target as HTMLElement).closest('input[type="file"]')) return;
  event.preventDefault();
  event.stopPropagation();
  openQuickStart(files);
}, true);
window.addEventListener('popstate', () => void renderRoute());

document.querySelectorAll('[data-import]').forEach((button) => button.addEventListener('click', () => openQuickStart()));
$('footer-report').addEventListener('click', openReport);
if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(SUPPORT_EMAIL)) {
  const contact = $<HTMLAnchorElement>('footer-contact');
  contact.href = 'mailto:' + SUPPORT_EMAIL;
  contact.hidden = false;
}
$('global-settings').addEventListener('click', () => navigate('settings'));
$('reshape-play').addEventListener('click', toggleReshapeDemo);
document.querySelectorAll<HTMLButtonElement>('[data-reshape-step]').forEach((button) => button.addEventListener('click', () => {
  stopReshapeDemo();
  setReshapeStep(button.dataset.reshapeStep as ReshapeStep);
  $('reshape-play').textContent = button.dataset.reshapeStep === 'split' ? 'Replay demo' : 'Play demo';
}));
$('library-new').addEventListener('click', () => openQuickStart());
$('workspace-library').addEventListener('click', () => navigate('library'));
document.addEventListener('prepcove:visibility', () => void openVisibility());
$('shared-tools').addEventListener('click', () => { if (activeShared) sharing.tools(activeShared); });
document.addEventListener('prepcove:copy-position', () => { if (activeShared) sharing.positionLink(activeShared); });
document.addEventListener('prepcove:position-feedback', () => { if (activeShared) void sharing.feedback(activeShared, true); });
document.addEventListener('prepcove:online-library-changed', () => {
  if (route === 'shared') navigate('library');
  else if (route === 'library') void renderOnlineLibrary();
});
$('workspace-settings').addEventListener('click', () => navigate('settings'));
let movedHint = 0;
$('board-wrap').addEventListener('pointerdown', (event) => {
  const shared = activeShared;
  if (route !== 'shared' || !shared || shared.collection.live) return;
  const onPiece = [...$('board-wrap').querySelectorAll('piece')].some((piece) => {
    const box = piece.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
  });
  if (!onPiece) return;
  if (Date.now() - movedHint < 4000) return;
  movedHint = Date.now();
  const where = shared.canComment ? 'Feedback' : 'Details';
  window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail: shared.collection.allowCopy
    ? `To make moves, save it as your own collection or export the PGN from ${where}.`
    : 'Only its author can change the moves in this collection.' }));
});
$('account-chip').addEventListener('click', () => {
  if (account?.handle) navigate('profile', account.handle);
  else { landingSection = 'profile'; navigate('settings'); }
});
$<HTMLFormElement>('auth-form').addEventListener('submit', (event) => void submitAuth(event));
libraryFilter.addEventListener('focus', () => void listWorkspaces().then(warmLibrarySearch));
libraryFilter.addEventListener('input', () => void renderLibrary());
librarySort.addEventListener('change', () => {
  localStorage.setItem(SORT_KEY, librarySort.value);
  if (librarySort.value === 'custom' && !savedOrder().length) localStorage.setItem(ORDER_KEY, JSON.stringify(libraryOrder));
  void renderLibrary();
});
$('deleted-toggle').addEventListener('click', () => {
  openDeleted = !openDeleted;
  $('deleted-toggle').setAttribute('aria-expanded', String(openDeleted));
  deletedGrid.hidden = !openDeleted;
  $('empty-trash').hidden = !openDeleted;
});
$('empty-trash').addEventListener('click', async () => {
  const count = deletedGrid.children.length;
  if (!confirm(`Delete ${count === 1 ? 'the collection' : `all ${count} collections`} in Trash for good? This cannot be undone.`)) return;
  if (account) for (const item of await listDeletedWorkspaces()) await accountSync.forget(item);
  await emptyTrash();
  openDeleted = false;
  $('deleted-toggle').setAttribute('aria-expanded', 'false');
  await renderLibrary();
});
document.querySelectorAll<HTMLElement>('.settings-nav button').forEach((button) => button.addEventListener('click', () => void renderSettings(button.dataset.settings as SettingsSection)));

document.addEventListener('prepcove:collection', (event) => {
  const detail = (event as CustomEvent<{ id: string; name: string }>).detail;
  currentCollectionId = detail.id; collectionName.textContent = detail.name;
  localStorage.setItem(ACTIVE_COLLECTION, detail.id);
  if (route === 'workspace') {
    history.replaceState({}, '', routePath('workspace', detail.id));
    document.title = `${detail.name} - PrepCove`;
  }
});
document.addEventListener('prepcove:collection-created', (event) => {
  localStorage.setItem(RETURNING_DEVICE, '1');
  navigate('workspace', (event as CustomEvent<{ id: string }>).detail.id);
});
document.addEventListener('prepcove:saving', () => { globalSave.textContent = 'Saving…'; if (!liveSync.onlineId()) workspaceSave.textContent = 'Saving…'; });
document.addEventListener('prepcove:saved', (event) => {
  if ((event as CustomEvent<{ entries?: number }>).detail?.entries) localStorage.setItem(RETURNING_DEVICE, '1');
  globalSave.textContent = 'Saved on this device';
  paintSaved(liveSync.onlineId() ? syncStatus : null);
  if (account && !liveSync.onlineId()) accountSync.soon();
});
document.addEventListener('prepcove:save-error', () => { globalSave.textContent = workspaceSave.textContent = 'Could not save'; });

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === ',') { event.preventDefault(); navigate('settings'); }
});

if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);

const accountReady = fetch(`${API_URL}/auth/me`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(async (response) => {
  if (response.status !== 401 && !response.ok) return;
  accountKnown = true;
  const data = await response.json().catch(() => ({})) as { user?: Account };
  account = data.user ?? null; updateAccountUI();
  if (pathRoute().route === 'home' && account) navigate('library', undefined, true);
}).catch(() => undefined);

void lichessLanding?.then((landing) => {
  if (landing.signin) {
    if (landing.user) {
      account = landing.user;
      accountKnown = true;
      updateAccountUI();
      if (route === 'home' || route === 'login' || route === 'signup') navigate('library', undefined, true);
    } else {
      navigate('login', undefined, true);
      $('auth-message').textContent = landing.message;
    }
    return;
  }
  const studies = sessionStorage.getItem(STUDIES_RETURN);
  if (studies !== null) {
    sessionStorage.removeItem(STUDIES_RETURN);
    openQuickStart();
    lichessQuery.value = studies;
    setLichessMode(true);
    if (!landing.connected) lichessHint.textContent = landing.message;
    else if (studies) void findStudies();
    return;
  }
  if (route === 'settings' && document.querySelector('.settings-nav .active')?.getAttribute('data-settings') === 'account') void renderSettings('account');
});

updateAccountUI();
if (pathRoute().route === 'home' && !localStorage.getItem(RETURNING_DEVICE)) {
  void listWorkspaces().then((workspaces) => {
    if (workspaces.some((workspace) => workspace.id !== 'prepcove-sample' && (workspace.chapters.length || workspace.id !== 'current'))) {
      localStorage.setItem(RETURNING_DEVICE, '1');
    }
  }).catch(() => undefined).finally(() => { if (pathRoute().route === 'home') void renderRoute(); });
} else void renderRoute();

function showPassword(shown: boolean): void {
  const reveal = document.getElementById('auth-reveal'), password = document.getElementById('auth-password') as HTMLInputElement | null;
  if (!reveal || !password) return;
  password.type = shown ? 'text' : 'password';
  reveal.setAttribute('aria-pressed', String(shown));
  reveal.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
  reveal.title = shown ? 'Hide password' : 'Show password';
}
document.getElementById('auth-reveal')?.addEventListener('click', (event) => {
  event.preventDefault();
  const password = document.getElementById('auth-password') as HTMLInputElement | null;
  const end = password?.selectionEnd ?? null;
  showPassword(password?.type === 'password');
  password?.focus();
  if (end !== null) password?.setSelectionRange(end, end);
});
document.getElementById('auth-form')?.addEventListener('submit', () => showPassword(false));
window.addEventListener('popstate', () => showPassword(false));
showPassword(false);
