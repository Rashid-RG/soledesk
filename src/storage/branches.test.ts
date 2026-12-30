import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, mainBranch } from '../data/shop';
import { createSeedDatabase } from '../data/seedData';
import { branchPacket, duplicatePhones, mergeBranch, startNetwork } from '../domain/branches';
import { postTransfer } from '../domain/transfers';
import { validateCheckout } from '../domain/checkout';
import { prepareAdjustment } from '../domain/finance';
import { applyCustomer } from '../domain/customers';
import type { POSDatabaseSnapshot as DB, Sale } from '../types/pos';
import { incomingBranch, newIdentity, prepareLink, publishBranch } from './branchSync';
import { enroll, issueCode, prepareRestore, recoverEmpty, seal } from './backup';
import { commitSnapshot, loadLocalSnapshot } from './idbStore';

const fresh = await createShop('Outlet','Owner','482719');
const main=fresh.settings.activeStoreId;
function shop() {
  const db=structuredClone(fresh);
  const seed=createSeedDatabase(), v=seed.variants[0];
  db.settings.stores.push({...mainBranch('Kandy','Manager'),id:'outlet',code:'KDY',receiptPrefix:'KDY-'});
  db.settings.lankaQrMerchantId='MAIN-MERCHANT';
  db.variants=[{...v,stockQty:10,branchStock:{[main]:10,outlet:0}}];
  db.styles=seed.styles.filter(s=>s.id===v.styleId);
  db.customers=[{...seed.customers[0],phone:'0771234567',loyaltyPoints:480,visitCount:0,lifetimeSpendCents:0}];
  return db;
}

function pair() {
  const hub=startNetwork(shop(),'outlet');
  const outlet=mergeBranch(structuredClone(fresh),branchPacket(hub,'outlet'),true);
  return {hub,outlet};
}

function invoice(db:DB,id='1'):Sale {
  const {id:variantId,styleId,width,sku,colorway,euSize}=db.variants[0];
  const total=100000;
  return {id,receiptNo:db.settings.stores.find(b=>b.id===db.settings.activeStoreId)!.receiptPrefix+'261230-000'+id,
    storeId:db.settings.activeStoreId,storeName:db.settings.storeName,status:'COMPLETED',
    items:[{variantId,styleId,brand:'Test',styleName:'Shoe',width,colorway,euSize,sku,qty:1,returnedQty:0,
      unitCostCents:300,unitPriceCents:total,discountCents:0,orderDiscountCents:0,lineTotalCents:total,taxCents:0,taxRateBps:0}],
    subtotalCents:total,itemDiscountCents:0,cartDiscountCents:0,loyaltyDiscountCents:0,
    grandTotalCents:total,taxCents:0,ssclCents:0,loyaltyPointsEarned:10,loyaltyPointsRedeemed:0,
    customerId:db.customers[0].id,createdAt:'2026-12-30T08:00:00Z',
    tenders:[{id:'payment-'+id,method:'CASH',amountCents:total}],shiftId:'shift',
    cashierId:'owner',cashierName:'Owner',syncStatus:'PENDING'};
}

test('link requires an unused branch, separate receipt prefix and fresh outlet',()=>{
  const db=shop();
  db.variants[0].branchStock!.outlet=1;
  assert.throws(()=>startNetwork(db,'outlet'),/zero stock/);
  db.variants[0].branchStock!.outlet=0;
  db.settings.stores[1].receiptPrefix=' main ';
  assert.throws(()=>startNetwork(db,'outlet'),/prefix/);
  const {hub,outlet}=pair();
  assert.throws(()=>mergeBranch(db,branchPacket(hub,'outlet'),true),/already in use/);
  assert.throws(()=>startNetwork(hub,'outlet'),/unlinked/);
  assert.equal(outlet.settings.lankaQrMerchantId,'');
  assert.equal(outlet.settings.operators[0].assignedStoreId,'outlet');
  const packet=JSON.stringify(branchPacket(hub,'outlet'));
  assert.ok(!packet.includes(hub.settings.operators[0].pin) && !packet.includes('MAIN-MERCHANT'));
});

