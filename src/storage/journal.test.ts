import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedDatabase } from '../data/seedData';
import { postBusiness, entries, payables } from '../domain/journal';
import { commitSnapshot, loadLocalSnapshot, normalizeSnapshot } from './idbStore';
import { issueCode, enroll, seal, prepareRestore, inspect } from './backup';

test('a late failure rolls back the drawer, business entry and revision, and protected recovery preserves both ledgers',async t=>{
  const db = normalizeSnapshot(createSeedDatabase());
  const {activeOperatorId:owner,activeStoreId:store} = db.settings;
  db.settings = {...db.settings,ownerOperatorId:owner};
  db.purchaseOrders[0].tracksPayments = true;
  db.purchaseOrders[0].lines[0].receivedQty = 1;
  const protection = await enroll(issueCode(),owner);
  const initial = await commitSnapshot(null,db,{protection});
  const old = await seal(initial);
  const now = '2026-12-29T02:00:00Z';
  const next = postBusiness(db,{kind:'EXPENSE',method:'DRAWER',category:'Rent',note:'Test',
    reference:'test',day:'2026-12-29',amountCents:1200},owner,store,'book-e',now,db.shifts[0].id);
  const put = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore,row:unknown) {
    if (this.name === 'auditLogs') throw Error('late write failure');
    return put.apply(this,Array.from(arguments) as [unknown,IDBValidKey?]);
  });
  await assert.rejects(commitSnapshot(initial,next),/late write failure/);
  fault.mock.restore();
  const unchanged = await loadLocalSnapshot();
  assert.equal(unchanged?.revision,initial.revision);
  assert.deepEqual(unchanged?.snapshot.shifts[0].adjustments,db.shifts[0].adjustments);
  assert.deepEqual(entries(unchanged!.snapshot),[]);
  const saved = await commitSnapshot(initial,next);
  const supplier = postBusiness(saved.snapshot,{kind:'SUPPLIER_PAYMENT',method:'BANK_TRANSFER',
    poId:db.purchaseOrders[0].id,amountCents:1234,reference:'paid',note:''},owner,store,'book-p',now);
  const current = await commitSnapshot(saved,supplier);
  const loaded = (await loadLocalSnapshot())!;
  assert.equal(entries(loaded.snapshot).length,2);
  await assert.rejects(commitSnapshot(current,{...supplier,auditLogs:db.auditLogs}),/entry missing/);
  const altered = structuredClone(supplier);
  entries(altered)[0].business.amountCents = 1;
  await assert.rejects(commitSnapshot(current,altered),/entry changed/);
  const bytes = await seal(current);
  const copy = await inspect(bytes,protection.key);
  assert.equal(entries(copy.data).length,2);
  const restored = await prepareRestore(loaded,old);
  assert.equal(entries(restored.next).length,0);
  const rollback = await inspect(restored.rollback.bytes,protection.key);
  assert.deepEqual(entries(rollback.data).map(r=>r.id).sort(),['book-e','book-p']);
  assert.equal(payables(rollback.data)[0].paid,1234);
  assert.deepEqual(rollback.data.shifts[0].adjustments,next.shifts[0].adjustments);
  await commitSnapshot(loaded,restored.next,{rollback:restored.rollback});
  assert.equal(entries((await loadLocalSnapshot())!.snapshot).length,0);
  const damaged = structuredClone(supplier);
  damaged.shifts[0].adjustments = [];
  await assert.rejects(seal({...current,snapshot:damaged}),/journal/);
  const orphan = structuredClone(next);
  orphan.auditLogs = db.auditLogs;
  await assert.rejects(seal({...current,snapshot:orphan}),/journal/);
});
