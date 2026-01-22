import { normalizeMove, type Chess } from 'chessops/chess';
import type { Move } from 'chessops/types';

type MoveEvent = 'move' | 'capture' | 'castle' | 'check';

let audio: AudioContext | undefined;
let hiss: AudioBuffer | undefined;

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
  play(eventOf(before, move));
}

function knock(ctx: AudioContext, at: number, tone: number, bright: number, length: number, loud: number): void {
  if (!hiss) {
    hiss = ctx.createBuffer(1, Math.ceil(ctx.sampleRate / 4), ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const fade = (level: number, time: number): GainNode => {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + time);
    gain.connect(ctx.destination);
    return gain;
  };
  const contact = ctx.createBufferSource();
  contact.buffer = hiss;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = bright;
  filter.Q.value = 1.1;
  contact.connect(filter).connect(fade(loud, length * 0.45));
  contact.start(at);
  contact.stop(at + length);
  const body = ctx.createOscillator();
  body.frequency.setValueAtTime(tone * 1.5, at);
  body.frequency.exponentialRampToValueAtTime(tone, at + 0.02);
  body.connect(fade(loud * 0.7, length));
  body.start(at);
  body.stop(at + length);
}

function play(event: MoveEvent): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime + 0.005;
    const tone = 210, bright = 1500, length = 0.09;
    if (event === 'capture') {
      knock(ctx, now, tone * 1.2, bright * 1.5, length, 0.55);
      knock(ctx, now + 0.045, tone * 0.8, bright * 0.8, length * 1.2, 0.5);
    } else if (event === 'castle') {
      knock(ctx, now, tone, bright, length, 0.5);
      knock(ctx, now + 0.11, tone * 0.9, bright, length, 0.45);
    } else if (event === 'check') {
      knock(ctx, now, tone * 1.6, bright * 1.3, length * 1.6, 0.6);
    } else knock(ctx, now, tone, bright, length, 0.5);
  } catch { }
}
