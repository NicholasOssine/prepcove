import { avatarOf, onlineCards, profileUrl, type CardActions } from './sharing.js';
import type { CollectionSummary, Person } from './sharing-types.js';

export interface Profile {
  handle: string; name: string; bio: string; location: string; avatar: string;
  ratings: Partial<Record<RatingKind, number>>;
  links: Partial<Record<LinkKind, string>>;
}
type Relation = 'self' | 'friends' | 'requested' | 'incoming' | 'none';
interface ProfilePage { profile: Profile; relation: Relation; friends: Person[]; collections: CollectionSummary[] }

type RatingKind = 'fide' | 'national'
  | 'lichess_classical' | 'lichess_rapid' | 'lichess_blitz' | 'lichess_bullet'
  | 'chesscom_rapid' | 'chesscom_blitz' | 'chesscom_bullet';
type LinkKind = 'lichess' | 'chesscom' | 'fide' | 'website' | 'youtube' | 'twitch' | 'x';
const RATINGS: [string, [RatingKind, string][]][] = [
  ['FIDE', [['fide', 'FIDE']]],
  ['National', [['national', 'National']]],
  ['Lichess', [['lichess_classical', 'Classical'], ['lichess_rapid', 'Rapid'], ['lichess_blitz', 'Blitz'], ['lichess_bullet', 'Bullet']]],
  ['Chess.com', [['chesscom_rapid', 'Rapid'], ['chesscom_blitz', 'Blitz'], ['chesscom_bullet', 'Bullet']]],
];
const RATING_ICONS: Record<string, string> = {
  fide: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.4 2 3.4 4.3 3.4 7s-1 5-3.4 7c-2.4-2-3.4-4.3-3.4-7S7.6 5 10 3Z"/>',
  national: '<path d="M5 17.500v-15M5 3.500h10.500l-2.5 3.7 2.5 3.800H5"/>',
  classical: '<path d="M5.5 2.500h9M5.5 17.500h9M6.5 2.500c0 4 7 4.5 7 7.500s-7 3.5-7 7.500M13.5 2.500c0 4-7 4.5-7 7.500s7 3.5 7 7.5"/>',
  rapid: '<circle cx="10" cy="11" r="6.5"/><path d="M8 2h4M10 2v2.500M10 7.500V11l2.3 1.6"/>',
  blitz: '<path d="M11.5 2 4.5 11.500H9.500L8.5 18l7-9.500h-5z"/>',
  bullet: '<path d="M2.5 6.500h8.500c3.5 0 5.7 1.7 6.5 3.5-.8 1.8-3 3.5-6.5 3.500H2.500zM6 6.500v7"/>',
};
const LINKS: [LinkKind, string, string, (value: string) => string][] = [
  ['lichess', 'Lichess', 'Username', (value) => `https://lichess.org/@/${encodeURIComponent(value)}`],
  ['chesscom', 'Chess.com', 'Username', (value) => `https://www.chess.com/member/${encodeURIComponent(value)}`],
  ['fide', 'FIDE', 'FIDE ID', (value) => `https://ratings.fide.com/profile/${encodeURIComponent(value)}`],
  ['website', 'Website', 'https://', (value) => value],
  ['youtube', 'YouTube', 'https://youtube.com/@…', (value) => value],
  ['twitch', 'Twitch', 'Username', (value) => `https://www.twitch.tv/${encodeURIComponent(value)}`],
  ['x', 'X', 'Username', (value) => `https://x.com/${encodeURIComponent(value)}`],
];

