// Run after npm run build. The standalone file includes the same paper and scanner code as the register.
import { build } from 'esbuild';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const cssName = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
const css = await readFile('dist/assets/' + cssName, 'utf8');
const result = await build({
  entryPoints: ['tests/device-check.jsx'], bundle: true, minify: true, write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
});
await mkdir('build', { recursive: true });
await writeFile('build/SoleDesk-Device-Check.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>SoleDesk • Counter check</title><style>${css}
main {margin:5vh auto;padding:24px;max-width:660px;font:16px/1.5 system-ui;color:#142335}
main h1 {font-size:32px;font-weight:750;letter-spacing:-1px}
main h2 {font-size:19px;font-weight:670;margin-bottom:5px}
main section {background:white;border:1px solid #d5e1e4;border-radius:14px;padding:20px;margin-top:14px}
main small {color:#08685e;font-weight:700;letter-spacing:1.6px}
main p {color:#455768}
main button {border-radius:9px;padding:10px 15px;background:#08685e;color:white;font-weight:600;margin:10px 0;cursor:pointer}
main button:disabled {opacity:.45;cursor:default}
main output {display:block;color:#08685e;margin-top:8px;font-weight:600}
[role=dialog] .no-print:has(#wa-phone-input) > div:first-child { display:none }
</style></head><body><div id="root"></div><script>${result.outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script')}</script></body></html>`);
