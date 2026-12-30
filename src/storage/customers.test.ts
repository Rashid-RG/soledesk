import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeedDatabase } from '../data/seedData';
import { applyCustomer, canMarket, checkoutOffer, creditSchedule, dueDay, eligibleOffers, openClaims, tier, type CustomerAction } from '../domain/customers';
import type { POSDatabaseSnapshot as DB, CreditPayment, ExchangeRecord, Sale } from '../types/pos';
import { commitSnapshot, loadLocalSnapshot, normalizeSnapshot } from './idbStore';
import { enroll, inspect, issueCode, seal } from './backup';

const now = '2026-12-29T18:30:00Z'; // Colombo midnight
const day = '2026-12-30';
function shop() {
  const db = normalizeSnapshot(structuredClone(createSeedDatabase()));
  db.settings.ownerOperatorId = db.settings.activeOperatorId;
  db.heldSales = [];
  return db;
}
function save(db: DB, action: CustomerAction) {
  return applyCustomer(db, action, crypto.randomUUID(), now);
}
const offer = {title:'Holiday', bps:1250, from:day, through:day, audience:'Silver'} as const;
function publish(db: DB) { return save(db, {kind:'OFFER',offer}); }

test('tier boundaries follow spend, never the redeemable point balance', () => {
  const c = shop().customers[0];
  assert.deepEqual([2499999,2500000,7499999,7500000].map(n => tier({...c, lifetimeSpendCents:n, loyaltyPoints:0})),
    ['Member','Silver','Silver','Gold']);
});

test('checkout checks tier, dates in Colombo, exact rate, stopped offers and the saved payment time', () => {
  const db = publish(shop());
  const c = db.customers[0];
  const promotionId = db.auditLogs[0].id;
  const discount = {type:'PERCENT', value:1250, promotionId} as const;
  assert.equal(eligibleOffers(db,null,day).length,0);
  assert.equal(eligibleOffers(db,{...c,lifetimeSpendCents:1},day).length,0);
  assert.equal(eligibleOffers(db,{...c,lifetimeSpendCents:7500000},day).length,1);
  assert.equal(checkoutOffer(db,discount,c.id,now)?.title,offer.title);
  for (const at of ['2026-12-29T18:29:59Z','2026-12-30T18:30:00Z'])
    assert.throws(() => checkoutOffer(db,discount,c.id,at));
  assert.throws(() => checkoutOffer(db,{...discount,value:9999},c.id,now));
  assert.throws(() => checkoutOffer(db,{...discount,type:'FIXED'},c.id,now));
  const stopped = save(db,{kind:'STOP',id:promotionId});
  assert.throws(() => checkoutOffer(stopped,discount,c.id,now));
  assert.equal(stopped.sales, db.sales);
});

test('invalid campaigns, cashier changes to terms, and profile edits during payment are blocked', () => {
  const db = shop();
  for (const patch of [{bps:0},{bps:10000},{bps:0.5},{title:' '},{from:'2026-02-30'},{through:'2026-12-28'}])
    assert.throws(() => save(db,{kind:'OFFER',offer:{...offer,...patch}}));
  const original = db.customers[0];
  const customer = {...original,creditDays:0,creditLimitCents:1000,creditBalanceCents:0,loyaltyPoints:9999};
  const action = {kind:'PROFILE',original,customer,consent:false} as const;
  db.settings.activeOperatorId = db.settings.operators.find(o => o.role === 'cashier')!.id;
  assert.throws(() => publish(db),/manager/);
  const updated = save(db,action);
  assert.equal(updated.customers[0].creditLimitCents,original.creditLimitCents);
  assert.equal(updated.customers[0].creditDays,original.creditDays);
  assert.equal(updated.customers[0].loyaltyPoints,original.loyaltyPoints);
  assert.throws(() => save(updated,action),/reopen/);
  db.heldSales = [{checkout:{}}] as DB['heldSales'];
  assert.throws(() => save(db,action),/payment/);
});

test('marketing defaults off, is tied to one number and supports revocation', () => {
  const db = shop();
  const original = db.customers[0];
  assert.equal(canMarket(db,original),false);
  const action = {kind:'PROFILE',original,customer:original,consent:true} as const;
  const updated = save(db,action);
  const c = updated.customers[0];
  assert.ok(canMarket(updated,c));
  assert.equal(canMarket(updated,{...c,phone:'0770000001'}),false);
  for (const phone of ['hello','0123',db.customers[1].phone])
    assert.throws(() => save(db,{...action,customer:{...original,phone}}),/WhatsApp/);
  const off = save(updated,{...action,original:c,customer:c,consent:false});
  assert.equal(canMarket(off,off.customers[0]),false);
  assert.equal(off.auditLogs[0].operatorId,db.settings.activeOperatorId);
});

