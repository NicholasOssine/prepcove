import { loadTrainingReviews, readLibraryBackup } from './storage.js';

const FORMAT = 'PrepCove Library';
const HEADER_LIMIT = 64 * 1024 * 1024;

export async function makeLibraryArchive(): Promise<Blob> {
  const [{ workspaces, sources }, reviews] = await Promise.all([readLibraryBackup(), loadTrainingReviews()]);
  const metadata = sources.map(({ data, ...meta }) => ({ ...meta, size: data.byteLength }));
  const header = new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: 1, workspaces, sources: metadata, reviews: [...reviews] }));
  if (header.length > HEADER_LIMIT) throw new Error('The collection details is too large to back up.');
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, header.length);
  return new Blob([prefix, header, ...sources.map(({ data }) => data)], { type: 'application/octet-stream' });
}
