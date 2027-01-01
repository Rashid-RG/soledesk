import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { normalizeSnapshot } from '../storage/idbStore';
import { businessReport, range } from './business';
import { accountantCsv } from './businessCsv';
import { calendar, entries, payables, postBusiness, verifyJournal, type PostRequest } from './journal';
import { expectedDrawer } from './posMath';
import type { POSDatabaseSnapshot } from '../types/pos';

const now = '2026-12-31T18:30:00Z';
const day = '2027-01-01';
const expense:PostRequest = {kind:'EXPENSE',category:'Rent',day,amountCents:12345,method:'DRAWER',note:'Shop rent',reference:'R1'};
const payment:PostRequest = {kind:'SUPPLIER_PAYMENT',amountCents:25000,poId:'po-seed-1',method:'BANK_TRANSFER',reference:'S1',note:''};
function shop() {
  const db = normalizeSnapshot(createSeedDatabase());
  db.settings = {...db.settings,ownerOperatorId:db.settings.activeOperatorId,timezone:'Asia/Colombo'};
  db.creditPayments = [];
  db.sales = [];
  db.exchanges = [];
  db.customers = [{...db.customers[0],creditBalanceCents:50000}];
  const order = db.purchaseOrders[0];
  order.tracksPayments = true;
  order.status = 'PARTIAL';
  order.lines[0].receivedQty = 2;
  order.lines[0].unitCostCents = 30000;
  return db;
}
function post(db:POSDatabaseSnapshot,input:PostRequest,id='book-1',time=now) {
  return postBusiness(db,input,db.settings.activeOperatorId,db.settings.activeStoreId,id,time,db.shifts[0].id);
}
const reverse = (target:string):PostRequest=>({kind:'REVERSE',target,note:'Input error'});

test('daily, monthly, yearly and custom ranges follow shop time, including leap days',()=>{
  assert.equal(calendar('Asia/Colombo')(now),day);
  assert.equal(calendar('Asia/Colombo')('2026-12-31T18:29:59.999Z'),'2026-12-31');
  assert.deepEqual(range('Day',day,''),{from:day,to:day});
  assert.deepEqual(range('Month','2024-02-12',''),{from:'2024-02-01',to:'2024-02-29'});
  assert.deepEqual(range('Month','2026-12-12',''),{from:'2026-12-01',to:'2026-12-31'});
  assert.deepEqual(range('Year',day,''),{from:day,to:'2027-12-31'});
  assert.equal(range('Custom',day,'2026-12-31'),undefined);
  assert.equal(range('Day','2026-02-29',''),undefined);
});

test('drawer expense posts once, rejects overdraw, reverse compensates in a later shift only',()=>{
  const db = shop();
  const before = JSON.stringify(db);
  const saved = post(db,expense);
  assert.equal(JSON.stringify(db),before);
  assert.equal(expectedDrawer(saved.shifts[0],saved),expectedDrawer(db.shifts[0],db)-12345);
  assert.throws(()=>post(saved,expense));
  assert.throws(()=>post(db,{...expense,amountCents:99999999}));
  assert.throws(()=>post(db,{...expense,day:'2026-12-31'}));
  assert.throws(()=>post(db,{...expense,amountCents:1.01}));
  saved.shifts[0].status = 'CLOSED';
  assert.throws(()=>post(saved,reverse('book-1'),'book-2'));
  const closed = JSON.stringify(saved.shifts[0]);
  saved.shifts.unshift({...saved.shifts[0],id:'new',status:'OPEN',adjustments:[]});
  const corrected = post(saved,reverse('book-1'),'book-2','2027-01-02T10:00:00Z');
  assert.equal(JSON.stringify(corrected.shifts[1]),closed);
  assert.equal(corrected.shifts[0].adjustments[0].type,'CASH_IN');
  assert.equal(businessReport(corrected,day,day).expenses,12345);
  assert.equal(businessReport(corrected,day,'2027-01-02').expenses,0);
  assert.throws(()=>post(corrected,reverse('book-1'),'book-3'));
  assert.throws(()=>post(corrected,reverse('book-2'),'book-4'));
});

test('supplier liability uses received cost, rejects overpayment and preserves original order',()=>{
  const db = shop();
  const original = JSON.stringify(db.purchaseOrders);
  assert.equal(payables(db)[0].due,60000);
  assert.equal(payables(db)[1].due,0);
  const saved = post(db,payment);
  const r = businessReport(saved,day,day);
  assert.deepEqual([r.supplierPayments,r.payable,r.net,r.expenses],[25000,35000,0,0]);
  assert.equal(JSON.stringify(saved.purchaseOrders),original);
  assert.throws(()=>post(saved,{...payment,amountCents:35001},'book-2'));
  assert.throws(()=>post(db,{...payment,poId:'po-seed-2'}));
  const paid = post(saved,{...payment,method:'DRAWER',amountCents:35000},'book-2');
  assert.equal(payables(paid)[0].due,0);
  assert.equal(payables(post(paid,reverse('book-1'),'book-3'))[0].due,25000);
  paid.purchaseOrders[0].lines[0].receivedQty++;
  assert.equal(payables(paid)[0].due,30000);
});

