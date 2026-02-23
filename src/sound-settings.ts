import { hear, MOVE_EVENTS, setSoundStyle, SOUND_STYLES, soundStyle, type SoundStyle } from './sounds.js';

const ABOUT: Record<SoundStyle, string> = {
  board: 'Recorded pieces on a wooden board.',
  off: 'Moves make no sound.',
};

export function renderSoundSettings(content: HTMLElement): void {
  content.innerHTML = `<div class="setting-head"><h2>Sound</h2><p>Heard when a move is played, on the board and in Train.</p></div>
    <div class="sound-options" role="radiogroup" aria-label="Move sounds">${SOUND_STYLES.map(([value, label]) =>
    `<label class="sound-option"><input type="radio" name="sound" value="${value}"${value === soundStyle() ? ' checked' : ''}><span><strong>${label}</strong><small>${ABOUT[value]}</small></span></label>`).join('')}</div>
    <div id="sound-try"><span>Listen</span>${MOVE_EVENTS.map(([event, label]) => `<button type="button" class="btn" data-sound="${event}">${label}</button>`).join('')}</div>`;
  const tries = content.querySelector<HTMLElement>('#sound-try')!;
  tries.hidden = soundStyle() === 'off';
  for (const [event] of MOVE_EVENTS) tries.querySelector(`[data-sound=${event}]`)!.addEventListener('click', () => void hear(event));
  content.querySelector('.sound-options')!.addEventListener('change', (event) => {
    setSoundStyle((event.target as HTMLInputElement).value as SoundStyle);
    tries.hidden = soundStyle() === 'off';
  });
}
