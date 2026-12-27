import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import type { Chess } from 'chessops/chess';
import type { NormalMove } from 'chessops/types';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, makeUci, parseSquare, parseUci } from 'chessops/util';

import { treeOf, type Chapter } from './library.js';
import { parseGame, type Annotation } from './parser.js';
import { applyNode, isNullMove, isWhitePly, moveLabel, nodeMove, rootPosition } from './position.js';
import type { GameTree } from './store.js';
import {
  LEVELS, matchesMode, matchingReplies, moveSquares, TrainingRun, trainingCards,
  type Outcome, type Question, type Review, type Step, type TrainingCard, type TrainingMode, type TrainingReply, type TrainingSide,
} from './trainer.js';

interface Deps {
  board: Api;
  panel: HTMLElement;
  strip: HTMLElement;
  chapters: () => Chapter[];
  current: () => Chapter | null;
  selected: () => Chapter[];
  side: (chapter: Chapter) => TrainingSide;
  sideHelp: () => string;
  sound: (before: Chess, move: NormalMove) => void;
  note: (tree: GameTree, node: number) => Annotation;
  san: (san: string, white: boolean) => HTMLElement;
  button: (label: string, cls?: string) => HTMLButtonElement;
  orient: (side: TrainingSide) => void;
  loadReviews: () => Promise<Map<string, Review>>;
  saveReview: (key: string, review: Review) => Promise<void>;
  toast: (message: string) => void;
  hold: (held: boolean) => void;
  title: (chapter: Chapter | null) => void;
  show: (chapter: Chapter, path: string) => void;
  focus: { on: () => boolean; set: (on: boolean) => void };
  stats: {
    element: HTMLElement;
    on: () => boolean;
    set: (on: boolean) => void;
    connected: () => boolean;
    connect: () => Promise<void>;
    database: () => HTMLElement;
    wait: () => void;
    show: (position: Chess, marked: string[]) => void;
  };
}

type ScopeId = 'selected' | 'entry' | 'group' | 'file' | 'all';
interface Scope { id: ScopeId; label: string; entries: Chapter[] }
interface Session {
  run: TrainingRun;
  total: number;
  step?: Step;
  pending?: Promise<void>;
}

const TIME = 60;
const TIMER_KEY = 'prepcove-train-timer';
const AUTO_KEY = 'prepcove-train-auto-next';

