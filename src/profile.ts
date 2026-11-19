import { avatarOf, onlineCards, type CardActions } from './sharing.js';
import type { CollectionSummary, Person } from './sharing-types.js';

export interface Profile {
  handle: string; name: string; bio: string; location: string; avatar: string;
}
type Relation = 'self' | 'friends' | 'requested' | 'incoming' | 'none';
interface ProfilePage { profile: Profile; relation: Relation; friends: Person[]; collections: CollectionSummary[] }

export interface ProfileContext {
  api: <T>(path: string, body?: object) => Promise<T>;
  cards: () => CardActions;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export async function renderProfilePage(view: HTMLElement, handle: string, context: ProfileContext, current: () => boolean): Promise<string | null> {
  view.replaceChildren(el('p', 'Loading…', 'sharing-status'));
  let page: ProfilePage;
  try { page = await context.api<ProfilePage>('people/' + encodeURIComponent(handle)); }
  catch (error) {
    if (!current()) return null;
    const missing = (error as { status?: number }).status === 404;
    const empty = el('div', '', 'library-empty');
    empty.append(el('h2', missing ? 'No one has that username' : 'This profile could not be opened'),
      el('p', missing ? 'Check the spelling, or search for people in Discover.' : (error as Error).message));
    const discover = el('a', 'Go to Discover', 'btn');
    discover.href = '/discover';
    discover.dataset.route = 'discover';
    empty.append(discover);
    view.replaceChildren(empty);
    return null;
  }
  if (!current()) return null;
  const { profile, friends, collections } = page;
  const head = el('header', '', 'profile-head');
  const id = el('div', '', 'profile-id');
  id.append(el('h1', profile.name), el('p', ['@' + profile.handle, profile.location].filter(Boolean).join(' · '), 'profile-handle'));
  if (profile.bio) id.append(el('p', profile.bio, 'profile-bio'));
  const actions = el('div', '', 'profile-actions');
  head.append(avatarOf(profile, 104), id, actions);

  const shelf = el('section', '', 'profile-section');
  shelf.append(el('h2', 'Collections'));
  if (collections.length) {
    const grid = el('div', '', 'collection-grid');
    onlineCards(grid, collections, { ...context.cards(), hideAuthor: true });
    shelf.append(grid);
  } else shelf.append(el('p', page.relation === 'self'
    ? 'Collections you make public appear here.'
    : `${profile.name} has no collections you can open yet.`, 'profile-empty'));

  const people = el('section', '', 'profile-section');
  const heading = el('h2', 'Friends');
  if (friends.length) heading.append(el('small', String(friends.length)));
  people.append(heading);
  if (friends.length) {
    const row = el('div', '', 'people-row');
    people.append(row);
  } else people.append(el('p', page.relation === 'self' ? 'Find people in Discover and add them as friends.' : 'No friends yet.', 'profile-empty'));

  view.replaceChildren(head);
  view.append(shelf, people);
  return profile.name;
}