test('destination receives once, delayed dispatch cannot reopen a receipt, source cannot cancel offline',()=>{
  const {hub,outlet}=pair();
  const {id:variantId,styleId,width,sku,colorway,euSize}=hub.variants[0];
  const input={fromStoreId:main,toStoreId:'outlet',note:'',token:'unique',
    lines:[{variantId,styleId,width,sku,colorway,euSize,qty:4,styleName:'Shoe'}]};
  const action={kind:'dispatch' as const,input};
  const sent=postTransfer(hub,action).next;
  assert.throws(()=>postTransfer(sent,action),/already recorded/);
  assert.throws(()=>postTransfer(sent,{kind:'receive',id:input.token}),/destination/);
  assert.throws(()=>postTransfer(sent,{kind:'cancel',id:input.token}),/return transfer/);
  const file=branchPacket(sent,'outlet');
  const received=postTransfer(mergeBranch(outlet,file),{kind:'receive',id:input.token}).next;
  const replay=mergeBranch(received,file);
  assert.throws(()=>postTransfer(replay,{kind:'receive',id:input.token}),/already handled/);
  const confirmed=mergeBranch(sent,branchPacket(replay,main));
  assert.equal(confirmed.stockTransfers![0].status,'RECEIVED');
  assert.deepEqual(confirmed.variants[0].branchStock,{[main]:6,outlet:4});
  assert.equal(replay.movements.length,1);
  input.lines[0].qty=11;
  assert.throws(()=>postTransfer(hub,action),/available stock/);
  hub.settings.operators[0].role='cashier';
  assert.throws(()=>postTransfer(hub,action),/manager/);
});

test('lost acknowledgements, concurrent earning and a later void reconcile by document',()=>{
  const {hub,outlet}=pair();
  outlet.sales=[invoice(outlet)];
  const delivered=mergeBranch(hub,branchPacket(outlet,main));
  const again=mergeBranch(delivered,branchPacket(outlet,main));
  assert.equal(again.customers[0].loyaltyPoints,490);
  assert.equal(again.customers[0].visitCount,1);
  outlet.sales.push(invoice(outlet,'2'));
  const pending=mergeBranch(outlet,branchPacket(again,'outlet'));
  assert.equal(pending.customers[0].loyaltyPoints,500);
  const caught=mergeBranch(again,branchPacket(pending,main));
  caught.customers[0].loyaltyPoints=2; // main redeemed the rest before receiving the reversal
  pending.sales[0]={...pending.sales[0],status:'VOIDED'};
  const reversed=mergeBranch(caught,branchPacket(pending,main));
  assert.equal(reversed.customers[0].pointsDebt,8);
  assert.equal(reversed.customers[0].visitCount,1);
  pending.sales.push(invoice(pending,'3'));
  const earned=mergeBranch(reversed,branchPacket(pending,main));
  assert.equal(earned.customers[0].loyaltyPoints,2);
  assert.equal(earned.customers[0].pointsDebt,0);
});

test('a refund reverses only its own award and cannot be inflated or replayed',()=>{
  const {hub,outlet}=pair();
  const s=invoice(outlet), line=s.items[0];
  outlet.sales=[s];
  const sold=mergeBranch(hub,branchPacket(outlet,main));
  const {used,...change}=prepareAdjustment(outlet,s,[{...line,qty:1,unitIndex:0,reason:'Wrong Size',
    restock:true,refundUnitCents:s.grandTotalCents}],[]);
  outlet.exchanges=[{...change,id:'return',exchangeNo:'EX-KDY-0001',originalSaleId:s.id,
    originalReceiptNo:s.receiptNo,type:'RETURN_REFUND',operatorId:'owner',operatorName:'Owner',note:'',
    createdAt:s.createdAt,shiftId:'shift',storeId:'outlet',settlementMethod:'CASH'}];
  line.returnedQty=1;
  s.status='PARTIALLY_RETURNED';
  const packet=branchPacket(outlet,main);
  const after=mergeBranch(mergeBranch(sold,packet),packet);
  assert.equal(after.customers[0].loyaltyPoints,480);
  assert.equal(after.customers[0].lifetimeSpendCents,0);
  packet.exchanges[0].pointsDelta=100;
  assert.throws(()=>mergeBranch(sold,packet),/loyalty reversal/);
});

