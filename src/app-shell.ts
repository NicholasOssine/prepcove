import './shell.css';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const views = {
  home: $('home-view'), library: $('library-view'), workspace: $('workspace-view'),
};

const siteHeader = $('site-header');
const collectionName = $('workspace-collection-name');
const globalSave = $('global-save-state');
const workspaceSave = $('workspace-save-state');
const ACTIVE_COLLECTION = 'pgnreader-active-collection';

type Route = 'home' | 'library' | 'workspace' | 'shared' | 'discover' | 'profile' | 'login' | 'signup' | 'settings' | 'privacy' | 'terms';
let route: Route = 'home';
let currentCollectionId = localStorage.getItem(ACTIVE_COLLECTION) ?? '';
let afterAuth: (() => void) | null = null;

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
    document.title = `${collectionName.textContent || 'Workspace'} - PrepCove`;
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return;
  }

  if (next === 'library') {
    views.library.hidden = false;
    document.title = 'Library - PrepCove';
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

void renderRoute();
