import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDB } from 'idb';
import { createSeedDatabase } from '../data/seedData';
import { validateCheckout } from '../domain/checkout';
import { commitSnapshot, loadLocalSnapshot, parseImportedSnapshot, RegisterChangedError } from './idbStore';
import { RegisterWriter, type WriteState } from './registerWriter';
import type { CartItem, POSDatabaseSnapshot, TenderEntry } from '../types/pos';

async function existingRegister() {
  const store = await loadLocalSnapshot();
  assert.ok(store);
  return store;
}

test('initialization must finish before opening, even on the first launch', async t => {
  const original = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, row: unknown, key?: IDBValidKey) {
    if (this.name === 'sales') throw new DOMException('Quota reached', 'QuotaExceededError');
    return original.call(this, row, key);
  });
  assert.equal(await loadLocalSnapshot(), null);
  await assert.rejects(commitSnapshot(null, createSeedDatabase()), /Quota reached/);
  mock.mock.restore();
  const db = await openDB('soledesk-pos-db');
  assert.equal(await db.count('meta'), 0);
  assert.equal(await db.count('variants'), 0);
  db.close();
});

test('legacy data survives migration and restart without inventing branch stock', async () => {
  const legacy = structuredClone(createSeedDatabase());
  legacy.schemaVersion = 1;
  legacy.settings.currencyCode = 'USD';
  legacy.settings.currencySymbol = '$';
  legacy.sales[0].receiptNo = 'SD-261229-0900';
  legacy.variants[0].branchStock = undefined;
  const db = await openDB('soledesk-pos-db');
  await db.put('snapshots', legacy, 'active-snapshot');
  db.close();
  await existingRegister();
  const { snapshot } = await existingRegister();
  assert.ok(snapshot.sales.some(s => s.receiptNo === 'SD-261229-0900'));
  assert.equal(snapshot.counters?.receiptSeqByStore['store-cmb'], 900);
  const variant = snapshot.variants.find(v => v.id === legacy.variants[0].id)!;
  assert.equal(variant.branchStock?.['store-kdy'], 0);
  assert.equal(variant.stockQty, legacy.variants[0].stockQty);
});

test('a competing writer cannot erase a newer transaction, including after a restart', async () => {
  const [a, b] = await Promise.all([existingRegister(), existingRegister()]);
  const update = (name: string) => ({ ...a.snapshot, settings: { ...a.snapshot.settings, shopName: name } });
  const results = await Promise.allSettled([commitSnapshot(a, update('A')), commitSnapshot(b, update('B'))]);
  const winner = results.findIndex(r => r.status === 'fulfilled');
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const loser = results[1 - winner];
  assert.ok(loser.status === 'rejected' && loser.reason instanceof RegisterChangedError);
  const current = await existingRegister();
  assert.equal(current.snapshot.settings.shopName, winner === 0 ? 'A' : 'B');
  assert.equal(current.revision, a.revision + 1);
});

test('late duplicate ID aborts every store and the revision together', async () => {
  const initial = await existingRegister();
  const s = initial.snapshot;
  await assert.rejects(commitSnapshot(initial, {
    ...s, variants: [], sales: [], customers: [], auditLogs: [...s.auditLogs, s.auditLogs[0]],
  }), /duplicate/);
  assert.deepEqual(await existingRegister(), initial);
});

test('async transaction abort rolls back and leaves no false success or later autosave', async t => {
  const initial = await existingRegister();
  const published: POSDatabaseSnapshot[] = [];
  const writer = new RegisterWriter(initial, s => published.push(s), () => {});
  const original = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, row: unknown, key?: IDBValidKey) {
    const request = original.call(this, row, key);
    if (this.name === 'sales') {
      const tx = this.transaction;
      request.addEventListener('success', () => tx.abort());
    }
    return request;
  });
  await assert.rejects(writer.transact(s => ({ ...s, sales: [{ ...s.sales[0], id: 'attempt' }, ...s.sales] })));
  mock.mock.restore();
  assert.equal(published.length, 0);
  assert.equal(writer.unsaved, false);
  await writer.transact(s => ({ ...s, settings: { ...s.settings, shopName: 'Retry' } }));
  const reopened = await existingRegister();
  assert.deepEqual(reopened.snapshot.sales, initial.snapshot.sales);
  assert.equal(reopened.revision, initial.revision + 1);
});

