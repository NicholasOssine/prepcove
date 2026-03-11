import { describe, expect, it } from 'vitest';
import { parseComment, parseGame, scanGames } from './parser.js';
import { parseSquare } from 'chessops/util';
import {
  LEVELS, moveSquares, matchingReplies, scheduleReview, TrainingRun, trainingCards,
  type Outcome, type Review, type Step, type TrainingMode,
} from './trainer.js';

function cards(pgn: string, side: 'white' | 'black') {
  const source = new TextEncoder().encode(pgn);
  const { tree } = parseGame(source, scanGames(source)[0]);
  return [...trainingCards(tree, 'Test', side, () => parseComment(''))];
}

describe('repertoire training', () => {
  it('follows the recorded opponent response for the chosen reply', () => {
    const [position] = cards('[Event "Test"]\n\n1. e4 e5 2. Nf3 (2. Bc4) (2. Nc3) *', 'white');
    const continuation = position.replies[0].continuation();
    expect(continuation.move).toBeDefined();
    expect(continuation.card?.replies.map((reply) => reply.san)).toEqual(['Nf3', 'Bc4', 'Nc3']);
    expect(continuation.card?.position.turn).toBe('white');
  });
  it('accepts every recorded reply and includes opponent branches', () => {
    const pgn = '[Event "Test"]\n\n1. e4 (1. d4 d5) e5 (1... c5 2. Nf3) 2. Nf3 *';
    const white = cards(pgn, 'white');
    expect(white[0].replies.map((reply) => reply.san)).toEqual(['e4', 'd4']);
    expect(white).toHaveLength(3);
    const black = cards(pgn, 'black');
    expect(black[0].replies.map((reply) => reply.san)).toEqual(['e5', 'c5']);
    expect(black[1].replies.map((reply) => reply.san)).toEqual(['d5']);
  });

  it('reads the side to move from a FEN and distinguishes changed reply sets', () => {
    const header = '[Event "Test"]\n[SetUp "1"]\n[FEN "7k/8/8/8/8/8/8/K7 b - - 0 1"]\n\n';
    expect(cards(header + '1... Kg8 *', 'white')).toHaveLength(0);
    const [left] = cards(header + '1... Kg8 *', 'black');
    const [right] = cards(header + '1... Kh7 *', 'black');
    expect(left.replies[0].uci).toBe('h8g8');
    expect(right.key).not.toBe(left.key);
  });

  it('climbs the ladder and stays at the top', () => {
    const hours = (n: number) => n * 3_600_000;
    let review = scheduleReview(undefined, 0);
    const gaps = [review.due];
    for (let i = 0; i < 8; i++) { review = scheduleReview(review, 0); gaps.push(review.due); }
    expect(gaps.map((gap) => Math.round(gap / hours(1)))).toEqual([4, 24, 72, 168, 336, 720, 2160, 4320, 4320]);
    expect(scheduleReview({ due: 0, interval: 2 }, 0).interval).toBe(3);
  });
});

