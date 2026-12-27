import { download, safeName } from './export.js';
import { taggedOpening, tagOpening, currentSharedPosition, goToSharedPosition, onlineLink, setOnlineLink, sharingSnapshot } from './main.js';
import { listWorkspaces, storeWorkspace, type StoredWorkspace } from './storage.js';
import { infoTip } from './tip.js';
import { coveCover, defaultCover } from './cover.js';
import { cardTagLine, factsText, openingAutocomplete } from './tag-ui.js';
import { openingNamed } from '../server/tags.mjs';
import type { CollectionSnapshot, CollectionSummary, CollectionVisibility, Person, SharedCollection, SharedPosition } from './sharing-types.js';

const accessOptions: [CollectionVisibility, string, string][] = [
  ['private', 'Private', 'Only you and your collaborators.'],
  ['unlisted', 'Unlisted', 'Anyone with the link.'],
  ['public', 'Public', 'Anyone, and it is listed in Discover.'],
];
const hasOpenLink = (option: CollectionVisibility) => option === 'public' || option === 'unlisted';
class CollectionRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Member = Person & { id: string };
type Feedback = { id: number; author: string; kind: string; body: string; entry: number; path: string; canRemove: boolean };
const shareDialog = document.querySelector<HTMLDialogElement>('#share-dialog')!;
const feedbackDialog = document.querySelector<HTMLDialogElement>('#feedback-dialog')!;
const viewerId = crypto.randomUUID();
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The collection service is unavailable.';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label: string, action: () => void, kind: '' | 'primary' | 'quiet' | 'danger' = ''): HTMLButtonElement {
  const node = el('button', label, kind === 'primary' ? 'btn primary' : kind === 'quiet' ? 'text-btn' : kind === 'danger' ? 'text-btn danger-text' : 'btn');
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function dialogHeading(dialog: HTMLDialogElement, id: string, title: string): void {
  const header = el('header', '', 'sharing-dialog-head');
  const heading = el('h2', title);
  heading.id = id;
  const close = el('button', '', 'icon-btn');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = '<svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.8 5.8 8.4 8.4M14.2 5.8l-8.4 8.4"/></svg>';
  close.addEventListener('click', () => dialog.close());
  header.append(heading, close);
  dialog.replaceChildren(header);
  if (!dialog.open) dialog.showModal();
}

function field(label: string, control: HTMLElement): HTMLLabelElement {
  const wrapper = el('label', label, 'sharing-field');
  wrapper.append(control);
  return wrapper;
}

function select(options: [string, string][], value: string): HTMLSelectElement {
  const list = el('select');
  for (const [key, label] of options) list.add(new Option(label, key));
  list.value = value;
  return list;
}

function checkbox(label: string, checked: boolean, tip?: string): [HTMLInputElement, HTMLLabelElement] {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  const wrapper = el('label', '', 'sharing-check');
  wrapper.append(input, label);
  if (tip) wrapper.append(infoTip(tip));
  return [input, wrapper];
}

function section(title: string, tip?: string): HTMLElement {
  const part = el('section', '', 'sharing-section');
  const heading = el('h3', title);
  if (tip) heading.append(infoTip(tip));
  part.append(heading);
  return part;
}

export function accessChoice(value: CollectionVisibility, change?: (value: CollectionVisibility) => void): [() => CollectionVisibility, HTMLElement] {
  const group = el('div', '', 'access-choice');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Who can open it');
  const name = 'access-' + Math.random().toString(36).slice(2);
  for (const [key, label, about] of accessOptions) {
    const option = el('label', '', 'access-option');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = name;
    radio.value = key;
    radio.checked = key === value;
    radio.addEventListener('change', () => change?.(key));
    const text = el('span');
    text.append(el('strong', label), el('small', about));
    option.append(radio, text);
    group.append(option);
  }
  return [() => group.querySelector<HTMLInputElement>('input:checked')!.value as CollectionVisibility, group];
}

export function avatarOf(person: Pick<Person, 'name' | 'avatar'>, size = 28): HTMLElement {
  const face = el('span', '', 'avatar');
  face.style.setProperty('--size', size + 'px');
  if (person.avatar) {
    const image = el('img');
    image.src = person.avatar;
    image.alt = '';
    face.append(image);
  } else face.textContent = (person.name || '?').slice(0, 1).toUpperCase();
  return face;
}