test('earlier receipts require a verified opening payment amount and never create a fictitious expense',()=>{
  const db = shop();
  delete db.purchaseOrders[0].tracksPayments;
  const prior = JSON.stringify(db);
  const r = businessReport(db,day,day);
  assert.equal(r.orders[0].due,null);
  assert.equal(r.review,1);
  assert.equal(JSON.stringify(db),prior);
  assert.throws(()=>post(db,payment));
  const opening:PostRequest = {...payment,kind:'OPENING_PAID',method:'OPENING',amountCents:35000};
  assert.throws(()=>post(db,{...opening,amountCents:60001}));
  const confirmed = post(db,opening);
  assert.equal(businessReport(confirmed,day,day).supplierPayments,0);
  assert.throws(()=>post(confirmed,opening,'book-2'));
  const paid = post(confirmed,payment,'book-2');
  assert.equal(payables(paid)[0].due,0);
  assert.throws(()=>post(paid,reverse('book-1'),'book-3'));
  assert.equal(payables(post(db,{...opening,amountCents:0}))[0].due,60000);
});

test('owner and branch checks also apply to journal commands outside the UI',()=>{
  const db = shop();
  const args = [db.settings.activeStoreId,'book-x',now,db.shifts[0].id] as const;
  for (const op of db.settings.operators.slice(1)) {
    assert.throws(()=>postBusiness(db,expense,op.id,...args));
  }
  db.purchaseOrders[0].storeId = 'other';
  assert.throws(()=>post(db,payment));
  assert.throws(()=>post(db,{...expense,method:'OPENING'}));
  assert.throws(()=>post(db,{...expense,day:'2099-01-01',method:'CARD'}));
  const saved = post(db,expense);
  assert.equal(businessReport(saved,day,day,'other').expenses,0);
  assert.equal(businessReport(saved,day,day,'other').payable,60000);
});

test('credit activity is period scoped, current customer balances span branches, repayments never add to profit',()=>{
  const db = shop();
  const c = db.customers[0];
  db.creditPayments = [{id:'repay',customerId:c.id,customerName:c.name,operatorName:'Owner',createdAt:now,
    amountCents:12000,storeId:db.settings.activeStoreId,method:'CASH',note:''}];
  const r = businessReport(db,day,day);
  assert.equal(r.movements[0].change,-12000);
  assert.deepEqual([r.net,r.payments,r.outstanding],[0,12000,50000]);
  const other = businessReport(db,day,day,'other');
  assert.deepEqual([other.net,other.payments,other.outstanding],[0,0,50000]);
  assert.equal(businessReport(db,'2026-12-31','2026-12-31').movements.length,0);
});

test('journal export preserves signed cents and neutralizes formula-like descriptions',()=>{
  const saved = post(shop(),{...expense,method:'BANK_TRANSFER',note:'=1+1',reference:' +SUM(1,2)'});
  const db = post(saved,reverse('book-1'),'book-2');
  const csv = accountantCsv('Business journal',businessReport(db,day,day),db,now);
  assert.ok(csv.includes("'=1+1") && csv.includes("'+SUM(1,2)"));
  assert.ok(csv.includes(',-123.45,') && csv.includes(',123.45,'));
  const altered = structuredClone(db);
  entries(altered)[0].business.amountCents++;
  assert.throws(()=>verifyJournal(altered));
  assert.equal(businessReport(altered,day,day).net,null);
});

test('daily expense export reconciles later reversals and excludes supplier settlements',()=>{
  const d=post(post(shop(),{...expense,method:'CARD'}),payment,'book-2');
  const corrected=post(d,reverse('book-1'),'book-3','2027-01-02T01:30:00Z');
  const r=businessReport(corrected,day,'2027-01-02');
  assert.deepEqual(r.daily.map(d=>d.profit),[-12345,12345]);
  assert.equal(r.daily.reduce((n,d)=>n+d.profit!,0),r.net);
  const csv=accountantCsv('Daily performance',r,corrected,now);
  assert.equal(csv.split('\r\n').length,3);
  assert.ok(csv.includes('123.45,-123.45') && csv.includes('-123.45,123.45') && !csv.includes('250.00'));
});
