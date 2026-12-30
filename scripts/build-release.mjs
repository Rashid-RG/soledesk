import '../src/domain/pricing.ts';
import { buildIssuer } from './issuer-config.mjs';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const version = process.env.SOLEDESK_VERSION || pkg.version;
if (!/^\d+\.\d+\.\d+-test\.\d+$/.test(version)) throw new Error('Expected a TEST release number');
const formats = JSON.parse(await readFile('src/storage/versions.json', 'utf8'));
const files = {};
for (const path of (await readdir('dist', { recursive: true })).sort()) {
  const name = '/' + path.replaceAll('\\', '/');
  if (name === '/sw.js' || !/\.(js|css|html|webmanifest|png|svg|jpe?g|webp|woff2?)$/.test(name)) continue;
  files[name] = createHash('sha256').update(await readFile(join('dist', path))).digest('hex');
}
if (!files['/index.html'] || !files['/manifest.webmanifest']) throw new Error('Missing app files');
const worker = createHash('sha256').update(await readFile('dist/sw.js')).digest('hex');
await writeFile('dist/release.json', JSON.stringify({ protocol: 1, issuer: buildIssuer(), version, ...formats, worker, files }));
console.log('SoleDesk', version, Object.keys(files).length, 'offline files');
