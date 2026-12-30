import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSeedDatabase } from '../data/seedData';
import { enroll, issueCode } from '../storage/backup';
import { cacheName, cleanExcept, compareRelease, promote, select, selection, stage, validateRelease,
  verifyCache, type Release, type Selection } from '../updates/releases';
import { checkUpdateBackup, updateBlock } from '../updates/safety';

const contents: Record<string, string> = {
  '/index.html': '<script>window.soleFallback=1</script>',
  '/assets/index-abc.js': 'test', '/assets/index-style.css': 'body{}', '/manifest.webmanifest': '{}',
};
const files = Object.fromEntries(Object.entries(contents).map(([path, data]) =>
  [path, createHash('sha256').update(data).digest('hex')]));
const active: Release = { version: '0.5.0-test.9', protocol: 1, database: 3, schema: 2, files };
const target = { ...active, version: '0.5.0-test.10' };

test('TEST versions compare numerically and immutable version numbers cannot be reused', () => {
  assert.equal(compareRelease(target, active), 1);
  assert.equal(compareRelease(active, target), -1);
  assert.equal(compareRelease(active, { ...active, files: { ...files } }), 0);
  assert.throws(() => compareRelease(active, { ...active, files: { ...files, '/index.html': 'f'.repeat(64) } }), /same version/);
  assert.throws(() => validateRelease({ ...active, version: '0.5.1' }), /TEST/);
});

test('managed updates retain issuer trust and cannot roll back to evaluation', () => {
  const licensed = { ...target, issuer: 'keyA' };
  const newer = { ...licensed, version: '0.5.0-test.11' };
  assert.throws(() => compareRelease(active, licensed), /publisher/);
  assert.throws(() => compareRelease({ ...newer, issuer: 'keyB' }, licensed), /publisher/);
  assert.equal(compareRelease(newer, licensed), 1);
  const trial = { token: 'ok', target: licensed, rollback: false, revision: 1, shopId: 'test', client: 'window' };
  const next = promote({ active, trial }, licensed.version, 'ok');
  assert.equal(next.previous, undefined);
  assert.deepEqual(promote({ active: licensed, trial: { ...trial, target: newer } }, newer.version, 'ok').previous, licensed);
});

test('incompatible data formats, incomplete manifests and foreign files cannot be staged', () => {
  for (const change of [{ database: 4 }, { schema: 3 }, { protocol: 2 }]) {
    assert.throws(() => validateRelease({ ...target, ...change }), /migration/);
  }
  for (const path of ['//another.example/app.js','/assets/../sw.js','/sw.js','/assets/app.js?v=1']) {
    assert.throws(() => validateRelease({ ...target, files: { ...files, [path]: 'a'.repeat(64) } }), /file list/);
  }
  assert.throws(() => validateRelease({ ...target, files: {} }), /file list/);
  assert.throws(() => validateRelease({ ...target, files: { ...files, '/index.html': 'short' } }), /file list/);
});

test('promotion requires the launched candidate and matching ticket, rollback requires the retained version', () => {
  const trial = { token: 'ticket', client: 'window', shopId: 'shop', revision: 3, rollback: false, target };
  const state: Selection = { active, trial };
  assert.throws(() => promote({ active }, target.version, trial.token));
  assert.throws(() => promote(state, active.version, trial.token));
  assert.throws(() => promote(state, target.version, 'wrong'));
  assert.throws(() => promote({ active, trial: { ...trial, client: undefined } }, target.version, trial.token));
  const next = promote(state, target.version, trial.token);
  assert.deepEqual(next, { active: target, previous: active });
  const rollback = { ...trial, target: active, rollback: true };
  assert.throws(() => promote({ active: target, trial: rollback }, active.version, trial.token));
  assert.throws(() => promote({ ...next, trial: { ...rollback, rollback: false } }, active.version, trial.token));
  const restored = promote({ ...next, trial: rollback }, active.version, trial.token);
  assert.equal(restored.active, active);
  assert.equal(restored.previous, undefined);
});

test('partial downloads and damaged cached bytes cannot replace the current app or unrelated caches', async t => {
  const storage = new Map<string, Map<string, Response>>();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: {
    keys: async () => [...storage.keys()],
    delete: async (key: string) => storage.delete(key),
    open: async (key: string) => {
      const data = storage.get(key) ?? new Map<string, Response>();
      storage.set(key, data);
      return {
        match: async (path: string) => data.get(path)?.clone(),
        put: async (path: string, response: Response) => data.set(path, response),
      };
    },
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'caches', prior);
    else Reflect.deleteProperty(globalThis, 'caches');
  });
  let interrupted = false;
  t.mock.method(globalThis, 'fetch', async (path: string) =>
    new Response(interrupted && path.endsWith('.css') ? 'truncated' : contents[path]));
  await caches.open('unrelated');
  await stage(active);
  await select({ active });
  interrupted = true;
  await assert.rejects(stage(target), /verification failed/);
  await verifyCache(active);
  assert.deepEqual(await selection(), { active });
  interrupted = false;
  await stage(target);
  storage.get(cacheName(target))!.set('/index.html', new Response('broken'));
  await assert.rejects(verifyCache(target), /verification failed/);
  await cleanExcept(active);
  assert.ok(storage.has('unrelated'));
  assert.ok(!storage.has(cacheName(target)));
  await verifyCache(active);
  assert.deepEqual(await selection(), { active });
});

test('switching requires an idle, closed shop and readback for this revision and key generation', async () => {
  const snapshot = createSeedDatabase();
  const protection = await enroll(issueCode(), snapshot.settings.activeOperatorId);
  const store = { snapshot, protection, revision: 9 };
  assert.match(updateBlock(store, false, false), /shift/);
  snapshot.shifts = [];
  assert.match(updateBlock(store, true, false), /basket/);
  assert.match(updateBlock(store, false, true), /saving/);
  assert.match(updateBlock({ ...store, protection: undefined }, false, false), /recovery/);
  assert.equal(updateBlock(store, false, false), '');
  snapshot.heldSales.push({ id: 'pending', label: '', items: [], customerId: null, cartDiscount: null,
    createdAt: '', note: '', loyaltyPointsToRedeem: 0, checkout: { shiftId: 's', storeId: 'a', totalCents: 100 } });
  assert.match(updateBlock(store, false, false), /payment/);
  const last = { generation: protection.generation, revision: 9, filename: 'x', verifiedAt: '', slot: 2 };
  for (const stale of [undefined, { ...last, revision: 8 }, { ...last, generation: 'old' }]) {
    assert.throws(() => checkUpdateBackup(store, stale), /fresh backup/);
  }
  checkUpdateBackup(store, last);
});