const mk = (tag: string, cls = '', text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const placement = (position: Chess): string => makeFen(position.toSetup()).split(' ')[0];

const remembered = (key: string): boolean => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const remember = (key: string, on: boolean): void => { try { localStorage.setItem(key, on ? '1' : '0'); } catch {} };

function whenDue(due: number): string {
  const hours = Math.max(1, Math.round((due - Date.now()) / 3_600_000));
  return hours < 24 ? `in ${hours} ${hours === 1 ? 'hour' : 'hours'}` : hours < 36 ? 'tomorrow' : `in ${Math.round(hours / 24)} days`;
}

export function createTrainer(deps: Deps) {
  const { board, panel, strip } = deps;
  let visible = false;
  let held = false;
  let session: Session | null = null;
  let turn = 0;
  let scopeId: ScopeId = 'entry';
  let restoreSide: TrainingSide = 'white';
  let summary: HTMLElement | null = null;
  let proceed: (() => void) | null = null;
  let asking: (Question & { hinted: boolean }) | null = null;
  let introduced = new WeakSet<GameTree>();
  let clock = 0;
  let statsButton: HTMLButtonElement | null = null;
  let reviews: Map<string, Review> | null = null;
  const owner = new WeakMap<GameTree, Chapter>();
  let live: { card: TrainingCard; reply?: TrainingReply; marked: string[] } | null = null;
  let peek: {
    positions: Chess[]; moves: Key[][]; at: number;
    saved: { fen: string; turnColor: 'white' | 'black'; lastMove?: Key[]; check: boolean; color?: 'white' | 'black' | 'both'; dests: Map<Key, Key[]>; shapes: DrawShape[] };
    note: HTMLElement;
  } | null = null;

  function scopes(): Scope[] {
    const all = deps.chapters(), current = deps.current(), picked = deps.selected();
    const out: Scope[] = [];
    if (picked.length > 1) out.push({ id: 'selected', label: `Selected (${picked.length})`, entries: picked });
    if (current) out.push({ id: 'entry', label: 'This entry', entries: [current] });
    if (current?.group) out.push({ id: 'group', label: current.group, entries: all.filter((c) => c.group === current.group) });
    const file = current?.sourceId ? all.filter((c) => c.sourceId === current.sourceId) : [];
    if (file.length > 1 && file.length < all.length) out.push({ id: 'file', label: 'This PGN', entries: file });
    if (all.length > 1) out.push({ id: 'all', label: 'Collection', entries: all });
    return out;
  }

  function* cardsIn(entries: Chapter[]): Generator<TrainingCard> {
    for (const chapter of entries) {
      const tree = chapter.tree ?? (chapter.source && chapter.entry ? parseGame(chapter.source, chapter.entry).tree : treeOf(chapter));
      owner.set(tree, chapter);
      yield* trainingCards(tree, chapter.title, deps.side(chapter), (node) => deps.note(tree, node));
    }
  }

  function segmented(label: string, options: [string, string][], chosen: string, pick: (value: string) => void): HTMLElement {
    const group = mk('div', 'train-segment');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [value, text] of options) {
      const option = mk('button', '', text) as HTMLButtonElement;
      option.type = 'button';
      option.title = text;
      option.setAttribute('aria-pressed', String(value === chosen));
      option.addEventListener('click', () => pick(value));
      group.append(option);
    }
    return group;
  }

  function tip(text: string): HTMLElement {
    const mark = mk('button', 'train-tip', 'i') as HTMLButtonElement;
    mark.type = 'button';
    mark.setAttribute('aria-label', text);
    mark.dataset.tip = text;
    return mark;
  }

  function toggle(name: string, about: string, on: boolean, set: (on: boolean) => void): HTMLElement {
    const row = mk('div', 'train-option');
    const text = mk('span');
    const cut = name.lastIndexOf(' ') + 1;
    const end = mk('strong', 'train-option-end', name.slice(cut));
    end.append(tip(about));
    text.append(mk('strong', '', name.slice(0, cut)), end);
    const knob = mk('button', 'engine-switch') as HTMLButtonElement;
    knob.type = 'button';
    knob.setAttribute('role', 'switch');
    knob.setAttribute('aria-label', name);
    knob.setAttribute('aria-checked', String(on));
    knob.append(mk('span'));
    knob.addEventListener('click', () => {
      const next = knob.getAttribute('aria-checked') !== 'true';
      knob.setAttribute('aria-checked', String(next));
      set(next);
    });
    row.append(text, knob);
    return row;
  }

  function options(): HTMLElement {
    const box = mk('div', 'train-options');
    const entries = toggle('Hide left entries panel', 'More room for the board during a session.', deps.focus.on(), deps.focus.set);
    entries.classList.add('train-option-entries');
    box.append(entries);
    const connect = mk('div', 'train-connect');
    const why = mk('p', '', 'Lichess asks for an account to use its opening statistics.');
    const go = deps.button('Connect Lichess');
    go.addEventListener('click', () => {
      go.disabled = true;
      void deps.stats.connect().catch((error: Error) => { why.textContent = error.message; go.disabled = false; });
    });
    connect.append(why, go);
    const database = deps.stats.database();
    const offer = () => {
      connect.hidden = !deps.stats.on() || deps.stats.connected();
      database.hidden = !deps.stats.on() || !deps.stats.connected();
    };
    offer();
    box.append(toggle('Show opening statistics during training', 'See the lines you learn in the context of what people actually play.', deps.stats.on(), (on) => { deps.stats.set(on); offer(); }), database, connect);
    return box;
  }

  async function setup(): Promise<void> {
    const mine = ++turn;
    const available = scopes();
    const scope = available.find((s) => s.id === scopeId) ?? available[0];
    if (!scope) {
      panel.replaceChildren(mk('p', 'train-empty', 'Add an entry to train its moves.'));
      return;
    }
    const sides = new Set(scope.entries.map(deps.side));
    const body = mk('div', 'train-body');
    if (summary) body.append(summary);
    if (session) {
      const resume = deps.button(`Resume session, ${progressText(session)}`, 'primary');
      resume.addEventListener('click', () => void take());
      body.append(resume);
    }
    if (available.length > 1) body.append(segmented('What to train', available.map((s) => [s.id, s.label]), scope.id, (id) => {
      scopeId = id as ScopeId; summary = null; void setup();
    }));
    const playing = mk('p', 'train-side', sides.size > 1 ? 'You play each entry from its own side' : `You play ${sides.has('white') ? 'White' : 'Black'}`);
    const help = deps.sideHelp();
    if (help) playing.append(tip(sides.size > 1 ? `To play one side throughout, ${help}` : `To train as ${sides.has('white') ? 'Black' : 'White'}, ${help}`));
    body.append(playing);

    const counts = { review: 0, learn: 0, practice: 0 };
    let counted = false;
    let nextDue = Infinity;
    const choices = ([
      ['learn', 'Learn', 'See each new move, then play it'],
      ['review', 'Review', 'Moves due again'],
      ['practice', 'Practice', 'Every move from memory'],
    ] as const).map(([mode, name, about]) => {
      const choice = mk('button', 'train-choice') as HTMLButtonElement;
      choice.type = 'button';
      const text = mk('span');
      text.append(mk('strong', '', name), mk('small', '', about));
      const number = mk('b', '', '…');
      choice.append(text, number);
      choice.disabled = true;
      choice.addEventListener('click', () => {
        void start(cardsIn(scope.entries), mode, counted ? counts[mode] : Infinity);
      });
      return { mode, choice, number };
    });
    const list = mk('div', 'train-choices');
    list.append(...choices.map(({ choice }) => choice));
    const empty = mk('p', 'train-empty');
    body.append(list, empty, options());
    panel.replaceChildren(body);

    const paint = () => {
      const lead = (['review', 'learn', 'practice'] as const).map((mode) => choices.find((c) => c.mode === mode)!).find(({ mode }) => counts[mode]);
      for (const { mode, choice, number } of choices) {
        number.textContent = counts[mode] ? `${counts[mode].toLocaleString()}${counted ? '' : '+'}` : counted ? '0' : '…';
        choice.disabled = !counts[mode];
        choice.classList.toggle('lead', counted && !session && choice === lead?.choice);
      }
      empty.textContent = counted && !counts.practice ? 'No moves to train here.'
        : counted && !counts.learn && !counts.review ? `All learned. Next review ${whenDue(nextDue)}.` : '';
    };
    reviews ??= await deps.loadReviews().catch(() => {
      deps.toast('Saved review dates could not be loaded.');
      return new Map<string, Review>();
    });
    if (mine !== turn) return;
    const seen = new Set<string>();
    let slice = performance.now();
    try {
      for (const card of cardsIn(scope.entries)) {
        if (!seen.has(card.key)) {
          seen.add(card.key);
          counts.practice++;
          const review = reviews.get(card.key);
          if (matchesMode('learn', review)) counts.learn++;
          else if (matchesMode('review', review)) counts.review++;
          else if (review) nextDue = Math.min(nextDue, review.due);
        }
        if (performance.now() - slice > 12) {
          paint();
          await pause(0);
          if (mine !== turn) return;
          slice = performance.now();
        }
      }
    } catch { deps.toast('One entry could not be read for training.'); }
    counted = true;
    paint();
  }

  async function start(cards: Iterator<TrainingCard>, mode: TrainingMode, total: number): Promise<void> {
    summary = null;
    introduced = new WeakSet();
    session = {
      total,
      run: new TrainingRun({
        cards, mode, reviews: reviews ?? new Map<string, Review>(), breathe: () => pause(0),
        save: (key, review) => void deps.saveReview(key, review)
          .catch(() => deps.toast('Training progress could not be saved on this device.')),
      }),
    };
    await take();
  }

  async function take(): Promise<void> {
    const s = session;
    if (!s) return;
    const mine = ++turn;
    held = true;
    restoreSide = board.state.orientation;
    deps.hold(true);
    strip.hidden = false;
    if (s.pending) await s.pending;
    if (mine !== turn) return;
    if (s.step) await perform(s, s.step);
    else await advance(s, 'next');
  }

  function release(): void {
    turn++;
    settle();
    if (!held) return;
    held = false;
    strip.hidden = true;
    strip.replaceChildren();
    board.set({ highlight: { custom: new Map() } });
    board.setAutoShapes([]);
    deps.orient(restoreSide);
    deps.hold(false);
  }

  function settle(): void {
    window.clearInterval(clock);
    proceed = null;
    asking = null;
    live = null;
    dropPeek();
  }

  function dropPeek(): void {
    peek?.note.remove();
    peek = null;
  }

  function lineHistory(card: TrainingCard, reply?: TrainingReply): { positions: Chess[]; moves: Key[][] } {
    const positions = [rootPosition(card.tree.startFen)];
    const moves: Key[][] = [[]];
    for (const node of card.tree.pathTo(card.node).slice(1)) {
      const before = positions.at(-1)!;
      positions.push(applyNode(card.tree, node, before));
      const squares = isNullMove(card.tree, node) ? null : moveSquares(before, makeUci(nodeMove(card.tree, node)));
      moves.push(squares ? [makeSquare(squares.from), makeSquare(squares.to)] : []);
    }
    if (reply) {
      const { from, to } = moveSquares(card.position, reply.uci);
      positions.push(afterReply(card, reply));
      moves.push([makeSquare(from), makeSquare(to)]);
    }
    return { positions, moves };
  }

  function look(step: number | 'start' | 'end'): void {
    if (!live) return;
    if (!peek) {
      if (step === 1 || step === 'end') return;
      const { positions, moves } = lineHistory(live.card, live.reply);
      if (positions.length < 2) return;
      const state = board.state;
      const note = mk('span', 'train-peek', '');
      strip.append(note);
      peek = {
        positions, moves, at: positions.length - 1, note,
        saved: {
          fen: board.getFen(), turnColor: state.turnColor, lastMove: state.lastMove, check: Boolean(state.check),
          color: state.movable.color, dests: new Map(state.movable.dests ?? []), shapes: [...state.drawable.autoShapes],
        },
      };
    }
    const last = peek.positions.length - 1;
    const at = step === 'start' ? 0 : step === 'end' ? last : Math.min(last, Math.max(0, peek.at + step));
    if (at === last) { returnFromPeek(); return; }
    peek.at = at;
    board.setAutoShapes([]);
    place(peek.positions[at], peek.moves[at]);
    deps.stats.show(peek.positions[at], []);
    peek.note.textContent = at === 0 ? 'Start of the line. Press → to go forward.' : 'Looking back. Press → to return.';
  }

  function returnFromPeek(): void {
    if (!peek || !live) { dropPeek(); return; }
    const { saved } = peek;
    board.set({
      fen: saved.fen, turnColor: saved.turnColor, lastMove: saved.lastMove, check: saved.check ? saved.turnColor : false,
      movable: { color: saved.color, dests: saved.dests },
    });
    board.setAutoShapes(saved.shapes);
    deps.stats.show(live.card.position, live.marked);
    dropPeek();
  }

  async function advance(s: Session, outcome: Outcome): Promise<void> {
    const mine = ++turn;
    settle();
    s.step = undefined;
    s.pending = s.run.next(outcome).then((step) => { s.step = step; }, () => {
      deps.toast('This entry could not be read for training.');
    }).finally(() => { s.pending = undefined; });
    await s.pending;
    if (session !== s || mine !== turn) return;
    if (s.step) await perform(s, s.step);
    else finish(s);
  }

  async function perform(s: Session, step: Step): Promise<void> {
    if (step.kind === 'study') await study(s, step, step.missed);
    else if (step.kind === 'quiz') await quiz(s, step, step.rep, step.of, step.again);
    else lineDone(s, step.moves, step.missed);
  }

  function place(position: Chess, lastMove: Key[] = []): void {
    board.set({
      fen: makeFen(position.toSetup()), turnColor: position.turn, lastMove,
      check: position.isCheck() ? position.turn : false, highlight: { custom: new Map() },
      movable: { color: undefined, dests: new Map() },
    });
  }

  function cut(position: Chess): void {
    board.set({ animation: { enabled: false } });
    place(position);
    board.set({ animation: { enabled: true } });
  }

  const lastMoveOf = (card: TrainingCard): Key[] => {
    if (!card.lastMove || !card.beforeOpponentMove) return [];
    const { from, to } = moveSquares(card.beforeOpponentMove, makeUci(card.lastMove));
    return [makeSquare(from), makeSquare(to)];
  };

  async function leadIn(card: TrainingCard, mine: number): Promise<void> {
    const nodes = card.tree.pathTo(card.node).slice(1, -1);
    const positions = [rootPosition(card.tree.startFen)];
    for (const node of nodes) positions.push(applyNode(card.tree, node, positions.at(-1)!));
    let from = positions.map(placement).lastIndexOf(board.getFen());
    if (from < 0 || calm()) {
      from = calm() ? positions.length - 1 : 0;
      cut(positions[from]);
    }
    const beat = Math.min(220, 1600 / Math.max(1, nodes.length - from));
    for (let i = from; i < nodes.length; i++) {
      await pause(beat);
      if (mine !== turn) return;
      const squares = isNullMove(card.tree, nodes[i]) ? null : moveSquares(positions[i], makeUci(nodeMove(card.tree, nodes[i])));
      place(positions[i + 1], squares ? [makeSquare(squares.from), makeSquare(squares.to)] : []);
    }
    await pause(300);
  }

  async function arrive({ card, reply }: Question, again: boolean, mine: number): Promise<boolean> {
    board.setAutoShapes([]);
    const before = card.beforeOpponentMove;
    const shown = board.getFen();
    if (!before) {
      if (again && shown !== placement(card.position)) place(card.position);
      else if (shown !== placement(card.position)) cut(card.position);
      return mine === turn;
    }
    if (shown !== placement(before) && (again || shown !== placement(card.position))) {
      if (!again) await leadIn(card, mine);
      else {
        if (shown === placement(afterReply(card, reply))) place(before); else cut(before);
        await pause(450);
      }
      if (mine !== turn) return false;
    }
    if (board.getFen() !== placement(card.position)) {
      place(card.position, lastMoveOf(card));
      if (card.lastMove) deps.sound(before, card.lastMove);
    }
    return true;
  }

  function afterReply(card: TrainingCard, reply: TrainingReply): Chess {
    const after = card.position.clone();
    after.play(parseUci(reply.uci)!);
    return after;
  }

  async function study(s: Session, question: Question, missed: boolean): Promise<void> {
    const { card, reply } = question;
    const mine = ++turn;
    settle();
    deps.title(owner.get(card.tree) ?? null);
    const side = card.position.turn;
    deps.orient(side);
    const words = missed || introduced.has(card.tree) ? '' : card.intro();
    if (words) {
      const part = mk('section', 'train-part');
      part.append(mk('h2', '', card.title), mk('p', 'train-note', words));
      frame(s, [part]);
      deps.stats.element.remove();
      board.setAutoShapes([]);
      cut(rootPosition(card.tree.startFen));
      await new Promise<void>((resolve) => {
        const next = deps.button('Next', 'primary');
        proceed = resolve;
        next.addEventListener('click', () => resolve());
        message('When ready, click Next for the first move.', [next]);
      });
      if (mine !== turn) return;
      proceed = null;
    }
    introduced.add(card.tree);
    const opponent = card.node ? movePart(`${side === 'white' ? 'Black' : 'White'}’s move`, card, card.node, card.note()) : null;
    frame(s, opponent ? [opponent] : []);
    message('');
    if (missed) { board.setAutoShapes([]); place(card.position, lastMoveOf(card)); }
    else if (!await arrive(question, false, mine)) return;
    await pause(opponent && !missed ? 750 : 450);
    if (mine !== turn) return;
    const { from, to } = moveSquares(card.position, reply.uci);
    place(afterReply(card, reply), [makeSquare(from), makeSquare(to)]);
    deps.sound(card.position, parseUci(reply.uci) as NormalMove);
    board.setAutoShapes(reply.shapes() as DrawShape[]);
    const yours = mk('section', 'train-part');
    yours.append(heading('Your move', moveLabel(card.tree.ply[reply.node], true), reply.san, side === 'white'));
    const note = reply.note();
    if (note) yours.append(mk('p', 'train-note', note));
    const others = card.replies.filter((other) => other !== reply).map((other) => other.san);
    if (others.length) yours.append(mk('p', 'train-aside', `Also in this entry: ${others.join(', ')}`));
    frame(s, opponent ? [opponent, yours] : [yours]);
    deps.stats.show(card.position, [reply.san]);
    live = { card, reply, marked: [reply.san] };
    yours.scrollIntoView({ block: 'nearest' });
    const next = deps.button('Next', 'primary');
    proceed = () => void advance(s, 'next');
    next.addEventListener('click', () => proceed?.());
    message(missed ? '' : 'Study this move. When ready, click Next for the quiz.', [next]);
  }

  async function quiz(s: Session, question: Question, rep: number, of: number, again: boolean): Promise<void> {
    const { card } = question;
    const mine = ++turn;
    settle();
    deps.title(owner.get(card.tree) ?? null);
    deps.orient(card.position.turn);
    const part = mk('section', 'train-part');
    const learning = s.run.mode === 'learn';
    part.append(
      mk('h2', '', of > 1 ? `Quiz ${rep}/${of}` : s.run.mode === 'practice' ? 'Practice' : 'Review'),
      mk('p', 'train-prompt', `${card.position.turn === 'white' ? 'White' : 'Black'} to play!`),
    );
    if (of > 1) part.append(mk('p', 'train-aside', s.run.missed.has(card.key) ? 'You missed this one. Get it right 3 times in a row.'
      : learning && rep === 1 ? 'Make the move you were just shown.' : 'Now the whole line from memory.'));
    frame(s, [part]);
    message('');
    if (!await arrive(question, again, mine)) return;
    deps.stats.show(card.position, []);
    ask(s, question);
  }

  function ask(s: Session, question: Question, left = TIME): void {
    const { card } = question;
    asking = { ...question, hinted: false };
    board.set({
      turnColor: card.position.turn, lastMove: lastMoveOf(card), highlight: { custom: new Map() },
      check: card.position.isCheck() ? card.position.turn : false,
      movable: { color: card.position.turn, dests: chessgroundDests(card.position) },
    });
    const hint = deps.button('Hint', 'quiet');
    hint.addEventListener('click', help);
    const hold = deps.button('', 'quiet');
    const bar = mk('div', 'train-clock');
    const fill = mk('i');
    bar.append(fill);
    let off = remembered(TIMER_KEY);
    const paint = () => {
      fill.style.width = `${off ? 100 : Math.max(0, left / TIME * 100)}%`;
      bar.classList.toggle('off', off);
      hold.textContent = off ? 'Start timer' : 'Pause timer';
    };
    hold.addEventListener('click', () => { off = !off; remember(TIMER_KEY, off); paint(); });
    paint();
    strip.replaceChildren(bar, hint, hold);
    live = { card, marked: [] };
    let last = performance.now();
    clock = window.setInterval(() => {
      const now = performance.now();
      if (!off && !document.hidden && !peek) left -= (now - last) / 1000;
      last = now;
      paint();
      if (left <= 0) void wrong(s, 'Time’s up');
    }, 200);
  }

  function move(from: Key, to: Key): void {
    const s = session, question = asking;
    if (!held || !s || !question || peek) return;
    const { card } = question;
    const [f, t] = [parseSquare(from)!, parseSquare(to)!];
    const matching = matchingReplies(card, f, t);
    const promotes = card.position.board.get(f)?.role === 'pawn' && (t < 8 || t >= 56);
    if (!promotes) deps.sound(card.position, { from: f, to: t });
    if (!matching.length) {
      const mate = (promotes ? ['queen', 'rook', 'bishop', 'knight'] as const : [undefined]).map((promotion) => ({ from: f, to: t, promotion }))
        .find((candidate) => { const after = card.position.clone(); after.play(candidate); return after.isCheckmate(); });
      if (mate) void judge(s, question, makeUci(mate), to, true);
      else void wrong(s, 'Incorrect', to);
      return;
    }
    if (matching[0].uci.length === 5) { choosePromotion(s, question, to); return; }
    void judge(s, question, matching[0].uci, to);
  }

  function choosePromotion(s: Session, question: Question, to: Key): void {
    const { card } = question;
    window.clearInterval(clock);
    board.set({ movable: { color: undefined, dests: new Map() } });
    const file = parseSquare(to)!;
    message('Promote to', [['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']].map(([suffix, label]) => {
      const choice = deps.button(label);
      choice.addEventListener('click', () => {
        const reply = card.replies.find((candidate) => candidate.uci.endsWith(suffix) && parseUci(candidate.uci)!.to === file);
        if (reply) { deps.sound(card.position, parseUci(reply.uci) as NormalMove); void judge(s, question, reply.uci, to); }
        else void wrong(s, 'Incorrect', to);
      });
      return choice;
    }));
  }

  async function judge(s: Session, question: Question, uci: string, at: Key, mate = false): Promise<void> {
    const { card, reply } = question;
    const mine = ++turn;
    settle();
    if (uci !== reply.uci && !mate) {
      board.set({ movable: { color: undefined, dests: new Map() } });
      badge('Alternative', 'Good move, but this line goes another way.');
      await pause(1300);
      if (mine !== turn) return;
      place(card.position, lastMoveOf(card));
      ask(s, question);
      return;
    }
    const after = card.position.clone();
    after.play(parseUci(uci)!);
    place(after, [makeSquare(moveSquares(card.position, uci).from), at]);
    badge('Correct');
    await pause(550);
    if (mine === turn) await advance(s, 'right');
  }

  async function wrong(s: Session, label: string, at?: Key): Promise<void> {
    const mine = ++turn;
    settle();
    board.set({
      movable: { color: undefined, dests: new Map() },
      highlight: { custom: new Map(at ? [[at, 'train-wrong']] : []) },
    });
    badge(label);
    await pause(900);
    if (mine === turn) await advance(s, 'wrong');
  }

  function help(): void {
    const s = session;
    if (!s || !asking) return;
    returnFromPeek();
    if (asking.hinted) { void wrong(s, 'Okay'); return; }
    asking.hinted = true;
    const { from } = moveSquares(asking.card.position, asking.reply.uci);
    board.set({ highlight: { custom: new Map([[makeSquare(from), 'train-hint']]) } });
    const button = strip.querySelector('button');
    if (button) button.textContent = 'I don’t know';
  }

  function lineDone(s: Session, moves: number, missed: Question[]): void {
    settle();
    const part = mk('section', 'train-part');
    part.append(mk('h2', '', 'Line complete'));
    if (s.run.mode === 'learn' && moves) {
      part.append(mk('p', 'train-aside', `${moves} ${moves === 1 ? 'move' : 'moves'} learned. First review ${whenDue(Date.now() + LEVELS[0] * 86_400_000)}.`));
    }
    if (missed.length) part.append(mk('p', 'train-aside', `Missed: ${missed.map(({ card, reply }) => `${moveLabel(card.tree.ply[reply.node], true)} ${reply.san}`).join(', ')}`));
    else if (s.run.mode !== 'learn' || !moves) part.append(mk('p', 'train-aside', 'Nothing missed.'));
    frame(s, [part]);
    deps.stats.element.remove();
    const next = deps.button('Next line', 'primary');
    proceed = () => void advance(s, 'next');
    next.addEventListener('click', () => proceed?.());
    const repeat = deps.button('Repeat', 'quiet');
    repeat.title = 'Go through this line again';
    repeat.addEventListener('click', () => void advance(s, 'repeat'));
    const auto = document.createElement('label');
    auto.className = 'train-auto';
    const tick = document.createElement('input');
    tick.type = 'checkbox';
    tick.checked = remembered(AUTO_KEY);
    tick.addEventListener('change', () => remember(AUTO_KEY, tick.checked));
    auto.append(tick, 'Auto next');
    message('', [repeat, auto, next]);
    if (tick.checked) {
      const mine = ++turn;
      void pause(1200).then(() => { if (mine === turn && tick.checked) proceed?.(); });
    }
  }

  function finish(s: Session): void {
    const { run } = s;
    const missed = [...run.missed.values()];
    session = null;
    release();
    const block = mk('div', 'train-summary');
    const verb = run.mode === 'learn' ? 'learned' : run.mode === 'review' ? 'reviewed' : 'practised';
    block.append(mk('h2', '', `${run.settled.toLocaleString()} ${run.settled === 1 ? 'move' : 'moves'} ${verb}`));
    if (missed.length) {
      block.append(mk('p', '', `${missed.length} needed another look.`));
      const again = deps.button('Practice those again');
      again.addEventListener('click', () => void start(missed[Symbol.iterator](), 'practice', Infinity));
      block.append(again);
    } else if (run.settled) block.append(mk('p', '', 'Nothing missed.'));
    summary = block;
    if (visible) void setup();
  }

  function progressText(s: Session): string {
    return Number.isFinite(s.total) ? `${Math.min(s.run.settled + s.run.skipped, s.total)} of ${s.total} moves` : `${s.run.settled} moves`;
  }

  function frame(s: Session, parts: HTMLElement[]): void {
    const head = mk('div', 'train-head');
    const skip = deps.button('Skip line', 'quiet');
    skip.addEventListener('click', () => { if (s.step?.kind !== 'line') void advance(s, 'skip'); });
    const end = deps.button('End', 'quiet');
    end.title = 'End session';
    end.addEventListener('click', leave);
    const stats = mk('button', 'icon-btn') as HTMLButtonElement;
    stats.type = 'button';
    stats.title = 'Show opening statistics (s)';
    stats.setAttribute('aria-label', 'Show opening statistics');
    stats.setAttribute('aria-pressed', String(deps.stats.on()));
    stats.innerHTML = '<svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12M4 10h8M4 15h4.5"/></svg>';
    stats.addEventListener('click', () => {
      deps.stats.set(!deps.stats.on());
      stats.setAttribute('aria-pressed', String(deps.stats.on()));
    });
    statsButton = stats;
    head.append(mk('span', '', progressText(s)), stats, skip, end);
    const bar = mk('div', 'train-progress');
    const fill = mk('i');
    fill.style.width = `${Number.isFinite(s.total) && s.total ? Math.min(100, (s.run.settled + s.run.skipped) / s.total * 100) : 0}%`;
    bar.append(fill);
    const body = mk('div', 'train-body');
    body.setAttribute('aria-live', 'polite');
    body.append(...parts);
    deps.stats.wait();
    panel.replaceChildren(head, bar, body, deps.stats.element);
  }

  function heading(who: string, number: string, san: string, white: boolean): HTMLElement {
    const line = mk('h2');
    line.append(`${who} `);
    const played = mk('span', 'train-move');
    played.append(`${number} `, deps.san(san, white));
    line.append(played);
    return line;
  }

  function movePart(who: string, card: TrainingCard, node: number, note: string): HTMLElement {
    const part = mk('section', 'train-part');
    const ply = card.tree.ply[node];
    const san = isNullMove(card.tree, node) || !card.beforeOpponentMove ? '--' : makeSan(card.beforeOpponentMove, nodeMove(card.tree, node));
    part.append(heading(who, moveLabel(ply, true), san, isWhitePly(ply)));
    if (note) part.append(mk('p', 'train-note', note));
    return part;
  }

  function message(text: string, actions: HTMLElement[] = []): void {
    strip.replaceChildren(mk('span', 'train-message', text), ...actions);
  }

  function badge(label: string, text = ''): void {
    const mark = mk('strong', `train-badge ${label === 'Correct' ? 'right' : label === 'Alternative' || label === 'Okay' ? 'other' : 'wrong'}`, label);
    mark.setAttribute('role', 'status');
    strip.replaceChildren(mark, mk('span', 'train-message', text));
  }

  const cardOf = (s: Session | null): TrainingCard | undefined => s?.step && s.step.kind !== 'line' ? s.step.card : undefined;

  function leave(): void {
    const card = cardOf(session);
    session = null;
    release();
    if (card) showInStudy(card);
    if (visible) void setup();
  }

  function showInStudy(card: TrainingCard): void {
    const chapter = owner.get(card.tree);
    if (!chapter || !deps.chapters().includes(chapter)) return;
    const path = card.tree.pathTo(card.node);
    deps.show(chapter, path.slice(1).map((node, i) => card.tree.childrenOf(path[i]).indexOf(node)).join('.'));
  }

  return {
    get holding(): boolean { return held; },
    move,
    open(scope?: ScopeId): void {
      visible = true;
      if (scope) { scopeId = scope; summary = null; release(); void setup(); return; }
      if (held) return;
      const card = cardOf(session);
      if (card && owner.get(card.tree) === deps.current()) void take();
      else void setup();
    },
    refresh(): void { if (visible && !held) { summary = null; void setup(); } },
    close(): void {
      visible = false;
      const card = held ? cardOf(session) : undefined;
      release();
      if (card) showInStudy(card);
    },
    yield: release,
    stop(): void { session = null; summary = null; reviews = null; release(); },
    key(event: KeyboardEvent): void {
      const onButton = (event.target as HTMLElement).closest('button, a, label');
      if (event.key === 'Escape' && peek) { event.preventDefault(); returnFromPeek(); }
      else if (event.key === 'Escape') { event.preventDefault(); leave(); }
      else if (live && ['ArrowLeft', 'ArrowUp', 'Home'].includes(event.key)) { event.preventDefault(); look(event.key === 'ArrowLeft' ? -1 : 'start'); }
      else if (peek && ['ArrowRight', 'ArrowDown', 'End'].includes(event.key)) { event.preventDefault(); look(event.key === 'ArrowRight' ? 1 : 'end'); }
      else if ([' ', 'Enter', 'ArrowRight', 'n'].includes(event.key)) {
        if (onButton && [' ', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        proceed?.();
      } else if (event.key === 'h') { event.preventDefault(); help(); }
      else if (event.key === 's') { event.preventDefault(); statsButton?.click(); }
    },
  };
}