export function collectionUrl(id: string, revision?: number, position?: SharedPosition): URL {
  const url = new URL('/shared/' + encodeURIComponent(id), location.origin);
  const anchor = new URLSearchParams();
  if (revision && position && position.path.length <= 2048) {
    anchor.set('rev', String(revision));
    anchor.set('entry', String(position.entry));
    if (position.path) anchor.set('move', position.path);
  }
  url.hash = anchor.toString();
  return url;
}

export const profileUrl = (handle: string) => '/u/' + encodeURIComponent(handle);

function showLink(container: HTMLElement, url: URL, text: string): void {
  const output = el('input');
  output.readOnly = true;
  output.value = url.href;
  output.setAttribute('aria-label', text);
  const copy = button('Copy link', () => {
    output.select();
    void navigator.clipboard?.writeText(output.value).then(() => { copy.textContent = 'Copied'; }).catch(() => undefined);
  });
  container.replaceChildren(output, copy);
  container.hidden = false;
}

function copyText(text: string, control: HTMLElement): Promise<boolean> {
  const label = control.textContent;
  return (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error())).then(() => {
    control.textContent = 'Copied';
    setTimeout(() => { control.textContent = label; }, 1600);
    return true;
  }).catch(() => false);
}

function footer(left: HTMLElement[], right: HTMLElement[]): HTMLElement {
  const row = el('div', '', 'sharing-footer');
  const start = el('div', '', 'sharing-footer-start');
  start.append(...left);
  row.append(start, ...right);
  return row;
}

