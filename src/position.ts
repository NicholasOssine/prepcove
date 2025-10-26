import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';

export const rootPosition = (fen: string | undefined): Chess => {
  if (!fen) return Chess.default();
  const setup = parseFen(fen);
  if (!setup.isOk) return Chess.default();
  return Chess.fromSetup(setup.value).unwrap(
    (p) => p,
    () => Chess.default(),
  );
};
