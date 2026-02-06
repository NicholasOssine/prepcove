import './shell.css';

import { coveCover } from './cover.js';
import { searchLibrary, warmLibrarySearch } from './library-search.js';
import { inOrder, placeBeside } from './library-order.js';

import {
  emptyTrash, listDeletedWorkspaces, TRASH_DAYS, listWorkspaces, markWorkspaceOpened,
  permanentlyRemoveWorkspace, restoreDeletedWorkspace, storeWorkspace, trashWorkspace, type StoredWorkspace,
} from './storage.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
import { createSample } from './sample.js';

const views = {
  home: $('home-view'), library: $('library-view'), workspace: $('workspace-view'),
};

const siteHeader = $('site-header');
const libraryGrid = $('library-grid');
const deletedSection = $('recently-deleted');
const deletedGrid = $('deleted-grid');
const libraryFilter = $<HTMLInputElement>('library-filter');
const librarySort = $<HTMLSelectElement>('library-sort');
const SORT_KEY = 'prepcove-library-sort';
const ORDER_KEY = 'prepcove-library-order';
librarySort.value = localStorage.getItem(SORT_KEY) || 'recent';
if (!librarySort.value) librarySort.value = 'recent';
const collectionName = $('workspace-collection-name');
const globalSave = $('global-save-state');
const workspaceSave = $('workspace-save-state');
const ACTIVE_COLLECTION = 'pgnreader-active-collection';

type Route = 'home' | 'library' | 'workspace' | 'shared' | 'discover' | 'profile' | 'login' | 'signup' | 'settings' | 'privacy' | 'terms';
let route: Route = 'home';
let currentCollectionId = localStorage.getItem(ACTIVE_COLLECTION) ?? '';
let afterAuth: (() => void) | null = null;
let openDeleted = false;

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
  return `/${next}`;
}

function navigate(next: Route, id?: string, replace = false): void {
  const path = routePath(next, id);
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState']({}, '', path);
  void renderRoute(next, id);
}

async function renderRoute(next = pathRoute().route, id = pathRoute().id): Promise<void> {
  const fromShared = route === 'shared' || document.body.classList.contains('shared-workspace');
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('.sharing-dialog[open]')) dialog.close();
  if (next !== 'login' && next !== 'signup') afterAuth = null;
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
    $('workspace-save-state').textContent = 'Saved on this device';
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

  if (next === 'library') {
    views.library.hidden = false;
    document.title = 'Library - PrepCove';
    await renderLibrary();
  }
  if (next === 'home') {
    views.home.hidden = false;
    document.title = 'PrepCove';
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openWorkspace(id = currentCollectionId): void {
  navigate('workspace', id || localStorage.getItem(ACTIVE_COLLECTION) || 'current');
}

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

async function togglePinned(workspace: StoredWorkspace): Promise<void> {
  await storeWorkspace({ ...workspace, pinned: !workspace.pinned });
  await renderLibrary();
}

function coverIndex(workspace: StoredWorkspace): number {
  if (Number.isInteger(workspace.coverColour)) return Math.max(0, Math.min(5, workspace.coverColour!));
  return [...`${workspace.id}${workspace.name ?? ''}`].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 6;
}

function collectionCard(workspace: StoredWorkspace): HTMLElement {
  const card = document.createElement('article');
  card.className = 'collection-card';
  card.dataset.search = (workspace.name ?? '').toLowerCase();
  card.dataset.id = workspace.id;
  card.dataset.name = workspace.name || 'Untitled collection';
  card.dataset.pinned = String(Boolean(workspace.pinned));
  const groups = new Set(workspace.chapters.map((chapter) => chapter.group).filter(Boolean));
  const title = workspace.name || 'Untitled collection';
  card.innerHTML = `
    <button class="collection-card-main" type="button" aria-label="Open ${escapeHtml(title)}">
      ${coveCover(coverIndex(workspace))}
      <span class="collection-copy"><strong>${escapeHtml(title)}</strong><small>${workspace.chapters.length.toLocaleString()} ${workspace.chapters.length === 1 ? 'entry' : 'entries'}${groups.size ? ` · ${groups.size} ${groups.size === 1 ? 'group' : 'groups'}` : ''}</small><em>${creationDate(workspace)} · ${relativeTime(workspace.openedAt)}</em>${workspace.attribution ? `<small>From ${escapeHtml(workspace.attribution.title)} by ${escapeHtml(workspace.attribution.author)} · rev. ${workspace.attribution.revision}</small>` : ''}</span>
    </button>
    <div class="collection-card-foot"><button class="card-pin${workspace.pinned ? ' active' : ''}" type="button" aria-pressed="${Boolean(workspace.pinned)}" aria-label="${workspace.pinned ? 'Unpin' : 'Pin'} ${escapeHtml(title)}" title="${workspace.pinned ? 'Unpin collection' : 'Pin collection'}">${icon('M7 3h6l-.8 4 2.8 3v1H5v-1l2.8-3L7 3Zm3 8v6')}</button><span class="card-grip" aria-hidden="true" title="Drag to reorder">⠿</span><button class="card-menu" type="button" aria-label="Options for ${escapeHtml(title)}">${icon('M4.5 10h.01M10 10h.01M15.5 10h.01')}</button></div>`;
  card.querySelector('.collection-card-main')!.addEventListener('click', () => openWorkspace(workspace.id));
  card.querySelector('.card-pin')!.addEventListener('click', () => void togglePinned(workspace));
  card.querySelector('.card-menu')!.addEventListener('click', (event) => openCardMenu(event.currentTarget as HTMLElement, workspace));
  return card;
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
  document.body.appendChild(popover);
  const rect = anchor.getBoundingClientRect();
  popover.style.top = `${Math.min(innerHeight - popover.offsetHeight - 12, rect.bottom + 7)}px`;
  popover.style.left = `${Math.max(12, rect.right - popover.offsetWidth)}px`;
  popover.addEventListener('click', async (event) => {
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.action;
    popover.remove();
    if (action === 'open') openWorkspace(workspace.id);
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
  picker.innerHTML = `<strong>Collection cover</strong><div>${Array.from({ length: 6 }, (_, colour) => `<button type="button" data-cover-colour="${colour}" aria-label="Choose cover colour ${colour + 1}" aria-pressed="${coverIndex(workspace) === colour}">${coveCover(colour, 'mini')}</button>`).join('')}</div><small>The cover identifies this collection. Group colours inside it stay unchanged.</small>`;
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
    await renderLibrary();
  });
}

let libraryRun = 0;
async function renderLibrary(): Promise<void> {
  const run = ++libraryRun;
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
      await permanentlyRemoveWorkspace(item.id); await renderLibrary();
    });
    return row;
  }));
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
window.addEventListener('popstate', () => void renderRoute());

$('workspace-library').addEventListener('click', () => navigate('library'));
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
  await emptyTrash();
  openDeleted = false;
  $('deleted-toggle').setAttribute('aria-expanded', 'false');
  await renderLibrary();
});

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
  navigate('workspace', (event as CustomEvent<{ id: string }>).detail.id);
});
document.addEventListener('prepcove:saving', () => { globalSave.textContent = 'Saving…'; });
document.addEventListener('prepcove:saved', (event) => {
  globalSave.textContent = 'Saved on this device';
});
document.addEventListener('prepcove:save-error', () => { globalSave.textContent = workspaceSave.textContent = 'Could not save'; });

$('hero-sample').addEventListener('click', () => void createSample().then(() => openWorkspace('prepcove-sample')));
void renderRoute();
