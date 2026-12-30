import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { access, activationRequest, createDevice, DAY, GRACE, reviewGrant, TRIAL, verifyGrant } from '../src/domain/license.ts';
import { enroll, issueCode, seal, inspect, prepareRestore, auditRecovery } from '../src/storage/backup.ts';
import { commitSnapshot, licenseDevice, loadLocalSnapshot } from '../src/storage/idbStore.ts';
import { checkLicense, inspectLicense } from '../src/storage/licensing.ts';
import { createShop } from '../src/data/shop.ts';
import { buildIssuer } from '../scripts/issuer-config.mjs';

function issuer(t) {
  const work = mkdtempSync(join(tmpdir(), 'sole-publisher-'));
  t.after(() => rmSync(work, {recursive:true, force:true}));
  const root = join(work, 'publisher');
  function command(...args) {
    const result = spawnSync(process.execPath, ['scripts/license.mjs', ...args], {
      env: {...process.env, SOLEDESK_ISSUER_HOME: root}, encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout;
  }
  command('init');
  const key = createPublicKey(readFileSync(join(root, 'public.pem'))).export({type:'spki',format:'der'}).toString('base64');
  const shop = crypto.randomUUID();
  const path = (serial, name = 'counter.solelicense') => join(root, shop, String(serial), name);
  const read = (serial, name) => readFileSync(path(serial, name), 'utf8');
  async function request(device) {
    const file = join(work, crypto.randomUUID() + '.solerequest');
    writeFileSync(file, await activationRequest(device, shop, key));
    return file;
  }
  return { root, command, key, shop, path, read, request };
}

test('TEST issuer signs a device-bound paid term, renews remaining time and supports end-of-term cancellation', async t => {
  const {root, command, key, shop, read, request} = issuer(t);
  const device = await createDevice(false);
  assert.equal(device.keys.privateKey.extractable, false);
  const first = await request(device);
  assert.throws(() => command('init'));
  command('activate', first, 'monthly');
  assert.throws(() => command('activate', first, 'annual'), /already activated/);
  assert.throws(() => command('renew', first, 'annual'), /Stale/);
  const active = await reviewGrant(read(1), key, shop, device);
  assert.ok(active.until >= active.issued + 28 * DAY && active.until <= active.issued + 31 * DAY);
  assert.equal(access(device, active, active.until - 15 * DAY).message, '');
  assert.match(access(device, active, active.until - DAY).message, /1 day\./);
  assert.equal(access(device, active, active.until).label, 'Renewal grace');
  assert.equal(access(device, active, active.until + GRACE - 1).allowShift, true);
  assert.equal(access(device, active, active.until + GRACE).allowShift, false);
  const changed = JSON.parse(read(1));
  changed.body = changed.body.replace('monthly', 'annual');
  await assert.rejects(reviewGrant(JSON.stringify(changed), key, shop, device), /Cannot verify/);
  await assert.rejects(reviewGrant(read(1), key, crypto.randomUUID(), device), /another shop/);
  await assert.rejects(reviewGrant(read(1), issuer(t).key, shop, device), /Cannot verify/);
  await assert.rejects(reviewGrant(read(1), key, shop, device, active.issued - DAY), /date and time/);
  device.serial = 1;
  command('cancel', await request(device));
  const cancelled = await reviewGrant(read(2), key, shop, device);
  assert.equal(cancelled.until, active.until);
  assert.equal(access(device, cancelled, active.until - 1).allowShift, true);
  assert.equal(access(device, cancelled, active.until).allowShift, false);
  device.serial = 2;
  command('resume', await request(device));
  assert.equal((await reviewGrant(read(3), key, shop, device)).status, 'active');
  device.serial = 3;
  command('renew', await request(device), 'annual');
  const renewed = await reviewGrant(read(4), key, shop, device);
  assert.equal(renewed.subscription, active.subscription);
  assert.ok(renewed.until >= active.until + 365 * DAY);
  assert.ok(command('list').includes(active.subscription));
  const prev = process.env.SOLEDESK_LICENSE_PUBLIC_KEY;
  try {
    process.env.SOLEDESK_LICENSE_PUBLIC_KEY = join(root, 'issuer.pk8');
    assert.throws(buildIssuer, /public/);
    process.env.SOLEDESK_LICENSE_PUBLIC_KEY = join(root, 'public.pem');
    assert.equal(buildIssuer(), key);
  } finally {
    if (prev === undefined) delete process.env.SOLEDESK_LICENSE_PUBLIC_KEY;
    else process.env.SOLEDESK_LICENSE_PUBLIC_KEY = prev;
  }
});

test('replacement rotates the transfer file, retires the original device and preserves the subscription term', async t => {
  const {command, key, shop, path, read, request} = issuer(t);
  const old = await createDevice(false);
  const fresh = await createDevice(true);
  assert.equal(access(old, undefined, old.started + TRIAL - 1).allowShift, true);
  assert.equal(access(old, undefined, old.started + TRIAL).allowShift, false);
  assert.equal(access(old, undefined, old.started - DAY).label, 'Check clock');
  assert.equal(access(fresh).allowShift, false);
  const req = await request(old);
  command('activate', req, 'annual');
  const a = await reviewGrant(read(1), key, shop, old);
  const next = await request(fresh);
  await assert.rejects(reviewGrant(read(1), key, shop, fresh), /another device/);
  assert.throws(() => command('renew', next, 'annual'), /different counter/);
  const voucher = path(1, 'owner.soletransfer');
  assert.throws(() => command('replace', next, voucher), /Confirm/);
  assert.throws(() => command('replace', next, req, '--retired'), /transfer file/);
  command('replace', next, voucher, '--retired');
  const b = await reviewGrant(read(2), key, shop, fresh);
  assert.equal(b.until, a.until);
  assert.equal(b.subscription, a.subscription);
  assert.equal(access(old, await reviewGrant(read(2, 'retired.solelicense'), key, shop, old)).allowShift, false);
  assert.throws(() => command('renew', req, 'monthly'), /different counter/);
  assert.throws(() => command('replace', req, voucher, '--retired'), /transfer file/);
  assert.throws(() => command('cancel', req), /different counter/);
  assert.notEqual(read(1, 'owner.soletransfer'), read(2, 'owner.soletransfer'));
  const forged = JSON.parse(readFileSync(next, 'utf8'));
  forged.body = forged.body.replace(shop, crypto.randomUUID());
  writeFileSync(next, JSON.stringify(forged));
  assert.throws(() => command('activate', next, 'monthly'), /Cannot verify/);
});

test('atomic license application survives restart and older backup restores, with no portable counter credentials', async t => {
  const { command, key, shop, read, request } = issuer(t);
  const db = await createShop('Test shop', 'Owner', '892315');
  const protection = await enroll(issueCode(), db.settings.ownerOperatorId, shop);
  const first = await commitSnapshot(null, db);
  const store = await commitSnapshot(first, first.snapshot, { protection });
  const older = await seal(store);
  const device = await licenseDevice(true);
  command('activate', await request(device), 'monthly');
  const {change} = await inspectLicense(read(1), shop, key);
  const withLog = auditRecovery(store.snapshot, 'LICENSE_UPDATED', 'revision 1');
  const original = IDBObjectStore.prototype.put;
  const failure = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'auditLogs') throw new Error('storage full');
    return original.apply(this, args);
  });
  await assert.rejects(commitSnapshot(store, withLog, {license: change}), /storage full/);
  failure.mock.restore();
  assert.equal((await licenseDevice(true)).serial, 0);
  const installed = await commitSnapshot(store, withLog, {license: change});
  assert.equal((await checkLicense(shop, key)).label, 'Active');
  const saved = await inspect(await seal(installed), protection.key, shop);
  const json = JSON.stringify(saved);
  assert.ok(!json.includes(device.publicKey));
  assert.ok(!json.includes(JSON.parse(read(1)).signature));
  const {next, rollback} = await prepareRestore(installed, older);
  await commitSnapshot(installed, next, {rollback});
  assert.equal((await checkLicense(shop, key)).label, 'Active');
  await assert.rejects(inspectLicense(read(1), shop, key), /superseded/);
  assert.equal((await loadLocalSnapshot()).protection.shopId, shop);
  assert.equal((await verifyGrant(read(1), key, shop, device.publicKey)).serial, 1);
  await licenseDevice(true, Date.now() + DAY);
  assert.equal((await checkLicense(shop, key)).allowShift, false);
});