test('receipt collisions, foreign ownership, edited or missing invoices and invalid totals stop the merge',()=>{
  const {hub,outlet}=pair();
  const s=invoice(outlet);
  outlet.sales=[s];
  const file=branchPacket(outlet,main);
  const db=mergeBranch(hub,file);
  for (const sales of [[],[s,s],[s,{...s,id:'other'}],[{...s,storeId:main}],[{...s,loyaltyPointsEarned:100}]]) {
    assert.throws(()=>mergeBranch(db,{...file,sales}));
  }
  assert.throws(()=>mergeBranch(hub,{...file,sales:[{...s,grandTotalCents:5}]}),/totals/);
  assert.equal(db.customers[0].loyaltyPoints,490);
  assert.equal(db.sales.length,1);
});

test('outlets cannot redeem shared value, extend credit or overwrite main customer balances',()=>{
  const {hub,outlet}=pair();
  assert.throws(()=>validateCheckout(outlet,[],[],0,null,1,0),/main register/);
  assert.throws(()=>validateCheckout(outlet,[],[{id:'t',amountCents:1,method:'CREDIT'}],1,null,0,0),/main register/);
  const customer={...outlet.customers[0],id:'second',phone:'0771234568'};
  const local=applyCustomer(outlet,{kind:'PROFILE',customer,consent:false},'audit');
  const packet=branchPacket(local,main);
  packet.customers[0].loyaltyPoints=99999;
  hub.customers[0].phone=customer.phone;
  const result=mergeBranch(hub,packet);
  assert.equal(result.customers.length,2);
  assert.equal(duplicatePhones(result).size,1);
  assert.equal(result.customers.find(c=>c.id==='second')!.loyaltyPoints,0);
  assert.equal(result.customers[0].loyaltyPoints,480);
});

test('warranty claims stay with the issuing branch and its manager can resolve them',()=>{
  const {hub,outlet}=pair();
  const s=invoice(outlet);
  outlet.sales=[s];
  const synced=mergeBranch(hub,branchPacket(outlet,main));
  const claim={kind:'CLAIM' as const,saleId:s.id,variantId:s.items[0].variantId,note:'Sole'};
  assert.throws(()=>applyCustomer(synced,claim,'foreign'),/receipt/);
  const opened=applyCustomer(outlet,claim,'local');
  const closed=applyCustomer(opened,{kind:'RESOLVE',claimId:'local',status:'Repaired',note:'Done'},'fix');
  assert.equal(closed.auditLogs[0].warranty?.status,'Repaired');
});

test('two outlets reconcile through the main register even when deliveries arrive in reverse order',()=>{
  const {hub,outlet}=pair();
  hub.settings.stores.push({...mainBranch('Galle','Owner'),id:'south',code:'GAL',receiptPrefix:'GAL-'});
  const central=startNetwork(hub,'south');
  const south=mergeBranch(structuredClone(fresh),branchPacket(central,'south'),true);
  outlet.sales=[invoice(outlet)];
  south.sales=[invoice(south,'2')];
  const a=branchPacket(outlet,main), b=branchPacket(south,main);
  for (const [first,second] of [[a,b],[b,a]]) {
    const db=mergeBranch(mergeBranch(central,first),second);
    const ack=mergeBranch(south,branchPacket(db,'south'));
    assert.equal(ack.sales.length,2);
    assert.equal(ack.customers[0].loyaltyPoints,500);
  }
});