test('credit terms apply prospectively across year end and never invent historical dates', () => {
  const db = shop();
  const c = db.customers[0];
  assert.equal(dueDay(db,c,now),undefined);
  assert.equal(dueDay(db,{...c,creditDays:0},now),day);
  assert.equal(dueDay(db,{...c,creditDays:2},now),'2027-01-01');
  assert.throws(() => dueDay(db,{...c,creditDays:366},now));
});

test('overdue reminders reconcile partial repayments, offsets, voids and undated debt without changing balances', () => {
  const db = shop();
  const c = db.customers[0];
  const sale = (id:string,date:string,creditDueDay?:string) => ({id,createdAt:date,creditDueDay,
    customerId:c.id,tenders:[{method:'CREDIT',amountCents:1000}],status:'COMPLETED'} as Sale);
  db.sales = [sale('b','2026-12-02',day),sale('a','2026-12-01','2026-12-29'),
    sale('c','2026-12-03'),{...sale('d','2026-12-01',day),status:'VOIDED'}];
  db.creditPayments = [{customerId:c.id,amountCents:400} as CreditPayment];
  db.exchanges = [{originalSaleId:'a',creditOffsetCents:100} as ExchangeRecord];
  c.creditBalanceCents = 2500;
  const before = structuredClone(db);
  assert.deepEqual(creditSchedule(db,day).get(c.id),{overdue:500,undated:1000,next:'2026-12-29',review:false});
  assert.equal(creditSchedule(db,'2026-12-31').get(c.id)?.overdue,1500);
  assert.deepEqual(db,before);
  c.creditBalanceCents = 2300;
  assert.equal(creditSchedule(db,day).get(c.id)?.review,true);
  assert.equal(creditSchedule(db,day).get(c.id)?.overdue,0);
});

test('warranty cases reject duplicate, voided and returned pairs and cannot post a refund', () => {
  const db = shop();
  const sale = db.sales[0], item = sale.items[0];
  const request = {kind:'CLAIM',saleId:sale.id,variantId:item.variantId,note:'Stitching'} as const;
  const opened = save(db,request);
  const claimId = openClaims(opened)[0].claimId;
  assert.throws(() => save(opened,request));
  const resolve = {kind:'RESOLVE',claimId,status:'Repaired',note:'Done'} as const;
  const closed = save(opened,resolve);
  assert.equal(openClaims(closed).length,0);
  assert.throws(() => save(closed,resolve));
  for (const key of ['customers','sales','exchanges','movements','variants'] as const) assert.equal(closed[key],db[key]);
  item.returnedQty = item.qty;
  assert.throws(() => save(db,request));
  item.returnedQty = 0;
  sale.status = 'VOIDED';
  assert.throws(() => save(db,request));
  db.settings.activeOperatorId = db.settings.operators.find(o => o.role === 'cashier')!.id;
  assert.throws(() => save(opened,resolve),/manager/);
});

test('profile and audit write together, survive protected backup and reject missing history',async t => {
  const db = publish(shop());
  const protection = await enroll(issueCode(),db.settings.activeOperatorId);
  const initial = await commitSnapshot(null,db,{protection});
  const original = db.customers[0];
  const next = save(db,{kind:'PROFILE',original,customer:{...original,boxSize:'UK 6½',creditDays:15},consent:true});
  const put = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore) {
    if(this.name === 'auditLogs') throw Error('failed audit');
    return put.apply(this,Array.from(arguments) as [unknown,IDBValidKey?]);
  });
  await assert.rejects(commitSnapshot(initial,next),/failed audit/);
  fault.mock.restore();
  const loaded = (await loadLocalSnapshot())!;
  assert.equal(loaded.revision,initial.revision);
  assert.equal(loaded.snapshot.customers.find(c=>c.id===original.id)?.marketing,undefined);
  const saved = await commitSnapshot(initial,next);
  await assert.rejects(commitSnapshot(saved,{...next,auditLogs:[]}),/missing/);
  const copy = await inspect(await seal(saved),protection.key);
  assert.equal(copy.data.customers[0].boxSize,'UK 6½');
  assert.equal(copy.data.customers[0].marketing?.allowed,true);
  assert.deepEqual(copy.data.auditLogs[1].promotion,db.auditLogs[0].promotion);
});
