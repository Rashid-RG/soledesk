import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {releasePayload, verifyRelease} from '../src/updates/signed.ts';
import {createDevice, LICENSE, signDocument, reviewGrant, DAY} from '../src/domain/license.ts';
import {approved, discountReview, reviewChange} from '../src/domain/approvals.ts';
import {recoveryReminders, auditTrading} from '../src/domain/readiness.ts';
import {auditSnapshot, enroll, issueCode, testRecoveryKey} from '../src/storage/backup.ts';
import {commitSnapshot, loadLocalSnapshot, readAutoUpdate, pauseAutoUpdates} from '../src/storage/idbStore.ts';
import {createShop, registerDefaults} from '../src/data/shop.ts';

test('managed manifest binds version, issuer, worker, format and the entire asset list',async()=>{
  const a=await createDevice(false), b=await createDevice(false);
  const r={version:'0.7.9-test.1',protocol:1,database:1,schema:2,worker:'1'.repeat(64),
    issuer:a.publicKey,files:{'/index.html':'2'.repeat(64),'/assets/a.js':'3'.repeat(64)}};
  r.signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},
    a.keys.privateKey,releasePayload(r))).toString('base64');
  await verifyRelease({...r,files:Object.fromEntries(Object.entries(r.files).reverse())},a.publicKey);
  for (const patch of [{version:'0.7.9-test.2'},{issuer:b.publicKey},{issuer:''},{signature:undefined},
    {worker:'4'.repeat(64)},{schema:3},{database:2},{files:{...r.files,'/extra.js':'f'.repeat(64)}}])
    await assert.rejects(verifyRelease({...r,...patch},a.publicKey),/signature/);
  await assert.rejects(verifyRelease(r,b.publicKey));
  await assert.rejects(verifyRelease(r,''));
});

test('even signed revisions cannot rewind terms, replace subscription or revive a retired counter',async()=>{
  const owner=await createDevice(false), device=await createDevice(false), now=device.started;
  const grant={type:LICENSE,device:device.publicKey,shop:crypto.randomUUID(),subscription:crypto.randomUUID(),
    serial:1,transferSerial:1,status:'active',plan:'monthly',issued:now,until:now+30*DAY};
  const sign=patch=>signDocument({...grant,...patch},owner.keys.privateKey);
  Object.assign(device,{serial:1,document:await sign({})});
  const review=async patch=>reviewGrant(await sign({serial:2,...patch}),owner.publicKey,grant.shop,device);
  for (const patch of [{subscription:crypto.randomUUID()},{issued:now-1},{until:now+DAY},{transferSerial:2}])
    await assert.rejects(review(patch),/history/);
  device.seen=now+DAY;
  await assert.rejects(review({}),/date and time/);
  device.seen=now;
  const retirement={serial:2,transferSerial:2,status:'retired'};
  await review(retirement);
  Object.assign(device,{serial:2,document:await sign(retirement)});
  await assert.rejects(review({serial:3,transferSerial:2}),/history/);
});

test('discount limit uses actual cents, including stacked discounts and individual lines',()=>{
  const db={settings:registerDefaults};
  const item={qty:1,unitPriceCents:100000,discount:null};
  const h={items:[item],cartDiscount:{type:'FIXED',value:15000}};
  assert.equal(discountReview(db,h),undefined);
  assert.match(discountReview(db,{...h,cartDiscount:{type:'FIXED',value:15001}}),/Rs. 150.01/);
  const stacked={...item,discount:{type:'PERCENT',value:1000}};
  assert.ok(discountReview(db,{...h,items:[stacked],cartDiscount:{type:'PERCENT',value:1000}}));
  const diluted={items:[item,{...item,discount:{type:'PERCENT',value:2000}}]};
  assert.ok(discountReview(db,diluted));
});

test('cashier cannot self-approve or use a manager assigned to another store',()=>{
  const actor={id:'a',role:'cashier'}, manager={id:'b',role:'manager',assignedStoreId:'Kandy'};
  const db={settings:{activeOperatorId:'a',activeStoreId:'Colombo',operators:[actor,manager]}};
  assert.throws(()=>approved(db,actor,actor,'Cash drop'));
  assert.throws(()=>approved(db,actor,manager,'Cash drop'));
  manager.assignedStoreId='Colombo';
  assert.equal(approved(db,actor,manager,'Cash drop').managerId,'b');
  assert.throws(()=>approved(db,actor,{...manager},'Cash drop'));
});

test('refund, credit, swap, void, corrections and drawer variance require review',()=>{
  const db={auditLogs:[],settings:registerDefaults,sales:[{id:'s',grandTotalCents:90000}]};
  const review=(action,varianceCents=0)=>reviewChange(db,{heldSales:[],auditLogs:[{action,referenceId:'s',detail:'Review'}],
    exchanges:[{returnTotalCents:90000,replacementTotalCents:0}],shifts:[{id:'s',varianceCents}]});
  for (const action of ['RETURN_CREDIT','RETURN_REFUND','SIZE_SWAP','SALE_VOIDED','STOCK_ADJUSTED','CASH_IN','CASH_OUT'])
    assert.ok(review(action)?.reason);
  assert.equal(review('SHIFT_CLOSED'),undefined);
  assert.ok(review('SHIFT_CLOSED',-1));
});

test('recovery reminders cover absence, failed writes, age and future clock values',()=>{
  const now=Date.now(), ago=days=>new Date(now-days*DAY).toISOString();
  const status={folder:'local',last:{verifiedAt:ago(0)}};
  assert.deepEqual(recoveryReminders(true,status,ago(29),now),[]);
  assert.equal(recoveryReminders(true,status,ago(30),now).length,1);
  assert.equal(recoveryReminders(true,{...status,error:'denied'},ago(0),now).length,1);
  assert.equal(recoveryReminders(false,{},undefined,now).length,1);
  for (const days of [1,-1]) assert.equal(recoveryReminders(true,{...status,last:{verifiedAt:ago(days)}},ago(0),now).length,1);
});

test('owner key drill leaves sales and stock intact, approved logs are append-only, auto consent is local',async()=>{
  const db=await createShop('Colombo Footwear','Owner','402815');
  const op=db.settings.operators[0], key=issueCode(), protection=await enroll(key,op.id);
  const log={id:'approved',operatorId:op.id,operatorName:op.name,role:op.role,createdAt:new Date().toISOString(),
    action:'CASH_IN',detail:'Till',approval:approved(db,op,op,'Till')};
  db.auditLogs.unshift(log);
  const store=await commitSnapshot(null,db,{protection,autoUpdate:true});
  assert.equal(await readAutoUpdate(),true);
  const before=await loadLocalSnapshot();
  await assert.rejects(testRecoveryKey(store,issueCode()),/Incorrect/);
  await testRecoveryKey(store,key);
  await assert.rejects(commitSnapshot(store,{...db,auditLogs:[]}),/missing/);
  await assert.rejects(commitSnapshot(store,{...db,auditLogs:[{...log,approval:null}]}),/changed/);
  await pauseAutoUpdates();
  assert.equal(await readAutoUpdate(),false);
  assert.deepEqual((await loadLocalSnapshot()).snapshot,before.snapshot);
  assert.equal(auditSnapshot(db).salesCents,0);
  assert.deepEqual(auditTrading(db),[]);
  assert.throws(()=>auditSnapshot({...db,auditLogs:[log,log]}));
  assert.ok(auditTrading({...db,exchanges:[{originalSaleId:'lost'}]}).length);
});
