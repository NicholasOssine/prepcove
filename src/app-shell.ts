import './shell.css';

const views = {};

const ACTIVE_COLLECTION = 'pgnreader-active-collection';

type Route = 'home' | 'library' | 'workspace' | 'shared' | 'discover' | 'profile' | 'login' | 'signup' | 'settings' | 'privacy' | 'terms';
let currentCollectionId = localStorage.getItem(ACTIVE_COLLECTION) ?? '';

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
