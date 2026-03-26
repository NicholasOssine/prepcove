import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
export default defineConfig({
  base: '/',
  define: { __PREPCOVE_VERSION__: JSON.stringify(version) },
  server: { proxy: { '/api': 'http://127.0.0.1:' + (process.env.PREPCOVE_AUTH_PORT || '8787') } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