test('pending edits save before a transaction, sync acknowledgements follow it, extra submits fail', async () => {
  const start = await existingRegister();
  const states: WriteState[] = [];
  const writer = new RegisterWriter(start, () => {}, state => states.push(state));
  writer.update(s => ({ ...s, settings: { ...s.settings, shopName: 'Before' } }));
  const transaction = writer.transact(s => {
    assert.equal(s.settings.shopName, 'Before');
    return { ...s, sales: [{ ...s.sales[0], id: 'once', receiptNo: 'SD-261229-0901' }, ...s.sales] };
  });
  await assert.rejects(writer.transact(s => s), /already/);
  writer.update(s => ({ ...s, settings: { ...s.settings, shopName: 'After' } }));
  await transaction;
  await writer.transact(s => ({ ...s, heldSales: [] }));
  const { snapshot } = await existingRegister();
  assert.equal(snapshot.settings.shopName, 'After');
  assert.equal(snapshot.sales.filter(s => s.id === 'once').length, 1);
  assert.equal(states.at(-1), 'ready');
});

test('wake pauses writes while storage is unavailable, retries and rejects a changed register', async t => {
  const start = await existingRegister();
  const states: WriteState[] = [];
  const writer = new RegisterWriter(start, () => {}, state => states.push(state));
  await writer.probeAfterGap();
  assert.deepEqual(states, []);
  const fault = t.mock.method(IDBDatabase.prototype, 'transaction', () => { throw new Error('sleep'); });
  await writer.resume();
  assert.deepEqual(states, ['checking', 'unavailable']);
  await assert.rejects(writer.transact(db => db), /reconnect/);
  fault.mock.restore();
  await writer.resume();
  assert.equal(states.at(-1), 'ready');
  const next = await commitSnapshot(start, { ...start.snapshot });
  await writer.probeAfterGap();
  assert.equal(states.at(-1), 'stale');
  await assert.rejects(writer.transact(db => db), RegisterChangedError);
  assert.equal((await existingRegister()).revision, next.revision);
});

test('missing metadata cannot silently reseed a populated database or reopen the old blob', async () => {
  const db = await openDB('soledesk-pos-db');
  const rows = await db.getAll('sales');
  await db.delete('meta', 'settings');
  await assert.rejects(existingRegister(), /metadata missing/);
  assert.deepEqual(await db.getAll('sales'), rows);
  db.close();
});

test('checkout rejects overselling, duplicate lines, invalid payments and excess redemptions', () => {
  const db = createSeedDatabase();
  const item = db.variants.find(v => v.stockQty > 0)!;
  const line: CartItem = { ...item, variantId: item.id, qty: 1, unitPriceCents: 100,
    productType: 'FOOTWEAR', brand: 'Test', styleName: 'Test', taxRateBps: 0, discount: null };
  const cash: TenderEntry = { id: 't', method: 'CASH', amountCents: 100 };
  const check = (payments: TenderEntry[], cart = [line]) => validateCheckout(db, cart, payments, 100, db.storeCredits[0].customerId, 0, 0);
  check([cash]);
  assert.throws(() => check([cash], [line, line]), /stock/);
  assert.throws(() => check([cash], [{ ...line, qty: item.stockQty + 1 }]), /stock/);
  assert.throws(() => check([{ ...cash, amountCents: 99 }]), /exactly/);
  assert.throws(() => check([{ ...cash, amountCents: 101 }]), /exactly/);
  assert.throws(() => check([{ ...cash, receivedCents: 150, changeCents: 10 }]), /change/);
  assert.throws(() => validateCheckout(db, [line], [{ ...cash, method: 'CREDIT' }], 100, null, 0, 0), /credit limit/);
  assert.throws(() => check([{ ...cash, method: 'UNKNOWN' } as unknown as TenderEntry]), /payment method/);
  const credit: TenderEntry = { ...cash, method: 'STORE_CREDIT', creditNoteId: db.storeCredits[0].id, amountCents: 50 };
  assert.throws(() => validateCheckout(db, [line], [credit], 50, null, 0, 0), /named on this credit/);
  db.storeCredits[0].remainingCents = 75;
  assert.throws(() => check([credit, { ...credit, id: 't2' }]), /Insufficient/);
});

test('reject partial backups that could erase the ledger', () => {
  const db = createSeedDatabase();
  assert.throws(() => parseImportedSnapshot(JSON.stringify({ ...db, sales: undefined })));
  assert.throws(() => parseImportedSnapshot(JSON.stringify({ ...db, customers: null })));
});
