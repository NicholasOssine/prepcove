import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { register } from 'node:module';

register('tsx/esm', pathToFileURL('./'));
const { scanGames } = await import('../src/parse/scan.ts');
const { parseGame } = await import('../src/parse/tokenizer.ts');

const dir = process.argv[2];
if (!dir) { console.error('usage: npm run bench -- <directory-of-pgns>'); process.exit(1); }

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : e.name.toLowerCase().endsWith('.pgn') ? [p] : [];
});

const files = walk(dir);
const seen = new Set();
let totBytes = 0, totGames = 0, totNodes = 0, totCmtBytes = 0, totMs = 0, totErr = 0, unique = 0;

console.log('  bytes    games    nodes   scan   parse  cmt%  file');
console.log('  '.padEnd(62, '-'));

for (const f of files) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  const key = `${bytes.length}:${Buffer.from(bytes.subarray(0, 200)).toString('base64')}`;
  if (seen.has(key)) continue;
  seen.add(key); unique++;

  let t = performance.now();
  const games = scanGames(bytes);
  const scanMs = performance.now() - t;

  t = performance.now();
  let nodes = 0, cmtBytes = 0, errs = 0;
  for (const g of games) {
    const { tree, errors } = parseGame(bytes, g);
    nodes += tree.size - 1;
    errs += errors.length;
    for (const ranges of tree.comments.values()) for (const [a, b] of ranges) cmtBytes += b - a;
  }
  const parseMs = performance.now() - t;

  totBytes += bytes.length; totGames += games.length; totNodes += nodes;
  totCmtBytes += cmtBytes; totMs += scanMs + parseMs; totErr += errs;

  console.log(
    `${(bytes.length / 1048576).toFixed(2).padStart(7)}M ${String(games.length).padStart(7)} ` +
    `${String(nodes).padStart(8)} ${scanMs.toFixed(0).padStart(5)}ms ${parseMs.toFixed(0).padStart(6)}ms ` +
    `${((100 * cmtBytes) / bytes.length).toFixed(0).padStart(4)}%  ${path.basename(f).slice(0, 44)}`,
  );
}

console.log('  '.padEnd(62, '-'));
console.log(`${unique} unique files (${files.length - unique} duplicates skipped)`);
console.log(`${(totBytes / 1048576).toFixed(1)} MiB · ${totGames.toLocaleString()} games · ${totNodes.toLocaleString()} nodes`);
console.log(`tree memory : ${(totNodes * 17 / 1048576).toFixed(1)} MiB   (object-per-node would be ${(totNodes * 400 / 1048576).toFixed(0)} MiB)`);
console.log(`comments    : ${((100 * totCmtBytes) / totBytes).toFixed(0)}% of all bytes`);
console.log(`total time  : ${totMs.toFixed(0)} ms   ·   SAN rejects: ${totErr}`);
