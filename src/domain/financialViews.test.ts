import assert from 'node:assert/strict';
import test from 'node:test';
import {createSeedDatabase} from '../data/seedData';
import {range} from './business';
import {financialReport} from './finance';
import {countedNotes,drawerCsv,drawerLines,filterAudit,providerCsv,statementRows} from './financialViews';
import type {AuditLogEntry,ShiftSession} from '../types/pos';

function report() {
  const db=createSeedDatabase();
  return financialReport(db,{inPeriod:()=>false});
}

test('denominations distinguish a real zero from blank, negative, fractional and unsafe counts',()=>{
  for(const bad of ['','   ','-3','1.1','3e2','+4','9,900','9007199254740992']) {
    assert.equal(countedNotes({'5000':bad}).total,undefined);
  }
  assert.equal(countedNotes({'5000':'2','500':'1.2'}).total,undefined);
  assert.equal(countedNotes({'5000':'0'}).total,0);
  assert.deepEqual(countedNotes({'5000':'2','1000':'','5':'3'}),{total:1001500,counts:{5000:2,5:3}});
});

test('drawer breakdown retains a saved variance and flags differences without rewriting the close',()=>{
  const r=report();
  r.tender.CASH=10000;
  r.changes.CASH=-2000;
  r.repayments.CASH=500;
  const a={amountCents:300,id:'adjust',reason:'Transport',operatorName:'Owner',createdAt:'2027-01-01T01:00:00Z'};
  const shift:ShiftSession={id:'s',operatorId:'o',operatorName:'=Name',openedAt:a.createdAt,status:'CLOSED',
    openingFloatCents:1000,adjustments:[{...a,type:'CASH_OUT'},{...a,id:'deposit',type:'CASH_IN',amountCents:100}],
    closingCountedCents:9299,expectedCashCents:9300,varianceCents:-1};
  assert.equal(drawerLines(shift,r).check,false);
  r.tender.CASH++;
  assert.equal(drawerLines(shift,r).check,true);
  const csv=drawerCsv(shift,r,'LKR');
  assert.ok(csv.includes("'=Name") && csv.includes('"Recorded variance",-0.01,"Review"'));
  assert.equal(shift.expectedCashCents,9300);
  delete shift.closingCountedCents;
  assert.ok(drawerCsv(shift,r,'LKR').includes('"Counted at close",,"Review"'));
});

test('provider comparisons preserve negative refunds, payments, unchecked fields and a one-cent difference',()=>{
  const r=report();
  r.byMethod.CARD=-4000;
  r.repayments.CARD=1000;
  const card=(CARD:string)=>statementRows(r,{CARD}).find(row=>row.method==='CARD')!;
  assert.equal(card('').status,'Unchecked');
  assert.equal(card('2.001').status,'Check amount');
  assert.equal(card('-30').status,'Matched');
  assert.equal(card('-30.01').variance,-1);
  const csv=providerCsv(r,{CARD:'-30.01'},'Main','LKR');
  assert.ok(csv.includes('-40.00,10.00,-30.00,-30.01,-0.01,"Difference"'));
  assert.ok(!csv.includes('"Cash"') && csv.includes(',"Unchecked"'));
});

test('audit filters combine shop dates, staff identity, action and search without removing undated records from All',()=>{
  const a:AuditLogEntry={id:'1',createdAt:'2026-12-31T18:30:00Z',action:'SALE_VOIDED',role:'manager',
    operatorId:'owner',operatorName:'Alex',detail:'Training duplicate'};
  const logs=[a,{...a,id:'2',createdAt:'2026-12-31T18:29:59Z'},{...a,id:'3',operatorId:'other'},
    {...a,id:'4',action:'RETURN'},{...a,id:'5',createdAt:'unknown'},{...a,id:'6',detail:'Incorrect size'}];
  const dates=range('Last 7 days','2027-01-07','');
  assert.equal(dates?.from,'2027-01-01');
  assert.deepEqual(filterAudit(logs,'Asia/Colombo',dates,'SALE_VOIDED','owner',' DUPLICATE '),[a]);
  assert.deepEqual(filterAudit(logs,'Asia/Colombo',undefined,'','',''),logs);
});