const svg = (path: string): string => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`;
const STAR = 'M10 2.9l2.2 4.5 4.9.7-3.6 3.5.9 4.9L10 14.2l-4.4 2.3.9-4.9-3.6-3.5 4.9-.7z';

export interface CardActions {
  me?: string | null;
  favourite?: (collection: CollectionSummary) => Promise<boolean | undefined>;
  copy?: (collection: CollectionSummary) => Promise<void>;
  exportPgn?: (collection: CollectionSummary) => Promise<void>;
  hideAuthor?: boolean;
}

export function onlineCards(container: HTMLElement, collections: CollectionSummary[], actions: CardActions = {}): void {
  container.replaceChildren(...collections.map((collection) => {
    const mine = Boolean(actions.me && collection.authorHandle === actions.me);
    const card = el('article', '', 'collection-card online-card');
    const main = el('div', '', 'collection-card-main');
    main.insertAdjacentHTML('beforeend', coveCover(collection.coverColour ?? defaultCover(collection.id)));
    const copy = el('span', '', 'collection-copy');
    const title = el('a', collection.title, 'card-title');
    title.href = collectionUrl(collection.id).pathname;
    title.dataset.route = 'shared';
    copy.append(title);
    if (!actions.hideAuthor) {
      const by = el('small', 'by ', 'card-author');
      const author = el('a', collection.authorHandle ? '@' + collection.authorHandle : collection.author);
      if (collection.authorHandle) { author.href = profileUrl(collection.authorHandle); author.dataset.route = 'profile'; }
      by.append(author);
      copy.append(by);
    }
    const entries = `${collection.entries.toLocaleString()} ${collection.entries === 1 ? 'entry' : 'entries'}`;
    const side = collection.side === 'white' || collection.side === 'black' || collection.side === 'both' ? collection.side : undefined;
    copy.append(el('small', factsText(side, collection.lines, ...(collection.lines ? [] : [collection.entries ? entries : 'No moves yet'])), 'card-facts'));
    card.title = `${collection.title}\n${entries}`;
    const note = mine && collection.visibility !== 'public' ? accessOptions.find(([key]) => key === collection.visibility)![1]
      : !mine && collection.visibility === 'private' ? 'Shared with you' : '';
    if (note) copy.append(el('em', note));
    main.append(copy);

    const foot = el('div', '', 'collection-card-foot');
    foot.append(cardTagLine(collection.tags, collection.openings) ?? el('span', '', 'card-tag-line'));
    const stars = () => collection.favourites ? collection.favourites.toLocaleString() : '';
    const starred = () => `${stars() || 'No'} ${collection.favourites === 1 ? 'favourite' : 'favourites'}`;
    if (actions.favourite && !mine && hasOpenLink(collection.visibility)) {
      const star = el('button', '', 'card-star');
      star.type = 'button';
      const paint = () => {
        star.classList.toggle('active', Boolean(collection.saved));
        star.setAttribute('aria-pressed', String(Boolean(collection.saved)));
        const label = collection.saved ? 'Remove from favourites' : 'Add to favourites';
        star.setAttribute('aria-label', `${label}: ${collection.title}. ${starred()}`);
        star.title = label;
        star.lastElementChild!.textContent = stars();
      };
      star.innerHTML = svg(STAR) + '<span></span>';
      paint();
      star.addEventListener('click', async () => {
        star.disabled = true;
        try {
          const saved = await actions.favourite!(collection);
          if (saved !== undefined) { collection.saved = saved; paint(); }
        } finally { star.disabled = false; }
      });
      foot.append(star);
    }
    if (mine && collection.favourites) {
      const total = el('span', '', 'card-star card-stars');
      total.innerHTML = svg(STAR) + '<span></span>';
      total.lastElementChild!.textContent = stars();
      total.title = starred();
      total.setAttribute('role', 'img');
      total.setAttribute('aria-label', starred());
      foot.append(total);
    }
    const more = el('button', '', 'card-menu');
    more.type = 'button';
    more.setAttribute('aria-label', `Options for ${collection.title}`);
    more.innerHTML = svg('M4.5 10h.01M10 10h.01M15.5 10h.01');
    more.addEventListener('click', () => cardMenu(more, collection, actions, mine));
    foot.append(more);
    card.append(main, foot);
    return card;
  }));
}

function cardMenu(anchor: HTMLElement, collection: CollectionSummary, actions: CardActions, mine: boolean): void {
  document.querySelector('.product-popover')?.remove();
  const popover = el('div', '', 'product-popover');
  const item = (label: string, path: string, run: () => void | Promise<void>) => {
    const button = el('button');
    button.type = 'button';
    button.innerHTML = svg(path);
    button.append(label);
    button.addEventListener('click', () => { popover.remove(); void run(); });
    popover.append(button);
  };
  item('Open', 'M4 10h12M11 5l5 5-5 5', () => anchor.closest('.online-card')?.querySelector<HTMLAnchorElement>('.card-title')?.click());
  if (hasOpenLink(collection.visibility)) item('Copy link', 'M8.5 11.5l3-3M7 13.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l3-3a2.5 2.5 0 0 1 3.5 0M13 6.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-3 3a2.5 2.5 0 0 1-3.5 0',
    () => navigator.clipboard.writeText(collectionUrl(collection.id).href).then(() => notice('Link copied')).catch(() => notice('Could not copy the link')));
  if (collection.allowCopy || mine) {
    if (actions.copy) item('Save as my own collection', 'M7 6V4h8a1 1 0 0 1 1 1v8h-2M5 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z', () => actions.copy!(collection));
    if (actions.exportPgn) item('Export PGN', 'M10 3v9M6.5 8.5 10 12l3.5-3.5M4 16h12', () => actions.exportPgn!(collection));
  }
  document.body.append(popover);
  const rect = anchor.getBoundingClientRect();
  popover.style.top = `${Math.min(innerHeight - popover.offsetHeight - 12, rect.bottom + 7)}px`;
  popover.style.left = `${Math.max(12, rect.right - popover.offsetWidth)}px`;
  const away = (event: Event) => {
    if (popover.contains(event.target as Node) || event.target === anchor) return;
    popover.remove();
    document.removeEventListener('pointerdown', away, true);
  };
  document.addEventListener('pointerdown', away, true);
}

const notice = (detail: string): void => { window.dispatchEvent(new CustomEvent('prepcove:sharing-notice', { detail })); };

function snapshotWorkspace(snapshot: CollectionSnapshot, collection: CollectionSummary, id: string): StoredWorkspace {
  const now = Date.now();
  return {
    id, name: snapshot.name || collection.title, groups: snapshot.groups ?? [], side: snapshot.side, coverColour: snapshot.coverColour,
    ...(snapshot.tags ? { tags: snapshot.tags } : {}), ...(snapshot.openings ? { openings: snapshot.openings } : {}),
    chapters: snapshot.chapters.map((chapter) => ({ uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side, pgn: chapter.pgn })),
    currentIndex: 0, createdAt: now, updatedAt: now, online: { id: collection.id, revision: collection.revision },
  };
}

export function createSharing(apiUrl: string, openLocal: (id: string) => void, requireAccount: (resume: () => void, reason?: string) => boolean) {
  async function request<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(`${apiUrl}/collections/${path}`, {
      credentials: 'include', cache: 'no-store',
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new CollectionRequestError(response.status, data?.message || 'The collection service is unavailable.');
    return data as T;
  }

  async function manage(localId: string, choice?: CollectionVisibility, logIn?: (choice: CollectionVisibility) => void): Promise<void> {
    dialogHeading(shareDialog, 'share-title', 'Visibility');
    if (logIn) { renderSettings(localId, null, choice, logIn); return; }
    const status = el('p', 'Loading…', 'sharing-status');
    status.setAttribute('role', 'status');
    shareDialog.append(status);
    try {
      const link = await onlineLink(localId);
      const { collection, role } = await request<{ collection: CollectionSummary | null; role: 'owner' | 'collaborator' }>(
        'mine?' + new URLSearchParams({ local: localId, ...(link ? { online: link.id } : {}) }));
      if (!status.isConnected || !shareDialog.open) return;
      if (collection && role === 'collaborator') {
        if (link?.id !== collection.id) await linkTo(localId, collection);
        renderCollaborating(localId, collection);
      }
      else renderSettings(localId, collection, choice);
    } catch (error) { status.textContent = errorText(error); }
  }

  async function publish(localId: string, settings: object): Promise<CollectionSummary> {
    const snapshot = await sharingSnapshot(localId);
    const { collection } = await request<{ collection: CollectionSummary }>('publish', {
      localId, snapshot, side: snapshot.chapters.some((chapter) => chapter.side) ? 'both' : snapshot.side, revision: 0, ...settings,
    });
    await linkTo(localId, collection);
    return collection;
  }

  async function linkTo(localId: string, collection: CollectionSummary): Promise<void> {
    await setOnlineLink(localId, { id: collection.id, revision: collection.revision, owner: true });
    document.dispatchEvent(new CustomEvent('prepcove:online-linked', { detail: { id: localId } }));
  }

  function collaboratorsSection(existing: CollectionSummary | null, ensure: () => Promise<CollectionSummary>, status: HTMLElement, owner: boolean, created?: () => void): HTMLElement {
    const part = section(owner ? 'Collaborators' : 'People with access', 'Collaborators can open and edit this collection, whatever its visibility. Their edits and yours appear for everyone as you make them.');
    const list = el('div', '', 'sharing-people');
    const ownerRow = !owner && existing?.authorHandle ? [{ id: '', name: existing.author, handle: existing.authorHandle, avatar: '', owner: true }] : [];
    const paint = (members: Member[]) => {
      list.replaceChildren(...[...ownerRow, ...members].map((member) => {
        const row = el('div', '', 'sharing-person');
        const name = el('a', member.name);
        name.href = profileUrl(member.handle);
        name.dataset.route = 'profile';
        const who = el('span');
        who.append(name, el('small', '@' + member.handle + ('owner' in member ? ' · Owner' : '')));
        row.append(avatarOf(member), who);
        if (owner) row.append(button('Remove', async () => {
          try { await request(existing!.id + '/revoke', { memberId: member.id }); paint(members.filter((item) => item !== member)); }
          catch (error) { status.textContent = errorText(error); }
        }, 'quiet'));
        return row;
      }));
      list.hidden = !members.length;
    };
    list.hidden = true;
    if (owner) {
      const form = el('form', '', 'add-person');
      const who = el('input');
      who.placeholder = 'Email or username';
      who.setAttribute('aria-label', 'Email or username');
      who.autocomplete = 'off';
      who.setAttribute('autocorrect', 'off');
      const add = el('button', 'Add collaborator', 'btn');
      add.type = 'submit';
      form.append(who, add);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!who.value.trim()) return;
        add.disabled = true;
        try {
          const first = !existing;
          existing = existing ?? await ensure();
          const { members } = await request<{ members: Member[] }>(existing.id + '/add-member', { who: who.value.trim() });
          who.value = '';
          paint(members);
          if (first && created) created();
          shareDialog.querySelector('.sharing-status')!.textContent = 'Added. They can find it in My Cove, under Shared with you.';
        } catch (error) { status.textContent = errorText(error); }
        finally { add.disabled = false; }
      });
      part.append(form);
    }
    part.append(list);
    if (owner) {
      const invite = el('div', '', 'invite-row');
      const text = el('span');
      text.append(el('strong', 'Or invite with a link'), el('small', 'Anyone who opens it can edit.'));
      const link = el('div', '', 'sharing-link');
      link.hidden = true;
      const fetchLink = async (reset: boolean) => {
        const first = !existing;
        existing = existing ?? await ensure();
        const { invite: key } = await request<{ invite: string }>(existing.id + '/invite-link', reset ? { reset: true } : {});
        const url = collectionUrl(existing.id);
        url.hash = 'invite=' + key;
        if (first && created) { created(); return null; }
        return url;
      };
      const make = button('Copy invite link', async () => {
        make.disabled = true;
        try {
          const url = await fetchLink(false);
          if (!url) return;
          showLink(link, url, 'Invite link');
          make.replaceWith(reset);
          status.textContent = await copyText(url.href, link.querySelector('button')!) ? 'Invite link copied.' : '';
        } catch (error) { status.textContent = errorText(error); make.disabled = false; }
      });
      const reset = button('New link', async () => {
        if (!confirm('Make a new invite link? The old one stops working. People who already joined keep their access.')) return;
        try {
          const url = await fetchLink(true);
          if (url) { showLink(link, url, 'Invite link'); status.textContent = 'New invite link made. The old one no longer works.'; }
        } catch (error) { status.textContent = errorText(error); }
      }, 'quiet');
      invite.append(text, make);
      part.append(invite, link);
    }
    if (existing) void request<{ members: Member[] }>(existing.id + '/members').then(({ members }) => paint(members)).catch(() => undefined);
    return part;
  }

  function renderSettings(localId: string, existing: CollectionSummary | null, choice?: CollectionVisibility, logIn?: (choice: CollectionVisibility) => void): void {
    dialogHeading(shareDialog, 'share-title', 'Visibility');
    const form = el('form', '', 'sharing-form');
    form.id = 'visibility-form';
    const options = el('div', '', 'sharing-options');
    const opening = el('input');
    opening.placeholder = 'For example, Sicilian Defence';
    opening.maxLength = 120;
    opening.value = openingNamed(existing?.opening ?? '') || '';
    const openingField = field('Opening (optional)', opening);
    let named = opening.value;
    void taggedOpening(localId).then((name) => { if (name && opening.value === named) opening.value = named = name; }).catch(() => undefined);
    openingAutocomplete(opening, (name) => { opening.value = name; opening.setCustomValidity(''); });
    const [allowCopy, copyLabel] = checkbox('Let others download the PGN or save their own copy',
      existing && existing.visibility !== 'private' ? existing.allowCopy : true);
    const [live, liveLabel] = checkbox('Keep everyone on the same position', existing?.live ?? false,
      'On the online page, entries you open, moves you make and arrows you draw show on everyone’s board. Collaborators can lead too.');
    const submit = el('button', 'Save', 'btn primary');
    submit.type = 'submit';
    submit.setAttribute('form', form.id);
    const viewLink = button('Copy link', () => { if (existing) void copyText(collectionUrl(existing.id).href, viewLink); }, 'quiet');
    viewLink.classList.add('access-link');
    let who: HTMLElement;
    const arrange = (value: CollectionVisibility) => {
      openingField.hidden = value !== 'public';
      copyLabel.hidden = value === 'private';
      if (existing && hasOpenLink(value) && value === existing.visibility) who?.querySelector('input:checked')?.closest('.access-option')?.append(viewLink);
      else viewLink.remove();
      submit.textContent = logIn && value !== 'private' ? 'Log in to save' : 'Save';
    };
    const [visibility, group] = accessChoice(choice ?? existing?.visibility ?? 'private', arrange);
    who = group;
    options.append(openingField, copyLabel, liveLabel);
    const status = el('p', '', 'sharing-status');
    status.setAttribute('role', 'status');
    form.append(who, options);
    arrange(visibility());

    const settings = () => ({ visibility: visibility(), allowCopy: allowCopy.checked, live: live.checked, opening: openingNamed(opening.value) || opening.value });
    const checkOpening = () => {
      opening.setCustomValidity(visibility() === 'public' && opening.value.trim() && !openingNamed(opening.value) ? 'Choose an opening from the list.' : '');
    };
    opening.addEventListener('input', () => opening.setCustomValidity(''));
    const firstCopy = async () => {
      checkOpening();
      if (!form.reportValidity()) throw new Error('Choose an opening from the list, or leave it empty.');
      const { collection: online } = await request<{ collection: CollectionSummary | null }>('mine?' + new URLSearchParams({ local: localId }));
      const collection = online
        ? (await request<{ collection: CollectionSummary }>(online.id + '/settings', settings())).collection
        : await publish(localId, settings());
      if (online) await linkTo(localId, collection);
      existing = collection;
      document.dispatchEvent(new Event('prepcove:online-library-changed'));
      return collection;
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const value = visibility();
      if (!existing && value === 'private') { shareDialog.close(); return; }
      if (logIn) { shareDialog.close(); logIn(value); return; }
      checkOpening();
      if (!form.reportValidity()) return;
      if (value === 'public') await tagOpening(localId, opening.value, named).then(() => { named = opening.value; }).catch(() => undefined);
      submit.disabled = true;
      status.textContent = 'Saving…';
      try {
        if (!existing) await firstCopy();
        else Object.assign(existing, (await request<{ collection: CollectionSummary }>(existing.id + '/settings', settings())).collection);
        document.dispatchEvent(new Event('prepcove:online-library-changed'));
        shareDialog.close();
      } catch (error) { status.textContent = errorText(error); submit.disabled = false; }
    });
    const parts: HTMLElement[] = [form];
    if (!logIn) parts.push(collaboratorsSection(existing, firstCopy, status, true, () => renderSettings(localId, existing)));
    const left: HTMLElement[] = [];
    if (existing) {
      void onlineLink(localId).then((online) => { if (online?.id !== existing!.id) void linkTo(localId, existing!); });
    }
    shareDialog.append(...parts, status, footer(left, [submit]));
  }

  function renderCollaborating(localId: string, collection: CollectionSummary): void {
    dialogHeading(shareDialog, 'share-title', 'Collaborating');
    const status = el('p', '', 'sharing-status');
    status.setAttribute('role', 'status');
    shareDialog.append(
      el('p', `You are editing ${collection.author}’s collection. Everyone’s changes appear as they are made.`, 'sharing-about'),
      collaboratorsSection(collection, async () => collection, status, false),
      status,
      footer([button('Leave this collection…', async () => {
        if (!confirm(`Stop collaborating on “${collection.title}”? You keep this copy as your own collection.`)) return;
        try {
          await request(collection.id + '/leave', {});
          await setOnlineLink(localId, undefined);
          document.dispatchEvent(new CustomEvent('prepcove:online-linked', { detail: { id: localId } }));
          shareDialog.close();
          document.dispatchEvent(new Event('prepcove:online-library-changed'));
        } catch (error) { status.textContent = errorText(error); }
      }, 'danger')], []),
    );
  }

  async function saveAccess(collection: CollectionSummary, value: CollectionVisibility, status: HTMLElement, redraw: () => void): Promise<void> {
    status.textContent = 'Saving…';
    try {
      const { collection: updated } = await request<{ collection: CollectionSummary }>(collection.id + '/settings', { visibility: value });
      Object.assign(collection, updated);
      if (!status.isConnected || !shareDialog.open) return;
      redraw();
      shareDialog.querySelector('.sharing-status')!.textContent = 'Saved.';
    } catch (error) { status.textContent = errorText(error); }
  }

  async function editLocally(shared: SharedCollection): Promise<void> {
    const { collection, snapshot } = shared;
    const workspaces = await listWorkspaces();
    const mine = workspaces.find((workspace) => (shared.localId && workspace.id === shared.localId) || workspace.online?.id === collection.id);
    shareDialog.close();
    if (mine) {
      if (mine.online?.id !== collection.id) await storeWorkspace({ ...mine, online: { id: collection.id, revision: 0, owner: shared.owner } });
      openLocal(mine.id);
      return;
    }
    const id = crypto.randomUUID();
    await storeWorkspace(snapshotWorkspace(snapshot, collection, id));
    openLocal(id);
  }

  function tools(shared: SharedCollection): void {
    const { collection } = shared;
    dialogHeading(shareDialog, 'share-title', collection.title);
    const status = el('p', '', 'sharing-status');
    status.setAttribute('role', 'status');
    const byline = el('p', '', 'sharing-about details-byline');
    const facts = [`${collection.entries.toLocaleString()} ${collection.entries === 1 ? 'entry' : 'entries'}`,
      `updated ${new Date(collection.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`].join(' · ');
    if (collection.authorHandle) {
      const author = el('a', collection.author);
      author.href = profileUrl(collection.authorHandle);
      author.dataset.route = 'profile';
      byline.append('By ', author, ` · ${facts}`);
    } else byline.textContent = `By ${collection.author} · ${facts}`;
    let main: HTMLButtonElement | null = null;
    if (shared.canEdit) main = button(shared.owner ? 'Edit in My Cove' : 'Edit', () => void editLocally(shared), 'primary');
    else if (collection.allowCopy) main = button('Save as my own collection', async () => {
      try { shareDialog.close(); await saveCopy(shared, currentSharedPosition().entry); }
      catch (error) { status.textContent = errorText(error); }
    }, 'primary');
    main?.classList.add('details-main');
    const tiles = el('div', '', 'details-tiles');
    const tile = (label: string, path: string, action: (label: HTMLElement) => void) => {
      const node = el('button', '', 'details-tile');
      node.type = 'button';
      node.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`;
      const text = el('span', label);
      node.append(text);
      node.addEventListener('click', () => action(text));
      tiles.append(node);
    };
    if (collection.allowCopy || shared.canEdit) tile('Export PGN', 'M10 3.5v9M6.4 9 10 12.6 13.6 9M4 15.5h12', () => downloadPgn(shared));
    if (hasOpenLink(collection.visibility)) tile('Copy link', 'M8.4 11.6a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9M11.6 8.4a3 3 0 0 0-4.2 0L4.8 11a3 3 0 0 0 4.2 4.2l.9-.9', (text) => void copyText(collectionUrl(collection.id).href, text));
    if (collection.visibility !== 'private' || !shared.owner || collection.collaborators) tile('Copy position link', 'M3.5 3.5h13v13h-13zM3.5 10h13M10 3.5v13', () => positionLink(shared));
    if (shared.canComment) tile('Feedback', 'M4.2 4.1h11.6a1.7 1.7 0 0 1 1.7 1.7v6.5a1.7 1.7 0 0 1-1.7 1.7H9l-4.4 3v-3.2a1.7 1.7 0 0 1-1.4-1.7V5.8a1.7 1.7 0 0 1 1-1.7Z', () => { shareDialog.close(); void feedback(shared); });
    shareDialog.append(byline, ...(main ? [main] : []), tiles);
    if (shared.owner) {
      const [, who] = accessChoice(collection.visibility, (value) => void saveAccess(collection, value, status, () => tools(shared)));
      const part = section('Who can open it');
      part.append(who);
      shareDialog.append(part);
      if (hasOpenLink(collection.visibility)) {
        const copy = button('Copy link', () => void copyText(collectionUrl(collection.id).href, copy), 'quiet');
        copy.classList.add('access-link');
        who.querySelector('input:checked')?.closest('.access-option')?.append(copy);
      }
    }
    shareDialog.append(status);
  }

  function positionLink(shared: SharedCollection): void {
    dialogHeading(shareDialog, 'share-title', 'Link to this position');
    const output = el('div', '', 'sharing-link');
    shareDialog.append(output);
    showLink(output, collectionUrl(shared.collection.id, shared.collection.revision, currentSharedPosition()), 'Position link');
  }

  async function feedback(shared: SharedCollection, positionOnly = false): Promise<void> {
    const { collection } = shared;
    const position = currentSharedPosition();
    dialogHeading(feedbackDialog, 'feedback-title', 'Collection feedback');
    const status = el('p', '', 'sharing-status');
    status.setAttribute('role', 'status');
    if (!shared.canComment) {
      status.textContent = 'Only the owner and invited collaborators can see or leave feedback.';
      feedbackDialog.append(status);
      return;
    }
    const form = el('form', '', 'sharing-form');
    const body = el('textarea');
    body.maxLength = 2000;
    body.spellcheck = true;
    body.required = true;
    body.rows = 3;
    const kind = select([['comment', 'Comment'], ['suggestion', 'Suggestion']], 'comment');
    const send = el('button', 'Post feedback', 'btn primary');
    send.type = 'submit';
    form.append(field('Type', kind), field('Message', body), send);
    const list = el('div', '', 'sharing-feedback-list');
    feedbackDialog.append(el('p', position.label), form, status,
      button(positionOnly ? 'Show all feedback' : 'Show feedback at this move', () => void feedback(shared, !positionOnly)), list);
    async function refresh(): Promise<void> {
      try {
        const query = positionOnly ? '?' + new URLSearchParams({ entry: String(position.entry), path: position.path }) : '';
        const { feedback: items } = await request<{ feedback: Feedback[] }>(collection.id + '/feedback' + query);
        list.replaceChildren();
        if (!items.length) list.append(el('p', 'No feedback yet.'));
        for (const item of items) {
          const row = el('article', '', 'sharing-feedback-item');
          row.append(el('strong', `${item.author} · ${item.kind}`), el('p', item.body),
            button('Go to position', () => { feedbackDialog.close(); goToSharedPosition(item); }));
          if (item.canRemove) row.append(button('Remove', async () => {
            try { await request(collection.id + '/remove-feedback', { feedbackId: item.id }); await refresh(); }
            catch (error) { status.textContent = errorText(error); }
          }));
          list.append(row);
        }
      } catch (error) { status.textContent = errorText(error); }
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      send.disabled = true;
      try {
        await request(collection.id + '/feedback', { ...position, revision: collection.revision, message: body.value, kind: kind.value });
        body.value = '';
        status.textContent = 'Feedback posted.';
        await refresh();
      } catch (error) { status.textContent = errorText(error); }
      finally { send.disabled = false; }
    });
    await refresh();
  }

  async function favourite(collection: CollectionSummary): Promise<boolean | undefined> {
    const next = !collection.saved;
    if (!requireAccount(() => void request(collection.id + '/save', { saved: true }).then(() => location.reload()))) return undefined;
    try {
      const { saved, favourites } = await request<{ saved: boolean; favourites?: number }>(collection.id + '/save', { saved: next });
      collection.favourites = favourites;
      notice(saved ? 'Added to favourites. Find it in My Cove, under Favourites.' : 'Removed from favourites');
      return saved;
    } catch (error) { notice(errorText(error)); return undefined; }
  }

  async function saveCopy(shared: SharedCollection, entry = 0): Promise<void> {
    if (!requireAccount(() => void saveCopy(shared, entry).catch((error) => notice(errorText(error))),
      'Create a free account to save your own copy of this collection. It takes a few seconds.')) return;
    const { collection, snapshot } = shared;
    const id = crypto.randomUUID();
    await storeWorkspace({
      ...snapshotWorkspace(snapshot, collection, id), name: collection.title + ' (copy)', online: undefined, currentIndex: entry,
      attribution: { collectionId: collection.id, author: collection.author, title: collection.title, revision: collection.revision },
    });
    openLocal(id);
  }

  const downloadPgn = (shared: SharedCollection): void => {
    if (!requireAccount(() => downloadPgn(shared), 'Create a free account to download this collection as a PGN. It takes a few seconds.')) return;
    download(safeName(shared.collection.title) + '.pgn',
    new Blob(shared.snapshot.chapters.map((chapter) => chapter.pgn.trimEnd() + '\n\n'), { type: 'application/x-chess-pgn' }));
  };

  function cardActions(me?: string | null): CardActions {
    const fetched = (run: (shared: SharedCollection) => void | Promise<void>) => async (collection: CollectionSummary) => {
      try { await run(await request<SharedCollection>(collection.id)); } catch (error) { notice(errorText(error)); }
    };
    return { me, favourite, copy: fetched((shared) => saveCopy(shared)), exportPgn: fetched(downloadPgn) };
  }

  return {
    manage, request, tools, feedback, positionLink, errorText, cardActions,
    viewerId,
  };
}
