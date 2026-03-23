import { loadTrainingReviews, readLibraryBackup, restoreLibraryBackup, type StoredSourceMeta, type StoredWorkspace } from './storage.js';

const FORMAT = 'PrepCove Library';
const HEADER_LIMIT = 64 * 1024 * 1024;
type LibraryArchive = { workspaces: StoredWorkspace[]; sources: StoredSourceMeta[]; reviews: [string, { due: number; interval: number }][] };

export async function makeLibraryArchive(): Promise<Blob> {
  const [{ workspaces, sources }, reviews] = await Promise.all([readLibraryBackup(), loadTrainingReviews()]);
  const metadata = sources.map(({ data, ...meta }) => ({ ...meta, size: data.byteLength }));
  const header = new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: 1, workspaces, sources: metadata, reviews: [...reviews] }));
  if (header.length > HEADER_LIMIT) throw new Error('The collection details is too large to back up.');
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, header.length);
  return new Blob([prefix, header, ...sources.map(({ data }) => data)], { type: 'application/octet-stream' });
}

export async function readLibraryArchive(blob: Blob): Promise<LibraryArchive & { sources: (StoredSourceMeta & { data: ArrayBuffer })[] }> {
  const invalid = () => new Error('This is not a complete PrepCove backup.');
  if (blob.size < 5) throw invalid();
  const length = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0);
  if (!length || length > HEADER_LIMIT || length + 4 > blob.size) throw invalid();
  const header = JSON.parse(await blob.slice(4, 4 + length).text());
  if (header?.format !== FORMAT || header.version !== 1 || !Array.isArray(header.workspaces) || !Array.isArray(header.sources)) throw invalid();
  let offset = 4 + length;
  const ids = new Set<string>();
  const sources = [];
  for (const source of header.sources) {
    if (typeof source?.id !== 'string' || ids.has(source.id) || typeof source.name !== 'string' ||
        !Number.isFinite(source.addedAt) || !Number.isSafeInteger(source.size) || source.size < 0 || offset + source.size > blob.size) throw invalid();
    ids.add(source.id);
    const data = await blob.slice(offset, offset + source.size).arrayBuffer();
    sources.push({ id: source.id, name: source.name, addedAt: source.addedAt, size: source.size, data });
    offset += source.size;
  }
  if (offset !== blob.size) throw invalid();
  for (const workspace of header.workspaces) {
    if (typeof workspace?.id !== 'string' || !Array.isArray(workspace.chapters) ||
        (workspace.name !== undefined && typeof workspace.name !== 'string') ||
        (workspace.groups !== undefined && (!Array.isArray(workspace.groups) || workspace.groups.some((name: unknown) => typeof name !== 'string'))) ||
        !Number.isSafeInteger(workspace.currentIndex) || workspace.currentIndex < 0 ||
        (workspace.attribution !== undefined && ['collectionId', 'author', 'title'].some((key) => typeof workspace.attribution?.[key] !== 'string'))) throw invalid();
    for (const chapter of workspace.chapters) {
      if (typeof chapter?.title !== 'string' || typeof chapter.subtitle !== 'string' ||
          (chapter.group !== undefined && typeof chapter.group !== 'string') ||
          !(typeof chapter.pgn === 'string' || (ids.has(chapter.sourceId) && Number.isSafeInteger(chapter.entryIndex) && chapter.entryIndex >= 0))) throw invalid();
    }
  }
  const reviews = header.reviews ?? [];
  if (!Array.isArray(reviews) || reviews.some((item) => !Array.isArray(item) || typeof item[0] !== 'string' ||
      !Number.isFinite(item[1]?.due) || !Number.isFinite(item[1]?.interval) || item[1].interval < 0)) throw invalid();
  return { workspaces: header.workspaces, sources, reviews };
}

export async function restoreArchive(blob: Blob): Promise<number> {
  const { workspaces, sources, reviews } = await readLibraryArchive(blob);
  if (!confirm(`Restore ${workspaces.length} collections and ${sources.length} imported sources as new copies?`)) return 0;
  await restoreLibraryBackup(workspaces, sources, reviews);
  return workspaces.length;
}
