import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { applyNode } from './position.js';
import { NONE, type GameTree } from './store.js';

const FAMILIES: Record<string, string> = {
  'e4': 'King’s Pawn Opening', 'd4': 'Queen’s Pawn Opening', 'c4': 'English Opening', 'Nf3': 'Réti Opening',
  'b3': 'Nimzo-Larsen Attack', 'b4': 'Polish Opening', 'f4': 'Bird Opening', 'Nc3': 'Van Geet Opening',
  'e4 c5': 'Sicilian Defence', 'e4 e6': 'French Defence', 'e4 c6': 'Caro-Kann Defence', 'e4 d5': 'Scandinavian Defence',
  'e4 Nf6': 'Alekhine Defence', 'e4 d6': 'Pirc Defence', 'e4 g6': 'Modern Defence', 'e4 Nc6': 'Nimzowitsch Defence',
  'e4 b6': 'Owen Defence', 'e4 e5': 'Open Game',
  'e4 e5 Nc3': 'Vienna Game', 'e4 e5 f4': 'King’s Gambit', 'e4 e5 Bc4': 'Bishop’s Opening', 'e4 e5 d4': 'Centre Game',
  'e4 e5 Nf3 Nf6': 'Petrov Defence', 'e4 e5 Nf3 d6': 'Philidor Defence', 'e4 e5 Nf3 f5': 'Latvian Gambit',
  'e4 e5 Nf3 Nc6 Bb5': 'Ruy Lopez', 'e4 e5 Nf3 Nc6 Bc4': 'Italian Game', 'e4 e5 Nf3 Nc6 d4': 'Scotch Game',
  'e4 e5 Nf3 Nc6 c3': 'Ponziani Opening', 'e4 e5 Nf3 Nc6 Nc3': 'Three Knights Opening', 'e4 e5 Nf3 Nc6 Nc3 Nf6': 'Four Knights Game',
  'd4 d5 c4': 'Queen’s Gambit', 'd4 d5 c4 e6': 'Queen’s Gambit Declined', 'd4 d5 c4 dxc4': 'Queen’s Gambit Accepted',
  'd4 d5 c4 c6': 'Slav Defence', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6': 'Semi-Slav Defence', 'd4 d5 c4 e5': 'Albin Countergambit',
  'd4 d5 c4 Nc6': 'Chigorin Defence', 'd4 d5 c4 e6 Nc3 c5': 'Tarrasch Defence',
  'd4 d5 Bf4': 'London System', 'd4 Nf6 Bf4': 'London System', 'd4 d5 Nf3 Nf6 Bf4': 'London System',
  'd4 Nf6 Nf3 e6 Bf4': 'London System', 'd4 Nf6 Nf3 g6 Bf4': 'London System',
  'd4 d5 Nf3 Nf6 e3': 'Colle System', 'd4 Nf6 Bg5': 'Trompowsky Attack', 'd4 d5 e4': 'Blackmar-Diemer Gambit',
  'd4 d5 Nc3 Nf6 Bf4': 'Jobava London System', 'd4 d5 Nc3 Nf6 Bg5': 'Richter-Veresov Attack',
  'd4 f5': 'Dutch Defence', 'd4 e5': 'Englund Gambit', 'd4 Nf6': 'Indian Defence', 'd4 Nf6 c4 e5': 'Budapest Gambit',
  'd4 Nf6 c4 c5': 'Benoni Defence', 'd4 Nf6 c4 c5 d5 b5': 'Benko Gambit',
  'd4 Nf6 c4 e6 Nc3 Bb4': 'Nimzo-Indian Defence', 'd4 Nf6 c4 e6 Nf3 b6': 'Queen’s Indian Defence',
  'd4 Nf6 c4 e6 Nf3 Bb4': 'Bogo-Indian Defence', 'd4 Nf6 c4 e6 g3': 'Catalan Opening', 'd4 Nf6 c4 e6 Nf3 d5 g3': 'Catalan Opening',
  'd4 Nf6 c4 g6': 'King’s Indian Defence', 'd4 Nf6 c4 g6 Nc3 d5': 'Grünfeld Defence',
};

const DEPTH = 10;
const keyOf = (position: Chess): string => makeFen(position.toSetup()).split(' ').slice(0, 2).join(' ');
let table: Map<string, { name: string; depth: number }> | undefined;

function names(): Map<string, { name: string; depth: number }> {
  if (table) return table;
  table = new Map();
  for (const [line, name] of Object.entries(FAMILIES)) {
    const position = Chess.default();
    const sans = line.split(' ');
    for (const san of sans) position.play(parseSan(position, san)!);
    table.set(keyOf(position), { name, depth: sans.length });
  }
  return table;
}

export function openingOf(trees: Iterable<GameTree>): string {
  const known = names();
  const share = new Map<string, number>();
  const depths = new Map<string, number>();
  let entries = 0;
  for (const tree of trees) {
    if (tree.startFen || tree.firstChild[0] === NONE) continue;
    entries++;
    const found: [string, number][] = [];
    const walk = (node: number, position: Chess, depth: number, above: string[]): number => {
      const hit = known.get(keyOf(position));
      const here = hit && !above.includes(hit.name) ? hit : undefined;
      const within = here ? [...above, here.name] : above;
      let lines = 0;
      if (depth < DEPTH) {
        for (const child of tree.childrenOf(node)) lines += walk(child, applyNode(tree, child, position), depth + 1, within);
      }
      lines ||= 1;
      if (here) {
        found.push([here.name, lines]);
        depths.set(here.name, Math.max(depths.get(here.name) ?? 0, here.depth));
      }
      return lines;
    };
    const lines = walk(0, Chess.default(), 0, []);
    for (const [name, count] of found) share.set(name, (share.get(name) ?? 0) + count / lines);
  }
  let best = '';
  for (const [name, weight] of share) {
    if (weight >= entries * 0.8 - 1e-9 && (!best || depths.get(name)! > depths.get(best)!)) best = name;
  }
  return best;
}
