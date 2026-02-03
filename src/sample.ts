import { listWorkspaces, storeWorkspace } from './storage.js';

export async function createSample(): Promise<void> {
  const existing = (await listWorkspaces()).find((item) => item.id === 'prepcove-sample');
  if (!existing || !existing.chapters[0]?.pgn?.includes('(6. Be3')) {
    const games = [
      ['Najdorf · Main line', 'Open Sicilian', 'Open Sicilian', '[Event "Najdorf · Main line"]\n[White "Open Sicilian"]\n[Black ""]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Bg5 (6. Be3 e5 7. Nb3) 6... e6 7. f4 *'],
      ['Classical', 'Open Sicilian', 'Open Sicilian', '[Event "Classical"]\n[White "Open Sicilian"]\n[Black ""]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 Nc6 *'],
      ['Alapin', 'Anti-Sicilians', 'Anti-Sicilians', '[Event "Alapin"]\n[White "Anti-Sicilians"]\n[Black ""]\n[Result "*"]\n\n1. e4 c5 2. c3 Nf6 3. e5 Nd5 4. d4 cxd4 5. Nf3 *'],
    ];
    const now = Date.now();
    await storeWorkspace({
      id: 'prepcove-sample', name: 'Sicilian preparation',
      groups: ['Open Sicilian', 'Anti-Sicilians'],
      chapters: games.map(([title, subtitle, group, pgn]) => ({ title, subtitle, group, pgn })),
      currentIndex: 0, createdAt: existing?.createdAt ?? now, updatedAt: now,
    });
  }
}
