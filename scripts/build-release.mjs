import '../src/domain/pricing.ts';
import { buildIssuer } from './issuer-config.mjs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const version = process.env.SOLEDESK_VERSION || pkg.version;
if (!/^\d+\.\d+\.\d+-test\.\d+$/.test(version)) throw new Error('Expected a TEST release number');
const formats = JSON.parse(await readFile('src/storage/versions.json', 'utf8'));
// Include the bundled fonts' license notices in the verified offline assets.
const resolve = createRequire(import.meta.url).resolve;
const notices = await Promise.all(['dm-sans', 'noto-sans-sinhala', 'noto-sans-tamil'].map(font =>
  readFile(resolve('@fontsource-variable/' + font + '/LICENSE'), 'utf8')));
const css = (await readdir('dist/assets')).find(name => name.endsWith('.css'));
if (!css) throw new Error('Missing app stylesheet');
await appendFile(join('dist/assets', css), '\n/*!\n' + notices.join('\n') + '\n*/\n');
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
