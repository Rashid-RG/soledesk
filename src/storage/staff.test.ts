import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShop } from '../data/shop';
import { createSeedDatabase } from '../data/seedData';
import { hasMerchant } from '../domain/lankaQr';
import { matchesPin, newPinError, protectPin } from '../domain/pinCrypto';
import { canSignIn, prepareOperator, resolveOwner } from '../domain/staff';
import { extractSyncEntities, mergeCloudEntitiesIntoSnapshot } from '../domain/syncMerge';
import { checkStaffPin, commitSnapshot, exportSnapshotJson, loadLocalSnapshot, parseImportedSnapshot } from './idbStore';

test('new credentials reject short, repeated and sequential digits and use independent salts', async () => {
  for (const weak of ['1234', '123456', '888888', '98765432', '1234ab', '715319002']) {
    assert.ok(newPinError(weak));
  }
  const pin = '30968155';
  const a = await protectPin(pin);
  const b = await protectPin(pin);
  assert.notEqual(a, b);
  assert.equal(await matchesPin(a, pin), true);
  assert.equal(await matchesPin(b, '30968154'), false);
});

test('starter accounts never sign in or inherit ownership and ambiguous managers do not become owners', () => {
  const { settings } = createSeedDatabase();
  assert.equal(resolveOwner(settings), undefined);
  assert.ok(settings.operators.every(op => !canSignIn(op, settings)));
  const staff = settings.operators.filter(op => op.role === 'manager')
    .map((op, i) => ({ ...op, id: 'legacy-' + i, pin: '85927' + i }));
  assert.equal(resolveOwner({ ...settings, operators: staff }), undefined);
});

test('staff edits preserve the owner, enforce unique PINs and limit cashiers to their branch', async () => {
  const { settings } = await createShop('Shop', 'Owner', '729381');
  const [owner] = settings.operators;
  const cashier = { ...owner, name: 'Second', id: 'op-new', role: 'cashier' as const };
  await assert.rejects(prepareOperator(settings, { ...owner, role: 'cashier' }, ''), /owner must remain/);
  await assert.rejects(prepareOperator(settings, cashier, '729381'), /another staff PIN/);
  await assert.rejects(prepareOperator(settings, { ...cashier, assignedStoreId: 'missing' }, '628491'), /active branch/);
  const saved = await prepareOperator(settings, cashier, '628491');
  assert.notEqual(saved.pin, owner.pin);
  assert.equal(canSignIn(saved, settings), true);
  assert.equal(canSignIn(saved, { ...settings, activeStoreId: 'other' }), false);
  assert.equal(canSignIn(owner, { ...settings, activeStoreId: 'other' }), true);
});

test('JSON and sync omit credentials, accept business changes and preserve the local owner on import', async () => {
  const local = await createShop('Local', 'Owner', '725390');
  const backup = exportSnapshotJson(local);
  const cloud = extractSyncEntities(local);
  const envelope = cloud.find(env => env.collectionName === 'settings');
  assert.ok(envelope);
  for (const data of [backup, JSON.stringify(cloud)]) {
    assert.doesNotMatch(data, /operators|activeOperatorId|ownerOperatorId|pbkdf2-sha256/);
  }
  assert.deepEqual(parseImportedSnapshot(backup, local.settings).settings.operators, local.settings.operators);
  const incoming = { ...local.settings, shopName: 'Restored', requirePinLogin: false,
    activeOperatorId: 'other', ownerOperatorId: 'other', operators: [{ id: 'other', role: 'manager', pin: '3842' }] };
  const restored = parseImportedSnapshot(JSON.stringify({ ...local, settings: incoming }), local.settings);
  const { merged } = mergeCloudEntitiesIntoSnapshot(local, [
    { ...envelope, payloadJson: JSON.stringify(incoming), clientUpdatedAt: '2099-01-01T00:00:00Z' },
  ]);
  for (const { settings } of [restored, merged]) {
    assert.equal(settings.shopName, 'Restored');
    assert.equal(settings.ownerOperatorId, local.settings.ownerOperatorId);
    assert.equal(settings.activeOperatorId, local.settings.activeOperatorId);
    assert.equal(settings.requirePinLogin, true);
    assert.deepEqual(settings.operators, local.settings.operators);
  }
});

test('five failed approvals survive reopening, expire after 30 seconds and reset after success', async t => {
  const store = await createShop('Shop', 'Owner', '828462');
  await commitSnapshot(null, store);
  const candidates = [store.settings.operators[0].pin];
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  for (let n = 1; n <= 5; n++) {
    await assert.rejects(checkStaffPin('approval', candidates, '498312'), n === 5 ? /30 seconds/ : /Incorrect/);
  }
  assert.ok(await loadLocalSnapshot());
  await assert.rejects(checkStaffPin('approval', candidates, '828462'), /Too many attempts/);
  await checkStaffPin('login-' + store.settings.ownerOperatorId, candidates, '828462');
  clock.mock.mockImplementation(() => now + 30_001);
  await checkStaffPin('approval', candidates, '828462');
  await assert.rejects(checkStaffPin('approval', candidates, '275193'), /4 attempts left/);
});

test('QR needs a configured merchant and bank and rejects the former sample merchant', () => {
  assert.equal(hasMerchant('', ''), false);
  assert.equal(hasMerchant('38912346', ''), false);
  assert.equal(hasMerchant('10498271001', '7145'), false);
  assert.equal(hasMerchant('38912346', '7145'), true);
});
