import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve('dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ['index.html', 'dashboard.html', 'embed.js']) {
  cpSync(resolve(name), resolve('dist', name));
}
cpSync(resolve('assets'), resolve('dist/assets'), { recursive: true });
console.log('Static site built. Server code and Supabase schema are excluded from publish output.');
