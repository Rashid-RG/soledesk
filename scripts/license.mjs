import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { releasePayload, verifyRelease } from '../src/updates/signed.ts';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dateLabel, validId } from '../src/domain/license.ts';
import { check, current, initialize, issue, publisher, publicPath, root, termStatus } from './issuer.mjs';

const [action, requestPath, argument, confirmation, ...extra] = process.argv.slice(2);
const usage = 'Use init, build, list, activate REQUEST monthly|annual, renew REQUEST monthly|annual, cancel REQUEST, resume REQUEST or replace REQUEST TRANSFER --retired.';

async function main() {
  if (!action || action === '--help') { console.log(usage); return; }
  if (action === 'init' && !requestPath) {
    initialize();
    console.log('TEST issuer initialized. Keep the entire vault private and backed up. Build with', publicPath);
    return;
  }
  const issuer = publisher();
  if (action === 'build' && !requestPath) {
    check(process.env.npm_execpath, 'Use npm run build:licensed.');
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {
      stdio: 'inherit', env: { ...process.env, SOLEDESK_LICENSE_PUBLIC_KEY: publicPath },
    });
    const manifest = 'dist/release.json';
    const release = JSON.parse(readFileSync(manifest, 'utf8'));
    const signing = await crypto.subtle.importKey('pkcs8', readFileSync(join(root,'issuer.pk8')),
      { name:'ECDSA', namedCurve:'P-256' }, false, ['sign']);
    const signed = await crypto.subtle.sign({ name:'ECDSA', hash:'SHA-256' }, signing, releasePayload(release));
    release.signature = Buffer.from(signed).toString('base64');
    await verifyRelease(release, issuer);
    writeFileSync(manifest, JSON.stringify(release));
    return;
  }
  if (action === 'list' && !requestPath) {
    for (const shop of readdirSync(root).filter(validId)) {
      const state = await current(shop, issuer);
      if (state) {
        const g = state.previous;
        const status = termStatus(g);
        console.log(shop, g.subscription, g.plan, status, dateLabel(g.until), 'revision', g.serial);
      }
    }
    return;
  }
  check(['activate','renew','cancel','resume','replace'].includes(action) && requestPath && !extra.length, usage);
  const replacing = action === 'replace';
  const paid = action === 'activate' || action === 'renew';
  check(replacing ? argument && confirmation === '--retired' : !confirmation && (paid || !argument), replacing ? 'Confirm retirement with --retired and provide the owner transfer file.' : usage);
  const { grant, dir } = await issue({
    action, text: readFileSync(requestPath, 'utf8'), plan: paid ? argument : undefined,
    transfer: replacing ? readFileSync(argument) : undefined, retired: replacing,
  });
  console.log('Issued', grant.status, grant.plan, 'until', dateLabel(grant.until), 'in', dir);
  if (grant.serial === 1 || replacing) console.log('Deliver the new owner transfer file separately. Keep it off the counter.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
