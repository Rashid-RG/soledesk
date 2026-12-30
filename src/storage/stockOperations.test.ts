import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { normalizeSnapshot, loadLocalSnapshot, commitSnapshot } from './idbStore';
import { enroll, inspect, issueCode, seal } from './backup';
import { applyStock, type StockAction } from '../domain/stockOperations';
import { demand, planStock, stockCsv } from '../domain/stockPlan';
import { payables } from '../domain/journal';
import type { POSDatabaseSnapshot as DB, ExchangeRecord, StockTransfer } from '../types/pos';

const now='2026-12-29T18:31:00Z'; // 30 December in Colombo
function shop() {
  const db=normalizeSnapshot(structuredClone(createSeedDatabase()));
  db.settings.timezone='Asia/Colombo';
  db.settings.ownerOperatorId=db.settings.activeOperatorId;
  const storeId=db.settings.activeStoreId;
  const v=db.variants[0];
  const style=db.styles.find(s=>s.id===v.styleId)!;
  style.createdAt='2026-08-12T00:00:00Z';
  style.supplierId=db.suppliers[0].id;
  db.suppliers[0].leadTimeDays=7;
  v.sizeLabel='UK 6½'; v.euSize=0;
  v.stockQty=1;
  v.branchStock={[storeId]:1,other:9};
  v.reorderPoint=2;
  db.variants=[v]; db.styles=[style];
  db.movements=[]; db.purchaseOrders=[]; db.exchanges=[]; db.sales=[]; db.stockTransfers=[];
  return {db,v,style,storeId};
}

function run(db:DB,action:StockAction,token='txn-'+crypto.randomUUID()) {
  return applyStock(db,db,action,token,now);
}
function order(db:DB) {
  return run(db,{kind:'PO_CREATED',supplierId:db.suppliers[0].id,expected:'2027-01-02',notes:'',
    lines:[{id:db.variants[0].id,qty:5,cost:238075}]});
}
const receive=(db:DB,qty:number,reference='GL 123'):StockAction=>({kind:'PO_RECEIVED',poId:db.purchaseOrders[0].id,
  reference,quantities:{[db.variants[0].id]:qty}});

test('Colombo days, voids, returns, swaps, other branches and inbound stock affect demand exactly once',()=>{
  const {db,v,storeId}=shop();
  const sale=createSeedDatabase().sales[0];
  const item={...sale.items[0],variantId:v.id,sku:v.sku,qty:30,returnedQty:2};
  const local={...sale,storeId,items:[item],createdAt:'2026-11-30T18:30:00Z'};
  db.sales=[local,{...local,status:'VOIDED'},{...local,storeId:'other'},{...local,createdAt:'2026-11-30T18:29:59Z'}];
  db.exchanges=[{storeId,createdAt:now,returnedLines:[{...item,qty:2}],replacementLines:[{...item,qty:1}]} as unknown as ExchangeRecord];
  db.stockTransfers=[{toStoreId:storeId,status:'DISPATCHED',lines:[{...item,qty:2}]} as unknown as StockTransfer];
  const ordered=order(db);
  const plan=planStock(ordered,30,14,now);
  const r=plan.rows[0];
  assert.equal(plan.start,'2026-12-01');
  assert.deepEqual([r.sold,r.returns,r.net,r.fast,r.threshold,r.target,r.inbound,r.order],[31,2,29,true,7,21,7,0]);
  const received=run(ordered,receive(ordered,2));
  const changed=planStock(received,30,14,now).rows[0];
  assert.equal(changed.inbound,5);
  assert.equal(changed.order,0);
  assert.equal(demand(plan.rows,'size')[0].name,'UK 6½');
  assert.equal(demand(plan.rows,'colour')[0].net,29);
  assert.equal(planStock(db,30,14,now).rows[0].order,18);
});

test('dead stock is suppressed, new stock is protected and unclear branch records are flagged',()=>{
  const {db,v,style}=shop();
  const row=()=>planStock(db,30,14,now).rows[0];
  assert.ok(row().dead);
  assert.equal(row().order,0);
  style.createdAt=now;
  assert.equal(row().dead,false);
  assert.equal(row().order,2);
  db.purchaseOrders=order(db).purchaseOrders;
  db.purchaseOrders[0].storeId=undefined;
  assert.ok(row().review);
  assert.equal(row().order,0);
  assert.throws(()=>run(db,receive(db,1)),/original branch/);
  assert.equal(v.stockQty,1);
});

test('receipts post only checked quantities and costs, preserve other branches and reject repeats',()=>{
  const {db,v,storeId}=shop();
  const ordered=order(db);
  assert.equal(ordered.purchaseOrders[0].totalCostCents,1190375);
  assert.equal(ordered.variants,db.variants);
  const partial=run(ordered,receive(ordered,2));
  assert.equal(payables(partial)[0].due,476150);
  assert.equal(partial.purchaseOrders[0].status,'PARTIAL');
  assert.deepEqual(partial.variants[0].branchStock,{[storeId]:3,other:9});
  assert.throws(()=>run(partial,receive(partial,2,'  gl  123 ')),/already recorded/);
  assert.throws(()=>applyStock(partial,ordered,receive(ordered,1,'D2'),'post-again'),/changed/);
  assert.throws(()=>run(partial,{kind:'PO_CANCELLED',poId:ordered.purchaseOrders[0].id}),/unreceived/);
  const done=run(partial,receive(partial,3,'GL 124'));
  assert.equal(done.purchaseOrders[0].status,'RECEIVED');
  assert.equal(done.variants[0].stockQty,6);
  assert.equal(done.movements.length,2);
  assert.equal(payables(done)[0].due,1190375);
  assert.throws(()=>run(done,receive(done,1,'GL 125')),/outstanding/);
  assert.equal(v.stockQty,1);
});

