import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = { cwd: root, env: process.env, stdio: 'inherit' };
const auth = spawn(process.execPath, ['--env-file-if-exists=' + resolve(root, '.env'), resolve(root, 'server', 'auth-server.mjs')], options);
const site = spawn(process.execPath, [resolve(root, 'node_modules', 'vite', 'bin', 'vite.js'), ...process.argv.slice(2)], options);
const children = [auth, site];
let closing = false;

function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) if (!child.killed) child.kill();
  process.exitCode = code;
}

for (const child of children) child.on('exit', (code) => {
  if (!closing) close(code ?? 1);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => close());
