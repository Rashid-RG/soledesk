// Run after npm run build. The standalone file includes the same paper and scanner code as the register.
import { build } from 'esbuild';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const {version}=JSON.parse(await readFile('dist/release.json','utf8'));
const cssName = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
const css = await readFile('dist/assets/' + cssName, 'utf8');
const result = await build({
  entryPoints: ['tests/device-check.jsx'], bundle: true, minify: true, write: false,
  define: { __SOLE_VERSION__:JSON.stringify(version), 'process.env.NODE_ENV': '"production"' },
});
await mkdir('build', { recursive: true });
await writeFile('build/SoleDesk-Device-Check.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>SoleDesk • Counter check</title><style>${css}
body {background:#f1f5f9}
</style></head><body><div id="root"></div><script>${result.outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script')}</script></body></html>`);
