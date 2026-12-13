import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import {createHash} from 'node:crypto';
import { resolve } from 'node:path';

const out = resolve('dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ['index.html', 'dashboard.html', 'embed.js']) {
  cpSync(resolve(name), resolve('dist', name));
}
cpSync(resolve('assets'), resolve('dist/assets'), { recursive: true });
// Download the pinned public decoder during build, never during private backup processing.
const wasmUrl='https://raw.githubusercontent.com/use-strict/7z-wasm/521d2cf93f5964f4e77b01049e19f1b29305c454/7zz.wasm';
const r=await fetch(wasmUrl,{redirect:'error',signal:AbortSignal.timeout(30000)});
if(!r.ok)throw Error('Unable to fetch pinned backup decoder.');
const bytes=Buffer.from(await r.arrayBuffer());
const gitHash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
if(bytes.length!==1651931||gitHash!=='337cfa5ac2e9ed01d9dfc5b9aeb8f2742e025502')throw Error('Backup decoder integrity check failed.');
writeFileSync(resolve(out,'assets/vendor/sqg-7zip/7zz.wasm'),bytes);
console.log('Static site built. Server code and Supabase schema are excluded from publish output.');
