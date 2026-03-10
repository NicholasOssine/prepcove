import { describe, expect, it } from 'vitest';
import { parseComment, parseGame, scanGames } from './parser.js';
import {
  LEVELS, scheduleReview, TrainingRun, trainingCards, type Outcome, type Review, type Step,
  type TrainingMode,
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
});
