import { normalizeMove, type Chess } from 'chessops/chess';
import type { Move } from 'chessops/types';

export const MOVE_EVENTS = [['move', 'Move'], ['capture', 'Capture'], ['castle', 'Castling'], ['check', 'Check']] as const;
export type MoveEvent = typeof MOVE_EVENTS[number][0];

let audio: AudioContext | undefined;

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
  void hear(eventOf(before, move));
}

const context = (): AudioContext => audio ??= new AudioContext();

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
  if (typeof AudioContext === 'undefined') return;
}

export async function hear(event: MoveEvent): Promise<void> {
  if (typeof AudioContext === 'undefined') return;
  try {
    const ctx = context();
    if (ctx.state === 'suspended') {
      if (!navigator.userActivation?.hasBeenActive) return;
      await ctx.resume();
    }
  } catch {}
}
