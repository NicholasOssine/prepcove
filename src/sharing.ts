import { infoTip } from './tip.js';
import type { CollectionVisibility } from './sharing-types.js';

class CollectionRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const shareDialog = document.querySelector<HTMLDialogElement>('#share-dialog')!;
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

export const profileUrl = (handle: string) => '/u/' + encodeURIComponent(handle);

function footer(left: HTMLElement[], right: HTMLElement[]): HTMLElement {
  const row = el('div', '', 'sharing-footer');
  const start = el('div', '', 'sharing-footer-start');
  start.append(...left);
  row.append(start, ...right);
  return row;
}

export function createSharing(apiUrl: string, openLocal: (id: string) => void, requireAccount: (resume: () => void) => boolean) {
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
    if (logIn) { return; }
    const status = el('p', 'Loading…', 'sharing-status');
    status.setAttribute('role', 'status');
    shareDialog.append(status);
    try {
      if (!status.isConnected || !shareDialog.open) return;
    } catch (error) { status.textContent = errorText(error); }
  }

  return {
    errorText,
  };
}
