// Run only on the publisher's machine. No issuer secret is needed on a shop PC.
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { quote } from '../src/domain/pricing.ts';
import { GRACE, LICENSE, validId, verifyRequest, verifyGrant, signDocument } from '../src/domain/license.ts';

export const root = resolve(process.env.SOLEDESK_ISSUER_HOME || join(homedir(), '.soledesk-test-issuer'));
const read = path => readFileSync(path, 'utf8');
const write = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: 'wx', flush: true });
export const check = (ok, message) => { if (!ok) throw new Error(message); };
export const publicPath = join(root, 'public.pem');
const privatePath = join(root, 'issuer.pk8');
const grantName = 'counter.solelicense';
const transferName = 'owner.soletransfer';

export function guardRoot() {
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

export async function current(shop, issuer) {
  check(validId(shop), 'Invalid shop ID.');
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


export function initialize() {
  guardRoot();
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  mkdirSync(root, { mode: 0o700 });
  write(privatePath, privateKey.export({ type: 'pkcs8', format: 'der' }));
  write(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
}

export function publisher() {
  guardRoot();
  check(existsSync(publicPath), 'No TEST issuer. Use init on the publisher machine.');
  return createPublicKey(read(publicPath)).export({type: 'spki', format: 'der'}).toString('base64');
}

export function termStatus(g, now = Date.now()) {
  if (now < g.until) return g.status;
  return g.status === 'active' && now < g.until + GRACE ? 'grace' : 'expired';
}

// Both the CLI and publisher dashboard validate the signed request and current
// history here. A browser preview conveys no authority to change the vault.
export async function prepare({ action, text, plan, transfer, retired, expectedShop, expectedSerial }) {
  check(['activate','renew','cancel','resume','replace'].includes(action), 'Choose a subscription action.');
  const issuer = publisher();
  const request = await verifyRequest(text, issuer);
  const { shop, device } = request;
  check(expectedShop === undefined || expectedShop === shop, 'Select a request from this shop.');
  const state = await current(shop, issuer);
  const prior = state?.previous;
  check(expectedSerial === undefined || (prior?.serial ?? 0) === expectedSerial,
    'This shop has changed. Refresh the dashboard and review the latest license.');
  const issued = Date.now();
  const replacing = action === 'replace';
  check(action === 'activate' ? !prior : !!prior, prior ? 'Shop already activated.' : 'Shop is not activated.');
  check(!prior || issued >= prior.issued, 'Check issuer clock.');
  if (replacing) {
    check(transfer && retired === true && prior.device !== device,
      'Confirm that the old counter has stopped and provide the new device request and owner transfer file.');
    const expected = readFileSync(state.transfer);
    const received = Buffer.from(transfer);
    check(expected.length === received.length && timingSafeEqual(expected, received), 'Invalid or superseded transfer file.');
    check(request.installed === 0, 'A replacement needs a new device request.');
  } else {
    check(!prior || prior.device === device, 'This request is from a different counter. Use replace.');
    check(request.installed === (prior?.serial ?? 0), 'Stale request. Install the latest license and export a new request.');
  }
  const grant = { type: LICENSE, shop, device, subscription: prior?.subscription ?? randomUUID(),
    serial: (prior?.serial ?? 0) + 1, transferSerial: replacing ? prior.serial + 1 : prior?.transferSerial ?? 1, issued, plan: prior?.plan, status: prior?.status, until: prior?.until };
  if (action === 'activate' || action === 'renew') {
    check(['monthly','annual'].includes(plan), 'Choose a monthly or annual plan.');
    grant.plan = plan;
    grant.until = extend(Math.max(prior?.until ?? 0, issued), plan);
    grant.status = 'active';
  } else if (action === 'cancel' || action === 'resume') {
    check(!plan, 'Choose a monthly or annual plan.');
    grant.status = action === 'cancel' ? 'cancelled' : 'active';
    check(prior.status !== grant.status && prior.until > issued, 'No applicable status change. Check the paid term.');
  }
  return { grant, issuer, prior };
}

export async function issue(input, customer) {
  const { grant, issuer, prior } = await prepare(input);
  const { shop, device } = grant;
  const replacing = input.action === 'replace';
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
    write(join(tmp, 'quote.json'), JSON.stringify(quote(input.action, grant.plan)));
    if (grant.serial === 1 && customer) write(join(tmp, 'customer.json'), JSON.stringify(customer));
    if (grant.serial === 1 || replacing) write(join(tmp, transferName), randomBytes(32).toString('base64url'));
    if (replacing) {
      const retirement = await signDocument({ ...grant, device: prior.device, status: 'retired' }, privateKey);
      write(join(tmp, 'retired.solelicense'), retirement);
    }
    renameSync(tmp, dir);
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true });
  }
  return { grant, dir };
}
