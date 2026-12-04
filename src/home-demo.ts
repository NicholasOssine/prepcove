import { Chessground } from 'chessground';
import type { Key } from 'chessground/types';
import { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { makeSquare } from 'chessops/util';
import type { NormalMove } from 'chessops/types';

const LINE = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'];
const NOTES: Record<number, string> = {
  0: 'Take the centre.', 2: 'Develop, and attack the pawn on e5.', 4: 'Pressure the knight that defends it. This is the Ruy Lopez.',
};
const MINE = Object.keys(NOTES).length;

export function mountHomeDemo(root: HTMLElement): void {
  const title = root.querySelector('strong')!;
  const text = root.querySelector('p')!;
  const button = root.querySelector('button')!;
  const board = Chessground(root.querySelector<HTMLElement>('.demo-board')!, {
    coordinates: true, drawable: { enabled: false }, premovable: { enabled: false },
    animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 180 },
    movable: { free: false, showDests: true, events: { after: played } },
  });

  const start = { at: 0, testing: false, shown: false };
  let state = { ...start };
  let position = Chess.default();
  let timer = 0;

  const next = (): NormalMove => parseSan(position, LINE[state.at]) as NormalMove;
  const keys = (move: NormalMove): [Key, Key] => [makeSquare(move.from), makeSquare(move.to)];
  const arrow = (): void => {
    const [orig, dest] = keys(next());
    board.setAutoShapes([{ orig, dest, brush: 'blue' }]);
  };

  function show(last?: [Key, Key]): void {
    const asking = state.at < LINE.length && position.turn === 'white';
    board.set({
      fen: makeFen(position.toSetup()), turnColor: position.turn, lastMove: last,
      movable: { color: asking ? 'white' : undefined, dests: asking ? chessgroundDests(position) : new Map() },
    });
    board.setAutoShapes([]);
  }

  function ask(): void {
    const number = `${state.at / 2 + 1}. ${LINE[state.at]}`;
    state.shown = false;
    title.textContent = state.testing ? 'Your move' : number;
    text.textContent = state.testing ? 'Play the next move from memory.' : NOTES[state.at];
    button.textContent = state.testing ? 'Show me' : 'Play it for me';
    if (!state.testing) arrow();
  }

  function advance(): void {
    const last = keys(next());
    position.play(next());
    state.at += 1;
    show(last);
    if (state.at < LINE.length) {
      if (position.turn === 'white') ask();
      else timer = window.setTimeout(advance, 450);
    } else if (!state.testing) {
      title.textContent = 'Now from memory';
      text.textContent = `The same ${MINE} moves, without the arrows.`;
      button.textContent = 'Start';
    } else {
      title.textContent = 'Line learned';
      text.textContent = 'Any line you open works the same way.';
      button.textContent = 'Again';
    }
  }

  function played(from: Key, to: Key): void {
    const [wantFrom, wantTo] = keys(next());
    if (from === wantFrom && to === wantTo) { advance(); return; }
    show();
    if (state.testing) { title.textContent = 'Incorrect'; text.textContent = 'That is not the move in this line. Try again.'; }
    else arrow();
  }

  function begin(testing: boolean): void {
    window.clearTimeout(timer);
    state = { ...start, testing };
    position = Chess.default();
    show();
    ask();
  }

  button.addEventListener('click', () => {
    if (state.at >= LINE.length) { begin(!state.testing); return; }
    if (position.turn !== 'white') return;
    if (state.testing && !state.shown) { state.shown = true; arrow(); button.textContent = 'Play it for me'; return; }
    advance();
  });
  begin(false);
}