function folder() {
  const files = new Map<string,Blob>();
  const directory={name:'private',async getFileHandle(name:string,opts?:FileSystemGetFileOptions) {
    if (!files.has(name) && !opts?.create) throw new DOMException('missing','NotFoundError');
    return {getFile:async()=>files.get(name),createWritable:async()=>({
      write:async(data:Blob)=>files.set(name,data),close:async()=>{},abort:async()=>{},
    })};
  }} as unknown as FileSystemDirectoryHandle;
  return {files,directory};
}

async function connected() {
  const {files,directory}=folder();
  const a=await newIdentity(), b=await newIdentity();
  const hub={...await prepareLink({snapshot:shop(),revision:1},a,b.code,directory,'outlet'),revision:2};
  await publishBranch(hub,hub.links.peers[0]);
  const outlet=await prepareLink({snapshot:structuredClone(fresh),revision:1},b,a.code,directory);
  return {files,hub,outlet};
}

test('encrypted folder rejects stale files, alteration, divergent revisions and rolled back writers',async()=>{
  const {files,hub,outlet}=await connected();
  const [name,original]=[...files][0];
  assert.ok(!(await original.text()).includes(hub.snapshot.customers[0].name));
  const peer=outlet.links.peers[0];
  assert.equal(peer.key.extractable,false);
  assert.equal(await incomingBranch(outlet.snapshot,outlet.links,peer),undefined);
  hub.snapshot.customers[0].name='Changed';
  await assert.rejects(publishBranch(hub,hub.links.peers[0]),/Two versions/);
  hub.revision++;
  await publishBranch(hub,hub.links.peers[0]);
  const next=(await incomingBranch(outlet.snapshot,outlet.links,peer))!;
  assert.equal(next.snapshot.customers[0].name,'Changed');
  await assert.rejects(publishBranch({...hub,revision:1},hub.links.peers[0]),/newer/);
  files.set(name,original);
  await assert.rejects(incomingBranch(next.snapshot,next.links,next.links.peers[0]),/Older/);
  const bytes=new Uint8Array(await original.arrayBuffer());
  bytes[bytes.length-1]^=1;
  files.set(name,new Blob([bytes]));
  await assert.rejects(incomingBranch(outlet.snapshot,outlet.links,peer));
});

test('failed import rolls back the delivery checkpoint, invoice and points together',async t=>{
  const {hub,outlet}=await connected();
  outlet.snapshot.sales=[invoice(outlet.snapshot)];
  await publishBranch({...outlet,revision:2},outlet.links.peers[0]);
  const next=(await incomingBranch(hub.snapshot,hub.links,hub.links.peers[0]))!;
  const directory={name:'private'} as FileSystemDirectoryHandle;
  const start=await commitSnapshot(null,hub.snapshot,{links:{...hub.links,directory}});
  const apply=()=>commitSnapshot(start,next.snapshot,{links:{...next.links,directory}});
  const put=IDBObjectStore.prototype.put;
  const fail=t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore,row:unknown,key?:IDBValidKey){
    if (this.name==='sales') throw Error('Storage full');
    return put.call(this,row,key);
  });
  await assert.rejects(apply(),/Storage full/);
  fail.mock.restore();
  const unchanged=(await loadLocalSnapshot())!;
  assert.equal(unchanged.links!.peers[0].seen,0);
  assert.equal(unchanged.snapshot.sales.length,0);
  assert.equal(unchanged.snapshot.customers[0].loyaltyPoints,480);
  await apply();
  await assert.rejects(apply(),/another window/);
  const saved=(await loadLocalSnapshot())!;
  assert.equal(saved.links!.peers[0].seen,2);
  assert.equal(saved.snapshot.sales.length,1);
  assert.equal(saved.snapshot.customers[0].loyaltyPoints,490);
});

test('linked backups cannot create a competing writer or silently rewind a register',async()=>{
  const {hub}=await connected();
  const code=issueCode();
  const store={...hub,protection:await enroll(code,hub.snapshot.settings.ownerOperatorId!)};
  const bytes=await seal(store);
  await assert.rejects(prepareRestore(store,bytes),/coordinated/);
  await assert.rejects(recoverEmpty(bytes,code,'Owner','483190'),/coordinated/);
});