describe('a training session', () => {
  const line = '[Event "Test"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *';
  const long = '[Event "Test"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *';
  const one = '[Event "Test"]\n\n1. e4 *';
  const later = Date.now() + 9e9;
  const run = (mode: TrainingMode, reviews = new Map<string, Review>(), pgn = line) =>
    new TrainingRun({ cards: cards(pgn, 'white')[Symbol.iterator](), reviews, mode });
  const say = (step: Step) => step.kind === 'line' ? `line ${step.moves}`
    : `${step.kind} ${step.reply.san}${step.kind === 'quiz' ? ` ${step.rep}/${step.of}` : ''}`;
  async function play(session: TrainingRun, answers: Outcome[] = [], repeats = 0): Promise<string[]> {
    const log: string[] = [];
    let step = await session.next();
    while (step) {
      log.push(say(step));
      step = await session.next(step.kind === 'quiz' ? answers.shift() ?? 'right'
        : step.kind === 'line' && repeats-- > 0 ? 'repeat' : 'next');
    }
    return log;
  }
  const learned = (pgn: string, due: number[]) =>
    new Map(cards(pgn, 'white').map((card, i): [string, Review] => [card.key, { due: due[i] ?? 0, interval: 30 }]));
  const intervals = (reviews: Map<string, Review>) => [...reviews.values()].map((review) => review.interval);

  it('shows each new move, asks for it at once, then asks the whole line twice more', async () => {
    const reviews = new Map<string, Review>();
    const session = run('learn', reviews);
    expect(await play(session)).toEqual([
      'study e4', 'quiz e4 1/3', 'study Nf3', 'quiz Nf3 1/3',
      'quiz e4 2/3', 'quiz Nf3 2/3', 'quiz e4 3/3', 'quiz Nf3 3/3', 'line 2',
      'study Nf3', 'quiz Nf3 1/3', 'quiz Nf3 2/3', 'quiz Nf3 3/3', 'line 1',
    ]);
    expect(session.settled).toBe(3);
    expect(intervals(reviews).every((interval) => interval === LEVELS[0])).toBe(true);
  });

  it('goes on after a miss, then brings the move back until it is right three times running', async () => {
    const reviews = learned(long, []);
    const session = run('review', reviews, long);
    expect(await play(session, ['right', 'wrong', 'right', 'right', 'wrong'])).toEqual([
      'quiz e4 1/1', 'quiz Nf3 1/1', 'study Nf3', 'quiz Bb5 1/1',
      'quiz Nf3 1/3', 'quiz Nf3 2/3', 'study Nf3',
      'quiz Nf3 1/3', 'quiz Nf3 2/3', 'quiz Nf3 3/3', 'line 3',
    ]);
    expect(intervals(reviews)).toEqual([90, LEVELS[0], 90]);
    expect([...session.missed.values()].map((card) => card.replies[0].san)).toEqual(['Nf3']);
    expect(session.settled).toBe(3);
  });

  it('repeats a run of missed moves together, in order', async () => {
    expect(await play(run('practice', new Map(), long), ['right', 'wrong', 'wrong'])).toEqual([
      'quiz e4 1/1', 'quiz Nf3 1/1', 'study Nf3', 'quiz Bb5 1/1', 'study Bb5',
      'quiz Nf3 1/3', 'quiz Bb5 1/3', 'quiz Nf3 2/3', 'quiz Bb5 2/3', 'quiz Nf3 3/3', 'quiz Bb5 3/3', 'line 3',
    ]);
  });

  it('starts the count again when a new move is missed on a later round', async () => {
    expect(await play(run('learn', new Map(), one), ['right', 'right', 'wrong'])).toEqual([
      'study e4', 'quiz e4 1/3', 'quiz e4 2/3', 'quiz e4 3/3', 'study e4',
      'quiz e4 1/3', 'quiz e4 2/3', 'quiz e4 3/3', 'line 1',
    ]);
  });

  it('gives up on a move after eight tries and leaves it unlearned', async () => {
    const reviews = new Map<string, Review>();
    const log = await play(run('learn', reviews, one), Array<Outcome>(20).fill('wrong'));
    expect(log.filter((step) => step.startsWith('quiz'))).toHaveLength(8);
    expect(log.at(-1)).toBe('line 1');
    expect(reviews.size).toBe(0);
  });

  it('reviews the whole line around a due move without moving the dates of the rest', async () => {
    const reviews = learned(long, [later, 0, later]);
    const session = run('review', reviews, long);
    expect(await play(session)).toEqual(['quiz e4 1/1', 'quiz Nf3 1/1', 'quiz Bb5 1/1', 'line 1']);
    expect(intervals(reviews)).toEqual([30, 90, 30]);
    expect(session.settled).toBe(1);

    const slipped = learned(long, [later, 0, later]);
    await play(run('review', slipped, long), ['wrong']);
    expect(intervals(slipped)).toEqual([LEVELS[0], 90, 30]);
  });

  it('reaches a due move through the branch it is in, and leaves unlearned moves out', async () => {
    const branch = '[Event "Test"]\n\n1. e4 (1. d4 d5 2. c4 e6 3. Nc3) e5 *';
    const all = cards(branch, 'white');
    const reviews = new Map<string, Review>([[all[0].key, { due: later, interval: 30 }], [all[1].key, { due: 0, interval: 1 }]]);
    expect(await play(run('review', reviews, branch))).toEqual(['quiz d4 1/1', 'quiz c4 1/1', 'line 1']);
  });

  it('can go through a finished line once more without changing any date', async () => {
    const reviews = new Map<string, Review>();
    const session = run('learn', reviews, one);
    expect(await play(session, [], 1)).toEqual([
      'study e4', 'quiz e4 1/3', 'quiz e4 2/3', 'quiz e4 3/3', 'line 1', 'quiz e4 1/1', 'line 0',
    ]);
    expect(intervals(reviews)).toEqual([LEVELS[0]]);
    expect(session.settled).toBe(1);
  });

  it('never touches learned positions when learning, or any when skipping', async () => {
    const [first] = cards(line, 'white');
    const known = { due: later, interval: 30 };
    const reviews = new Map([[first.key, known]]);
    await play(run('learn', reviews));
    expect(reviews.get(first.key)).toBe(known);
    const untouched = new Map<string, Review>();
    const session = run('learn', untouched);
    expect(await play(session, ['skip', 'skip'])).toEqual(['study e4', 'quiz e4 1/3', 'study Nf3', 'quiz Nf3 1/3']);
    expect(untouched.size).toBe(0);
    expect(session.skipped).toBe(3);
  });

  it('accepts a castle dragged either way and knows where the king lands', () => {
    const castle = cards('[Event "Test"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *', 'white').at(-1)!;
    const [e1, g1, h1] = ['e1', 'g1', 'h1'].map((key) => parseSquare(key)!);
    expect(matchingReplies(castle, e1, g1)).toHaveLength(1);
    expect(matchingReplies(castle, e1, h1)).toHaveLength(1);
    expect(moveSquares(castle.position, castle.replies[0].uci)).toEqual({ from: e1, to: g1 });
  });
});