export interface ProfileContext {
  api: <T>(path: string, body?: object) => Promise<T>;
  signedIn: () => boolean;
  signIn: (resume: () => void, why?: { title: string; text: string }) => void;
  editProfile: () => void;
  cards: () => CardActions;
  saved: (profile: Profile) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label: string, run: () => void, primary = false): HTMLButtonElement {
  const node = el('button', label, primary ? 'btn primary' : 'btn');
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

function personLink(person: Person): HTMLElement {
  const card = el('a', '', 'person-card');
  card.href = profileUrl(person.handle);
  card.dataset.route = 'profile';
  const text = el('span');
  text.append(el('strong', person.name), el('small', '@' + person.handle + (person.location ? ` · ${person.location}` : '')));
  card.append(avatarOf(person, 40), text);
  return card;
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
  const groups = RATINGS.map(([site, kinds]) => [site, kinds.filter(([kind]) => profile.ratings[kind])] as const).filter(([, kinds]) => kinds.length);
  if (groups.length) {
    const list = el('ul', '', 'profile-ratings');
    list.setAttribute('aria-label', 'Ratings');
    for (const [site, kinds] of groups) {
      for (const [kind, label] of kinds) {
        const time = kind.split('_')[1];
        const item = el('li', '', 'rating');
        item.dataset.kind = time ?? 'board';
        const icon = el('span', '', 'rating-icon');
        icon.innerHTML = `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${RATING_ICONS[time ?? kind]}</svg>`;
        const text = el('span', '', 'rating-text');
        text.append(el('strong', String(profile.ratings[kind])), el('small', time ? `${site} ${label.toLowerCase()}` : label));
        item.append(icon, text);
        list.append(item);
      }
    }
    id.append(list);
  }
  const links = LINKS.filter(([kind]) => profile.links[kind]);
  if (links.length) {
    const row = el('div', '', 'profile-links');
    for (const [kind, label, , url] of links) {
      const link = el('a', label);
      link.href = url(profile.links[kind]!);
      link.target = '_blank';
      link.rel = 'noopener noreferrer nofollow';
      link.title = profile.links[kind]!;
      row.append(link);
    }
    id.append(row);
  }
  const actions = el('div', '', 'profile-actions');
  head.append(avatarOf(profile, 104), id, actions);

  const paintRelation = (relation: Relation) => {
    actions.replaceChildren();
    if (relation === 'self') { actions.append(action('Edit profile', context.editProfile)); return; }
    const befriend = (verb: 'add' | 'remove', confirmText?: string) => async () => {
      if (!context.signedIn()) {
        context.signIn(() => location.reload(), { title: `Add ${profile.name} as a friend`, text: 'Create a free account to add friends, see what they share with you and show your own work.' });
        return;
      }
      if (confirmText && !confirm(confirmText)) return;
      try {
        const { relation: next } = await context.api<{ relation: Relation }>(`people/${encodeURIComponent(profile.handle)}/friend`, { action: verb });
        paintRelation(next);
      } catch (error) { actions.append(el('small', (error as Error).message, 'sharing-status')); }
    };
    if (relation === 'none') actions.append(action('Add friend', befriend('add'), true));
    if (relation === 'requested') actions.append(action('Cancel friend request', befriend('remove')));
    if (relation === 'incoming') actions.append(action('Accept friend request', befriend('add'), true), action('Decline', befriend('remove')));
    if (relation === 'friends') {
      const friends = action('Friends', befriend('remove', `Remove ${profile.name} from your friends?`));
      friends.title = 'Click to remove from friends';
      friends.classList.add('is-friend');
      actions.append(friends);
    }
  };
  paintRelation(page.relation);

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
    row.append(...friends.map(personLink));
    people.append(row);
  } else people.append(el('p', page.relation === 'self' ? 'Find people in Discover and add them as friends.' : 'No friends yet.', 'profile-empty'));

  view.replaceChildren(head);
  if (page.relation === 'self') {
    const requests = await context.api<{ incoming: Person[] }>('friends').catch(() => ({ incoming: [] as Person[] }));
    if (requests.incoming.length) {
      const part = el('section', '', 'profile-section');
      part.append(el('h2', 'Friend requests'));
      const list = el('div', '', 'request-list');
      for (const person of requests.incoming) {
        const row = el('div', '', 'request-row');
        const reply = (verb: 'add' | 'remove') => async () => {
          await context.api(`people/${encodeURIComponent(person.handle)}/friend`, { action: verb }).catch(() => undefined);
          void renderProfilePage(view, handle, context, current);
        };
        row.append(personLink(person), action('Accept', reply('add'), true), action('Decline', reply('remove')));
        list.append(row);
      }
      part.append(list);
      view.append(part);
    }
  }
  view.append(shelf, people);
  return profile.name;
}

async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const size = Math.min(256, side);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.86);
}

