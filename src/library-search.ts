import { indexCollection, namesOnly, searchRows, type SearchIndex } from '../server/search.mjs';
import { tagWords } from '../server/tags.mjs';
import { scanGames } from './parser.js';
import { getSource, type StoredWorkspace } from './storage.js';

interface Reading { stamp: string; names: SearchIndex; full?: SearchIndex; done: Promise<void> }
const read = new Map<string, Reading>();
const decoder = new TextDecoder();

async function readMoves(workspace: StoredWorkspace): Promise<SearchIndex> {
  const files = new Map<string, { data: Uint8Array; games: ReturnType<typeof scanGames> }>();
  for (const { pgn, sourceId } of workspace.chapters) {
    if (pgn || !sourceId || files.has(sourceId)) continue;
    const buffer = await getSource(sourceId);
    const data = new Uint8Array(buffer ?? new ArrayBuffer(0));
    files.set(sourceId, { data, games: scanGames(data) });
  }
  return indexCollection({
    chapters: workspace.chapters.map(({ title, subtitle, group, pgn, sourceId, entryIndex }) => ({
      title, subtitle, group,
      get pgn() {
        const file = pgn ? undefined : files.get(sourceId ?? '');
        const game = file?.games[entryIndex ?? -1];
        return file && game ? decoder.decode(file.data.subarray(game.start, game.end)) : pgn ?? '';
      },
    })),
  });
}

export function readPgn(files: Uint8Array[]): Promise<SearchIndex> {
  const chapters = files.flatMap((data) => scanGames(data).map((game) => ({
    get pgn() { return decoder.decode(data.subarray(game.start, game.end)); },
  })));
  return indexCollection({ chapters });
}

export function sideOf(index: SearchIndex | undefined): 'white' | 'black' | undefined {
  const white = index?.sides?.white ?? 0, black = index?.sides?.black ?? 0;
  if (white + black === 0) return undefined;
  return white / (white + black) >= .7 ? 'white' : black / (white + black) >= .7 ? 'black' : undefined;
}

function reading(workspace: StoredWorkspace): Reading {
  const size = workspace.chapters.reduce((sum, chapter) => sum + (chapter.pgn?.length ?? 0), 0);
  const stamp = [workspace.updatedAt, workspace.chapters.length, size].join();
  const known = read.get(workspace.id);
  if (known?.stamp === stamp) return known;
  const next: Reading = { stamp, names: namesOnly(workspace), done: Promise.resolve() };
  next.done = readMoves(workspace).then((index) => { next.full = index; }, (error) => { console.error('Could not read a collection for search', error); });
  read.set(workspace.id, next);
  return next;
}

export async function readCollection(workspace: StoredWorkspace): Promise<SearchIndex | undefined> {
  const known = reading(workspace);
  await known.done;
  return known.full;
}

export function warmLibrarySearch(workspaces: StoredWorkspace[]): void {
  workspaces.forEach(reading);
}

export async function searchLibrary(text: string, workspaces: StoredWorkspace[], more: () => void): Promise<StoredWorkspace[]> {
  const readings = new Map(workspaces.map((workspace) => [workspace.id, reading(workspace)]));
  const all = Promise.all([...readings.values()].map(({ done }) => done));
  const ready = await Promise.race([all.then(() => true), new Promise<boolean>((go) => { setTimeout(go, 600, false); })]);
  if (!ready) void all.then(more);
  const rows = workspaces.map((workspace) => ({
    id: workspace.id, title: workspace.name ?? '', opening: '', author: workspace.attribution?.author ?? '', side: workspace.side, workspace,
    tags: tagWords(workspace.tags, workspace.openings),
  }));
  const found = searchRows(text, rows, (id) => readings.get(id)?.full ?? readings.get(id)?.names)
    .sort((a, b) => b.match - a.match).map(({ row }) => row.workspace);
  const part = text.trim().toLowerCase();
  return [...found, ...workspaces.filter((item) => !found.includes(item) && (item.name ?? '').toLowerCase().includes(part))];
}
