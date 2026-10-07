export function infoTip(text: string): HTMLButtonElement {
  const mark = document.createElement('button');
  mark.type = 'button';
  mark.className = 'info-tip';
  mark.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6"/><path d="M8 7.3v3.9"/><circle class="dot" cx="8" cy="4.9" r=".55"/></svg>';
  mark.setAttribute('aria-label', text);
  mark.dataset.tip = text;
  mark.addEventListener('click', (event) => { event.preventDefault(); mark.focus(); });
  const place = () => {
    const box = (mark.closest('dialog, #modal-card, .train-panel, .settings-content') ?? document.documentElement).getBoundingClientRect();
    const here = mark.getBoundingClientRect();
    const width = Math.min(260, box.width - 24);
    mark.style.setProperty('--tip-width', width + 'px');
    mark.dataset.align = here.left - 12 + width > box.right - 12 ? 'end' : 'start';
  };
  mark.addEventListener('pointerenter', place);
  mark.addEventListener('focus', place);
  return mark;
}