export async function renderProfileSettings(content: HTMLElement, context: ProfileContext): Promise<void> {
  const head = el('div', '', 'setting-head');
  head.append(el('h2', 'Profile'), el('p', 'How other players see you, and where to find you elsewhere.'));
  content.replaceChildren(head);
  if (!context.signedIn()) {
    const why = { title: 'Make your profile', text: 'Add a photo, your ratings and chess accounts, share your collections and find friends. It is free.' };
    const callout = el('div', '', 'account-callout');
    const copy = el('div');
    copy.append(el('strong', why.title), el('p', why.text));
    callout.append(copy, action('Create account', () => context.signIn(context.editProfile, why), true));
    content.append(callout);
    context.signIn(context.editProfile, why);
    return;
  }
  let profile: Profile;
  try { ({ profile } = await context.api<{ profile: Profile }>('profile')); }
  catch (error) { content.append(el('p', (error as Error).message, 'sharing-status')); return; }

  const form = el('form', '', 'profile-form');
  const view = el('a', 'View your profile', 'btn');
  view.href = profileUrl(profile.handle);
  view.dataset.route = 'profile';
  head.append(view);

  let avatar: string | null = null;
  const photo = el('div', '', 'profile-photo');
  const face = () => avatarOf({ name: profile.name, avatar: avatar ?? profile.avatar }, 76);
  let shown = face();
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp';
  file.hidden = true;
  const change = action('Change photo', () => file.click());
  const remove = action('Remove', () => { avatar = ''; repaint(); });
  const repaint = () => { const next = face(); shown.replaceWith(next); shown = next; remove.hidden = !(avatar ?? profile.avatar); };
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    try { avatar = await shrink(chosen); repaint(); }
    catch { status.textContent = 'That picture could not be read. Try a JPEG or PNG.'; }
  });
  const photoActions = el('div', '', 'sharing-actions');
  photoActions.append(change, remove, file);
  photo.append(shown, photoActions);
  remove.hidden = !profile.avatar;

  const text = (label: string, value: string, attributes: Record<string, string | number | boolean> = {}): readonly [HTMLInputElement, HTMLLabelElement] => {
    const input: HTMLInputElement = el('input');
    input.value = value;
    input.setAttribute('autocorrect', 'off');
    for (const [key, setting] of Object.entries(attributes)) (input as unknown as Record<string, unknown>)[key] = setting;
    const wrap = el('label', label, 'sharing-field');
    wrap.append(input);
    return [input, wrap] as const;
  };
  const [name, nameField] = text('Name', profile.name, { maxLength: 80, required: true, autocomplete: 'name' });
  const [handle, handleField] = text('Username', profile.handle, { maxLength: 24, required: true, pattern: '[A-Za-z0-9_\\-]{3,24}', autocomplete: 'username' });
  const [place, placeField] = text('Location', profile.location, { maxLength: 80, placeholder: 'City or country' });
  const bio = el('textarea');
  bio.maxLength = 600;
  bio.rows = 3;
  bio.spellcheck = true;
  bio.value = profile.bio;
  bio.placeholder = 'What you play, what you are preparing';
  const bioField = el('label', 'About', 'sharing-field');
  bioField.append(bio);

  const ratingGrid = el('div', '', 'rating-fields');
  const rows: [string, [RatingKind, string][]][] = [
    ['', RATINGS.filter(([, kinds]) => kinds.length === 1).flatMap(([, kinds]) => kinds)],
    ...RATINGS.filter(([, kinds]) => kinds.length > 1),
  ];
  const ratingInputs = rows.flatMap(([site, kinds]) => {
    const row = el('fieldset', '', 'rating-row');
    if (site) row.append(el('legend', site));
    const inputs = kinds.map(([kind, label]) => {
      const [input, wrap] = text(label, profile.ratings[kind] ? String(profile.ratings[kind]) : '', { type: 'number', min: '100', max: '3500', step: '1', inputMode: 'numeric' });
      row.append(wrap);
      return [kind, input] as const;
    });
    ratingGrid.append(row);
    return inputs;
  });
  const linkGrid = el('div', '', 'profile-grid');
  const linkInputs = LINKS.map(([kind, label, hint]) => {
    const [input, wrap] = text(label, profile.links[kind] ?? '', { placeholder: hint, maxLength: 200 });
    linkGrid.append(wrap);
    return [kind, input] as const;
  });
  const save = el('button', 'Save profile', 'btn primary');
  save.type = 'submit';
  const status = el('p', '', 'sharing-status');
  status.setAttribute('role', 'status');
  form.append(photo, nameField, handleField, placeField, bioField,
    el('h3', 'Ratings', 'setting-sub'), ratingGrid, el('h3', 'Chess accounts and links', 'setting-sub'), linkGrid, save, status);
  content.append(form);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = 'Saving…';
    try {
      ({ profile } = await context.api<{ profile: Profile }>('profile', {
        name: name.value, handle: handle.value, location: place.value, bio: bio.value,
        ratings: Object.fromEntries(ratingInputs.map(([kind, input]) => [kind, input.value])),
        links: Object.fromEntries(linkInputs.map(([kind, input]) => [kind, input.value])),
        avatar,
      }));
      avatar = null;
      view.href = profileUrl(profile.handle);
      status.textContent = 'Saved.';
      context.saved(profile);
    } catch (error) { status.textContent = (error as Error).message; }
    finally { save.disabled = false; }
  });
}
