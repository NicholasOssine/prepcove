import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { Chess } from 'chessops/chess';
import { chessgroundDests, chessgroundMove } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import type { NormalMove } from 'chessops/types';

export type MoveHandler = (from: Key, to: Key) => void;

export function createBoard(el: HTMLElement, onMove: MoveHandler): Api {
  return Chessground(el, {
    coordinates: true,
    animation: { enabled: true, duration: 120 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, color: 'both', showDests: true, events: { after: onMove } },
    draggable: { showGhost: true },
  });
}

export function syncBoard(api: Api, pos: Chess, lastMove: NormalMove | undefined): void {
  api.set({
    fen: makeFen(pos.toSetup()),
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    lastMove: lastMove ? (chessgroundMove(lastMove) as Key[]) : undefined,
    movable: { color: pos.turn, dests: chessgroundDests(pos) },
  });
}
