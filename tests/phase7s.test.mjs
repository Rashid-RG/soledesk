import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSeedDatabase} from '../src/data/seedData.ts';
import {cleanScan,recordScan,scanReady,wakeMatch,trialChecks} from '../src/domain/trialReview.ts';

function prints() {
  return ['receipt','label','label','receipt'].reduce((state,kind)=>recordScan(state,kind,1000),cleanScan);
}

test('exactly two reads of each print, followed by one wake receipt',()=>{
  const initial=prints();
  assert.equal(scanReady(initial),true);
  assert.equal(scanReady(recordScan(initial,'label',1100)),false);
  const wake=recordScan({...initial,started:2000},'receipt',32000);
  assert.ok(wakeMatch(wake));
  assert.equal(wake.seconds,30);
  assert.equal(scanReady(wake),false);
  for (const kind of ['receipt','invalid','label']) {
    const extra=recordScan(wake,kind,33000);
    assert.equal(wakeMatch(extra),false);
    assert.equal(extra.errors,1);
    assert.equal(extra.seconds,undefined);
  }
});

test('early, wrong and interrupted scans cannot be repaired by waiting or rescanning',()=>{
  const armed={...prints(),started:100000};
  for (const [kind,now] of [['receipt',99000],['receipt',129999],['label',140000],['invalid',150000]]) {
    const failed=recordScan(armed,kind,now);
    assert.equal(failed.errors,1);
    assert.equal(scanReady(failed),false);
    assert.equal(wakeMatch(recordScan(failed,'receipt',180000)),false);
  }
});

const file={branch:true,pending:false,linked:false,differences:[],revision:12,current:12};
function example() {
  const db=createSeedDatabase();
  const storeId=db.settings.activeStoreId;
  const shift={...db.shifts[0],storeId,status:'CLOSED',openingFloatCents:300000,adjustments:[],
    closingCountedCents:340000,expectedCashCents:340000,varianceCents:0,
    openedAt:'2026-12-22T02:00:00Z',closedAt:'2026-12-22T03:00:00Z'};
  const item={...db.sales[0].items[0],qty:1,returnedQty:0,lineTotalCents:100000,taxCents:0,unitPriceCents:100000};
  const sale={...db.sales[0],storeId,shiftId:shift.id,receipt:undefined,items:[item],grandTotalCents:100000,
    taxCents:0,tenders:[{id:'a',method:'CASH',amountCents:40000},{id:'b',method:'CARD',amountCents:60000}]};
  return {...db,shifts:[shift],sales:[sale],creditPayments:[],exchanges:[],heldSales:[],
    movements:[{storeId,reason:'SALE',referenceId:sale.receiptNo,variantId:item.variantId,styleId:item.styleId,delta:-1}]};
}

test('practice comparison is read-only with no amounts, account details or references in exported checks',()=>{
  const db=example(),before=structuredClone(db);
  assert.deepEqual(trialChecks(db,12,file),{closed:true,invoice:true,tender:true,stock:true,drawer:true,backup:true});
  assert.deepEqual(db,before);
});

test('a matching previous shift cannot hide a new, open or ambiguous shift',()=>{
  for(const patch of [{openedAt:'2026-12-24T02:00:00Z'},{status:'OPEN',openedAt:'2026-12-18T02:00:00Z'},{}]) {
    const db=example();
    db.shifts.push({...db.shifts[0],id:'other',...patch});
    assert.ok(!trialChecks(db,12,file).closed);
  }
});

test('receipt duplication, inconsistent tender and stock movement replay fail the comparison',()=>{
  const db=example();
  db.sales.push({...db.sales[0],shiftId:'another',id:'another'});
  assert.ok(!trialChecks(db,12,file).invoice);
  db.sales.pop();
  db.sales[0].tenders[1].id='a';
  assert.ok(!trialChecks(db,12,file).invoice);
  db.sales[0].tenders[1].amountCents=59000;
  assert.ok(!trialChecks(db,12,file).tender);
  db.movements.push({...db.movements[0]});
  assert.ok(!trialChecks(db,12,file).stock);
  db.movements.pop();
  db.movements[0].storeId='other';
  assert.ok(!trialChecks(db,12,file).stock);
});

test('an edited drawer, unresolved basket or later register change invalidates the corresponding check',()=>{
  const db=example();
  db.shifts[0].closingCountedCents=340001;
  assert.ok(!trialChecks(db,12,file).drawer);
  db.shifts[0].closingCountedCents=340000;
  db.heldSales.push({checkout:{}});
  assert.ok(!trialChecks(db,12,file).drawer);
  for (const patch of [{branch:false},{pending:true},{linked:true},{differences:['Invoices']},{current:11},{revision:10}])
    assert.equal(trialChecks(db,12,{...file,...patch}).backup,false);
  assert.ok(!trialChecks(db,13,file).backup);
  assert.ok(!trialChecks(db,12).backup);
});
