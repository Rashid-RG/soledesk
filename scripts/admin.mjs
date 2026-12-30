import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { administration } from './administration.mjs';

const handle = administration();
const token = randomBytes(32).toString('hex');
const files = new Map([['/', ['index.html', 'text/html']], ['/admin.js', ['admin.js', 'text/javascript']],
  ['/admin.css', ['admin.css', 'text/css']]]);
let origin;
const stop = () => { server.close(); server.closeAllConnections(); };
const idle = setTimeout(stop, 30 * 60000).unref();

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  function json(code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }
  if ('http://' + req.headers.host !== origin) return json(403, { error: 'Invalid local address.' });
  if (req.method === 'GET' && files.has(req.url)) {
    const [file, mime] = files.get(req.url);
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    return res.end(readFileSync(new URL('./admin/' + file, import.meta.url)));
  }
  if (req.method !== 'POST' || req.headers.origin !== origin ||
      req.headers.authorization !== 'Bearer ' + token || req.headers['content-type'] !== 'application/json' ||
      !/^\/api\/[a-z]+$/.test(req.url)) return json(403, { error: 'Open the private link from the publisher window.' });
  idle.refresh();
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32768) return json(413, { error: 'File too large.' });
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (req.url === '/api/close') {
      res.once('finish', stop);
      return json(200, {});
    }
    return json(200, await handle(req.url.slice(5), data));
  } catch (e) {
    const message = e.code || e instanceof SyntaxError || e instanceof TypeError ?
      'Cannot complete this operation. Check the request, issuer files and latest shop revision.' : e.message;
    return json(400, { error: message });
  }
});
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  const link = origin + '/#' + token;
  console.log('SoleDesk TEST publisher. Keep this local link private. Close this window to stop.\n' + link);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    spawn('explorer.exe', [link], { stdio: 'ignore' }).on('error', () => console.log('Open the link above.'));
  }
});
