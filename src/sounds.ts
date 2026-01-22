import { normalizeMove, type Chess } from 'chessops/chess';
import type { Move } from 'chessops/types';

type MoveEvent = 'move' | 'capture' | 'castle' | 'check';

let audio: AudioContext | undefined;
const ready = new Map<MoveEvent, AudioBuffer>();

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

const WOOD = {
  tones: [[392, 0.8, 34], [587, 1, 26], [931, 0.5, 15], [1480, 0.22, 8]], tap: [0.5, 3, 0.72], level: 0.5,
};
const STRIKES: Record<MoveEvent, [number, number, number][]> = {
  move: [[0, 1, 1]],
  capture: [[0, 1.32, 0.9], [34, 1.08, 1]],
  castle: [[0, 1, 0.9], [105, 0.92, 1]],
  check: [[0, 1.19, 1]],
};

export function synthesise(event: MoveEvent, rate: number): Float32Array<ArrayBuffer> {
  const { tones, tap, level } = WOOD;
  const out = new Float32Array(Math.ceil(rate * 0.34));
  const ring = (from: number, hertz: number, strength: number, fall: number): void => {
    const loss = Math.LN10 / (fall / 1000 * rate);
    for (let i = from; i < out.length; i++) {
      const t = i - from;
      out[i] += strength * Math.exp(-loss * t) * Math.sin(2 * Math.PI * hertz * t / rate);
    }
  };
  let seed = 7;
  for (const [ms, pitch, strength] of STRIKES[event]) {
    const from = Math.round(ms / 1000 * rate);
    for (const [hertz, loud, fall] of tones) ring(from, hertz * pitch, loud * strength, fall);
    const loss = Math.LN10 / (tap[1] / 1000 * rate);
    let smooth = 0;
    for (let i = from; i < out.length; i++) {
      seed = (seed * 16807) % 2147483647;
      smooth += (1 - tap[2]) * ((seed / 1073741824 - 1) - smooth);
      out[i] += tap[0] * strength * 2 * Math.exp(-loss * (i - from)) * smooth;
    }
  }
  if (event === 'check') {
    const base = tones[1][0] * 2;
    ring(0, base, 0.3, 90);
    ring(Math.round(rate * 0.055), base * 1.5, 0.26, 110);
  }
  let peak = 0;
  for (const value of out) peak = Math.max(peak, Math.abs(value));
  const fade = rate * 0.02;
  for (let i = 0; i < out.length; i++) out[i] *= level / peak * Math.min(1, i / (rate * 0.0004)) * Math.min(1, (out.length - i) / fade);
  return out;
}

function play(event: MoveEvent): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    const ctx = audio ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    let buffer = ready.get(event);
    if (!buffer) {
      const samples = synthesise(event, ctx.sampleRate);
      buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      ready.set(event, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  } catch {}
}
