import { normalizeMove, type Chess } from 'chessops/chess';
import type { Move } from 'chessops/types';

export const SOUND_STYLES = [
  ['board', 'Wooden pieces'], ['off', 'Off'],
] as const;
export type SoundStyle = typeof SOUND_STYLES[number][0];
type BuiltIn = Exclude<SoundStyle, 'off'>;
export const MOVE_EVENTS = [['move', 'Move'], ['capture', 'Capture'], ['castle', 'Castling'], ['check', 'Check']] as const;
export type MoveEvent = typeof MOVE_EVENTS[number][0];

const KEY = 'prepcove-move-sounds';
let audio: AudioContext | undefined;

export function soundStyle(): SoundStyle {
  try {
    const saved = localStorage.getItem(KEY);
    return SOUND_STYLES.find(([style]) => style === saved)?.[0] ?? 'board';
  } catch { return 'board'; }
}

export function setSoundStyle(style: SoundStyle): void {
  try { localStorage.setItem(KEY, style); } catch {}
  warmSounds();
  void hear('move');
}

export function eventOf(before: Chess, move: Move): MoveEvent {
  const played = normalizeMove(before, move);
  const after = before.clone();
  after.play(played);
  if (after.isCheck()) return 'check';
  if (!('from' in played)) return 'move';
  if (before.board[before.turn].has(played.to)) return 'castle';
  const pawn = before.board.get(played.from)?.role === 'pawn';
  return before.board.has(played.to) || (pawn && played.from % 8 !== played.to % 8) ? 'capture' : 'move';
}

export function moveSound(before: Chess, move: Move): void {
  if (soundStyle() !== 'off') void hear(eventOf(before, move));
}

const context = (): AudioContext => audio ??= new AudioContext();

const FILES = import.meta.glob('./assets/sounds/*.wav', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
export function takeOf(style: BuiltIn, kind: MoveEvent): string {
  return FILES[`./assets/sounds/${style}-${kind}.wav`];
}
const loading = new Map<string, Promise<AudioBuffer>>();
function load(url: string): Promise<AudioBuffer> {
  let buffer = loading.get(url);
  if (!buffer) {
    buffer = fetch(url).then((response) => response.arrayBuffer()).then((data) => context().decodeAudioData(data));
    buffer.catch(() => loading.delete(url));
    loading.set(url, buffer);
  }
  return buffer;
}
export function warmSounds(): void {
  const style = soundStyle();
  if (style === 'off' || typeof AudioContext === 'undefined') return;
  for (const [kind] of MOVE_EVENTS) void load(takeOf(style, kind)).catch(() => undefined);
}

export async function hear(event: MoveEvent): Promise<void> {
  const style = soundStyle();
  if (style === 'off' || typeof AudioContext === 'undefined') return;
  try {
    const ctx = context();
    const take = takeOf(style, event);
    const first = await load(take);
    if (ctx.state === 'suspended') {
      if (!navigator.userActivation?.hasBeenActive) return;
      await ctx.resume();
    }
    const play = (buffer: AudioBuffer, at: number, rate: number, level: number) => {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      gain.gain.value = level;
      source.connect(gain).connect(ctx.destination);
      source.start(ctx.currentTime + at);
    };
    play(first, 0, 1, 1);
  } catch {}
}