test('invalid receipts, changed box sizes, duplicate codes, cancellation and mismatched quantities fail closed',()=>{
  const ordered=order(shop().db);
  const po=ordered.purchaseOrders[0];
  const before=structuredClone(ordered);
  for (const qty of [0,6,0.1,-2,NaN,Infinity]) assert.throws(()=>run(ordered,receive(ordered,qty)));
  assert.throws(()=>run(ordered,receive(ordered,1,'')),/reference/);
  assert.deepEqual(ordered,before);
  const cancelled=run(ordered,{kind:'PO_CANCELLED',poId:po.id});
  assert.throws(()=>run(cancelled,receive(cancelled,1)),/outstanding/);
  ordered.variants[0].sizeLabel='UK 7/8';
  assert.throws(()=>run(ordered,receive(ordered,1)),/size/);
  ordered.variants.push({...ordered.variants[0],id:'duplicate'});
  assert.throws(()=>run(ordered,receive(ordered,1)),/SKU/);
  po.lines.push({...po.lines[0]});
  assert.throws(()=>run(ordered,receive(ordered,1)),/original order/);
});

test('bulk changes use integer cents, retain overrides and protect history and quantities',()=>{
  const {db,v,style}=shop();
  style.retailPriceCents=10005; v.priceOverrideCents=357500;
  const action:StockAction={kind:'BULK_EDIT',ids:[style.id],fields:{brand:'Colombo',point:'4',supplierId:'',price:'',cost:'1,250.25',percent:'10'}};
  const next=run(db,action);
  assert.equal(next.styles[0].retailPriceCents,11006);
  assert.equal(next.styles[0].costPriceCents,125025);
  assert.deepEqual(next.variants[0],{...v,updatedAt:now,reorderPoint:4});
  assert.equal(next.sales,db.sales);
  assert.equal(next.movements,db.movements);
  assert.throws(()=>run(db,{...action,ids:[style.id,'missing']}));
  for(const patch of [{point:'-1'},{percent:'-100'},{cost:'1.345'},{price:'400'},{supplierId:'bad'}])
    assert.throws(()=>run(db,{...action,fields:{...action.fields,...patch}}));
  assert.equal(style.retailPriceCents,10005);
  assert.equal(stockCsv([['=cmd','+a','a"b',-1]]),'"\'=cmd","\'+a","a""b",-1');
});

test('counts enforce manager, branch, reason, version, whole quantities, unique submission and explicit zero',()=>{
  const {db,v}=shop();
  const action:StockAction={kind:'COUNT',note:'Verified shelf',quantities:{[v.id]:0}};
  const next=run(db,action,'count-test');
  assert.equal(next.movements[0].delta,-1);
  assert.equal(next.variants[0].stockQty,0);
  assert.equal(next.variants[0].branchStock?.other,9);
  assert.throws(()=>run(next,action,'count-test'),/Already posted/);
  assert.throws(()=>applyStock(next,db,action,'new'),/changed/);
  assert.throws(()=>run(db,{...action,note:''}),/explain/);
  assert.throws(()=>run(db,{...action,quantities:{[v.id]:1.5}}));
  assert.throws(()=>run(db,{...action,quantities:{[v.id]:0,wrong:1}}));
  const matched=run(db,{...action,quantities:{[v.id]:1},note:''});
  assert.equal(matched.movements.length,0);
  assert.equal(matched.auditLogs[0].stockCount?.lines.length,1);
  db.settings.activeOperatorId=db.settings.operators.find(o=>o.role==='cashier')!.id;
  assert.throws(()=>run(db,action),/manager/);
  assert.throws(()=>order(db),/manager/);
});

test('late receipt failure rolls back order, stock, movements and audit. Recovery retains counts and deliveries',async t=>{
  const db=normalizeSnapshot(structuredClone(createSeedDatabase()));
  db.settings.ownerOperatorId=db.settings.activeOperatorId;
  const protection=await enroll(issueCode(),db.settings.activeOperatorId);
  const ordered=order(db);
  const initial=await commitSnapshot(null,ordered,{protection});
  const posted=run(ordered,receive(ordered,2));
  const put=IDBObjectStore.prototype.put;
  const fault=t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore) {
    if(this.name==='auditLogs') throw Error('late write failure');
    return put.apply(this,Array.from(arguments) as [unknown,IDBValidKey?]);
  });
  await assert.rejects(commitSnapshot(initial,posted),/late write failure/);
  fault.mock.restore();
  const loaded=(await loadLocalSnapshot())!;
  assert.equal(loaded.revision,initial.revision);
  assert.equal(loaded.snapshot.movements.length,ordered.movements.length);
  assert.equal(loaded.snapshot.variants.find(v=>v.id===db.variants[0].id)?.stockQty,db.variants[0].stockQty);
  assert.equal(loaded.snapshot.purchaseOrders.find(p=>p.id===ordered.purchaseOrders[0].id)?.status,'ORDERED');
  const received=await commitSnapshot(initial,posted);
  const counted=run(posted,{kind:'COUNT',note:'Shelf checked',quantities:{[db.variants[0].id]:3}});
  const saved=await commitSnapshot(received,counted);
  await assert.rejects(commitSnapshot(saved,{...counted,auditLogs:db.auditLogs}),/missing/);
  const copy=await inspect(await seal(saved),protection.key);
  assert.deepEqual(copy.data.auditLogs[0].stockCount,counted.auditLogs[0].stockCount);
  assert.deepEqual(copy.data.auditLogs[1].delivery,posted.auditLogs[0].delivery);
});
