// Run only on the publisher's machine. No issuer secret is needed on a shop PC.
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { GRACE, LICENSE, validId, verifyRequest, verifyGrant, signDocument, dateLabel } from '../src/domain/license.ts';

const root = resolve(process.env.SOLEDESK_ISSUER_HOME || join(homedir(), '.soledesk-test-issuer'));
const [action, requestPath, argument, confirmation, ...extra] = process.argv.slice(2);
const read = path => readFileSync(path, 'utf8');
const write = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: 'wx', flush: true });
const check = (ok, message) => { if (!ok) throw new Error(message); };
const usage = 'Use init, build, list, activate REQUEST monthly|annual, renew REQUEST monthly|annual, cancel REQUEST, resume REQUEST or replace REQUEST TRANSFER --retired.';
const publicPath = join(root, 'public.pem');
const privatePath = join(root, 'issuer.pk8');
const grantName = 'counter.solelicense';
const transferName = 'owner.soletransfer';

function guardRoot() {
  const parent = existsSync(root) ? realpathSync(root) : realpathSync(resolve(root, '..'));
  const repo = realpathSync(resolve(import.meta.dirname, '..'));
  check(parent !== repo && !parent.startsWith(repo + sep), 'Keep the TEST issuer directory outside the project.');
}

// Calendar months and years with month-end clamping, preserving the Colombo time of day.
function extend(time, plan) {
  const offset = 330 * 60000;
  const date = new Date(time + offset);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + (plan === 'annual' ? 12 : 1), 1);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.getTime() - offset;
}

async function current(shop, issuer) {
  const folder = join(root, shop);
  if (!existsSync(folder)) return;
  const entries = readdirSync(folder).filter(s => /^\d+$/.test(s)).map(Number).sort((a, b) => b - a);
  if (!entries.length) return;
  check(entries[0] === entries.length, 'Incomplete issuer history. Recover the issuer records first.');
  const doc = read(join(folder, String(entries[0]), grantName));
  const previous = await verifyGrant(doc, issuer, shop, JSON.parse(JSON.parse(doc).body).device);
  check(previous.serial === entries[0], 'Issuer history mismatch.');
  const lastTransfer = previous.transferSerial;
  check(existsSync(join(folder, String(lastTransfer), transferName)), 'Missing transfer record. Restore the issuer vault.');
  return { previous, transfer: join(folder, String(lastTransfer), transferName) };
}

async function main() {
  if (!action || action === '--help') { console.log(usage); return; }
  guardRoot();
  if (action === 'init' && !requestPath) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    mkdirSync(root, { mode: 0o700 });
    write(privatePath, privateKey.export({ type: 'pkcs8', format: 'der' }));
    write(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
    console.log('TEST issuer initialized. Keep the entire vault private and backed up. Build with', publicPath);
    return;
  }
  check(existsSync(publicPath), 'No TEST issuer. Use init on the publisher machine.');
  if (action === 'build' && !requestPath) {
    check(process.env.npm_execpath, 'Use npm run build:licensed.');
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {
      stdio: 'inherit', env: { ...process.env, SOLEDESK_LICENSE_PUBLIC_KEY: publicPath },
    });
    return;
  }
  const issuer = createPublicKey(read(publicPath)).export({type: 'spki', format: 'der'}).toString('base64');
  if (action === 'list' && !requestPath) {
    for (const shop of readdirSync(root).filter(validId)) {
      const state = await current(shop, issuer);
      if (state) {
        const g = state.previous;
        const now = Date.now();
        const status = now < g.until ? g.status :
          g.status === 'active' && now < g.until + GRACE ? 'grace' : 'expired';
        console.log(shop, g.subscription, g.plan, status, dateLabel(g.until), 'revision', g.serial);
      }
    }
    return;
  }
  check(['activate','renew','cancel','resume','replace'].includes(action) && requestPath && !extra.length, usage);
  const request = await verifyRequest(read(requestPath), issuer);
  const { shop, device } = request;
  const state = await current(shop, issuer);
  const prior = state?.previous;
  const issued = Date.now();
  const replacing = action === 'replace';
  check(action === 'activate' ? !prior : !!prior, prior ? 'Shop already activated.' : 'Shop is not activated.');
  check(!prior || issued >= prior.issued, 'Check issuer clock.');
  if (replacing) {
    check(argument && confirmation === '--retired' && prior.device !== device,
      'Confirm that the old counter has stopped and provide the new device request and owner transfer file.');
    const expected = readFileSync(state.transfer);
    const received = readFileSync(argument);
    check(expected.length === received.length && timingSafeEqual(expected, received), 'Invalid or superseded transfer file.');
  } else {
    check(!prior || prior.device === device, 'This request is from a different counter. Use replace.');
    check(request.installed === (prior?.serial ?? 0), 'Stale request. Install the latest license and export a new request.');
    check(!confirmation, usage);
  }
  const grant = { type: LICENSE, shop, device, subscription: prior?.subscription ?? randomUUID(),
    serial: (prior?.serial ?? 0) + 1, transferSerial: replacing ? prior.serial + 1 : prior?.transferSerial ?? 1, issued, plan: prior?.plan, status: prior?.status, until: prior?.until };
  if (action === 'activate' || action === 'renew') {
    check(['monthly','annual'].includes(argument), usage);
    grant.plan = argument;
    grant.until = extend(Math.max(prior?.until ?? 0, issued), argument);
    grant.status = 'active';
  } else if (action === 'cancel' || action === 'resume') {
    check(!argument, usage);
    grant.status = action === 'cancel' ? 'cancelled' : 'active';
    check(prior.status !== grant.status && prior.until > issued, 'No applicable status change. Check the paid term.');
  }
  const privateKey = await crypto.subtle.importKey('pkcs8', readFileSync(privatePath),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const doc = await signDocument(grant, privateKey);
  await verifyGrant(doc, issuer, shop, device);
  const folder = join(root, shop);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dir = join(folder, String(grant.serial));
  // Publish a complete, immutable revision. A competing operation cannot overwrite a nonempty directory.
  const tmp = mkdtempSync(join(folder, '.pending-'));
  try {
    write(join(tmp, grantName), doc);
    if (!prior || replacing) write(join(tmp, transferName), randomBytes(32).toString('base64url'));
    if (replacing) {
      const retirement = await signDocument({ ...grant, device: prior.device, status: 'retired' }, privateKey);
      write(join(tmp, 'retired.solelicense'), retirement);
    }
    renameSync(tmp, dir);
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true });
  }
  console.log('Issued', grant.status, grant.plan, 'until', dateLabel(grant.until), 'in', dir);
  if (!prior || replacing) console.log('Deliver the new owner transfer file separately. Keep it off the counter.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
