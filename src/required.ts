const FIELDS = 'input[required], textarea[required], select[required]';

function labelOf(control: Element): HTMLLabelElement | null {
  return (control as HTMLInputElement).labels?.[0] ?? control.closest('label');
}

function wordsOf(label: HTMLLabelElement): Node | null {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => node.textContent!.trim() && !node.parentElement!.closest('input, textarea, select, button, .info-tip, .required-mark')
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  return walker.nextNode();
}

function mark(control: Element): void {
  const label = labelOf(control);
  if (!label || control.matches('[type=checkbox], [type=radio], [type=hidden]')) return;
  const existing = label.querySelector(':scope .required-mark');
  const required = (control as HTMLInputElement).required;
  if (!required) { existing?.remove(); return; }
  if (existing) return;
  const words = wordsOf(label);
  if (!words) return;
  const star = document.createElement('span');
  star.className = 'required-mark';
  star.setAttribute('aria-hidden', 'true');
  star.title = 'Required';
  star.textContent = '*';
  if (words.parentNode === label) {
    const wrap = document.createElement('span');
    wrap.className = 'label-words';
    label.insertBefore(wrap, words);
    wrap.append(words, star);
  } else words.parentNode!.insertBefore(star, words.nextSibling);
}

function sweep(root: ParentNode): void {
  root.querySelectorAll(FIELDS).forEach(mark);
}

let queued = false;
const observer = new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === 'attributes') mark(record.target as Element);
  }
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; sweep(document); });
});
sweep(document);
observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['required'] });
