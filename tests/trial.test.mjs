import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createShop} from '../src/data/shop.ts';
import {createSeedDatabase} from '../src/data/seedData.ts';
import {indexRegister,findProducts} from '../src/domain/registerSearch.ts';
import {boundedRead,reconnect} from '../src/storage/wake.ts';
import {enroll,issueCode,seal,rehearseRestore} from '../src/storage/backup.ts';
import {commitSnapshot,loadLocalSnapshot} from '../src/storage/idbStore.ts';
import {RegisterWriter} from '../src/storage/registerWriter.ts';

test('a blocked revision probe times out without racing a later successful check',async()=>{
  let finish;
  await assert.rejects(boundedRead(()=>new Promise(resolve=>{finish=resolve;}),10),/timed out/);
  assert.equal(await boundedRead(async()=>27),27);
  finish(26);
});

test('automatic retry stops on recovery, cancellation and stale writers',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let count=0;
  const step=async ms=>{t.mock.timers.tick(ms);await Promise.resolve();};
  const stop=reconnect(async()=>{count++;},()=>count<3,[1,2]);
  await step(1);
  assert.equal(count,1);
  await step(1);
  assert.equal(count,1);
  await step(2);
  await step(2);
  await step(60000);
  assert.equal(count,3);
  stop();
  const cancel=reconnect(async()=>{count++;},()=>true);
  cancel();
  await step(10000);
  assert.equal(count,3);
});

test('recovery rehearsal rejects another shop, wrong key and damaged file without replacing current data',async()=>{
  const snapshot=await createShop('Colombo Shoes','Owner','582913');
  const key=issueCode();
  const protection=await enroll(key,snapshot.settings.ownerOperatorId);
  const store=await commitSnapshot(null,snapshot,{protection});
  const copy=await seal(store);
  const before=await loadLocalSnapshot();
  const summary=await rehearseRestore(store,copy,key);
  assert.equal(summary.revision,store.revision);
  assert.equal(summary.invoices,0);
  assert.ok(summary.branch);
  await assert.rejects(rehearseRestore(store,copy,issueCode()),/key or file/);
  const other=await enroll(key,protection.ownerId);
  await assert.rejects(rehearseRestore(store,await seal({...store,protection:other}),key),/different shop/);
  copy[copy.length-1]^=1;
  await assert.rejects(rehearseRestore(store,copy,key),/key or file/);
  assert.deepEqual((await loadLocalSnapshot()).snapshot,before.snapshot);
  const states=[];
  const writer=new RegisterWriter(before,()=>{},state=>states.push(state));
  await commitSnapshot(before,{...before.snapshot});
  await writer.resume();
  assert.equal(states.at(-1),'stale');
  assert.equal(writer.reconnecting,false);
  await assert.rejects(writer.transact(db=>db));
});

test('12,000 boxes retain exact variant selection and stock after catalog updates',()=>{
  const seed=createSeedDatabase();
  const styles=Array.from({length:1000},(_,i)=>({...seed.styles[0],id:'s'+i,active:true,
    name:'Coast '+i,styleCode:'CST-'+i}));
  const variants=styles.flatMap(s=>Array.from({length:12},(_,i)=>({
    ...seed.variants[0],styleId:s.id,id:s.id+'-'+i,sku:s.id+'-'+i,barcode:'LK'+s.id+'-'+i,
    sizeLabel:['UK 6½','UK 7/8','EU 42⅔','US 9'][i%4],colorway:['Tan','Black','White'][Math.floor(i/4)],stockQty:1,
  })));
  const first=indexRegister(styles,variants);
  const query=i=>findProducts(i,'CST-999 white UK 7/8','All',true);
  assert.equal(query(first)[0].first.id,'s999-9');
  const updated=variants.map(v=>v.id==='s999-9'?{...v,stockQty:0}:v);
  const next=indexRegister(styles,updated);
  assert.equal(query(next).length,0);
  assert.equal(query(first).length,1);
  assert.equal(next.codes.get('lks999-9')[0].stockQty,0);
  assert.equal(findProducts(next,'EU 42 2/3 tan','All',true).length,1000);
  assert.equal(findProducts(next,'UK 6.5 black','All',true).length,1000);
});
