import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {openRelay, issueTicket, relayServer} from '../scripts/relay.mjs';
import {createShop, mainBranch} from '../src/data/shop.ts';
import {createSeedDatabase} from '../src/data/seedData.ts';
import {branchPacket, mergeBranch, startNetwork} from '../src/domain/branches.ts';
import {enroll, issueCode} from '../src/storage/backup.ts';
import {newIdentity, connectKey} from '../src/storage/branchSync.ts';
import {loadLocalSnapshot, recordRevocation} from '../src/storage/idbStore.ts';
import {RegisterWriter} from '../src/storage/registerWriter.ts';
import {claim, cloudPreview, cloudState, prepareCloud, publishCloud, receiveCloud, recoverCloud,
  reportHealth, readHealth, transferTimeout, registerId, relayOrigin, reviewConflict, Revoked, rotateCapsule, syncCloud} from '../src/storage/cloud.ts';

const fresh=await createShop('TEST','Owner','492715');
const seed=createSeedDatabase();
const ready=()=>true;
const mockWriter=store=>({
  current:store, unsaved:false, revoked:false,
  async transact(fn,{links}) {
    const snapshot=fn(this.current.snapshot);
    this.current={...this.current,links,revision:this.current.revision+1,snapshot};
  },
});

async function fixture(t) {
  const db=openRelay(':memory:');
  const a=await newIdentity(), b=await newIdentity();
  const server=relayServer(db,['http://127.0.0.1:48761'],{monitor:await registerId(a.code)});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();db.close();});
  const url='http://127.0.0.1:'+server.address().port;
  const source=structuredClone(fresh), main=source.settings.activeStoreId;
  source.settings.stores.push({...mainBranch('Kandy','Owner'),id:'kdy',receiptPrefix:'KDY-',code:'KDY'});
  source.customers=[{...seed.customers[0],name:'Private customer',loyaltyPoints:480}];
  source.styles=[seed.styles.find(s=>s.id===seed.variants[0].styleId)];
  source.variants=[{...seed.variants[0],stockQty:12,branchStock:{[main]:12,kdy:0}}];
  const hub=startNetwork(source,'kdy');
  const outlet=mergeBranch(structuredClone(fresh),branchPacket(hub,'kdy'),true);
  async function device(snapshot,identity,other,branch) {
    const id=await registerId(identity.code);
    const ticket=issueTicket(db,id);
    const key=issueCode();
    const protection=await enroll(key,snapshot.settings.ownerOperatorId);
    const peer={code:other.code,key:await connectKey(identity,other.code),branch,seen:0};
    const store={snapshot,revision:5,protection,links:{code:identity.code,peers:[peer]}};
    const staged=await prepareCloud(store,identity,url,ticket);
    const links=await claim(staged);
    return {id,key,ticket,staged,store:{...store,links}};
  }
  return {url,db,a:await device(hub,a,b,'kdy'),b:await device(outlet,b,a,main)};
}

test('relay accepts only HTTPS or local testing, exact origins and one device per registration',async t=>{
  const {db,url,a}=await fixture(t);
  for (const u of ['http://example.org','https://owner@example.org','https://example.org/leak','https://example.org?x']) {
    assert.throws(()=>relayOrigin(u));
  }
  assert.throws(()=>issueTicket(db,a.id),/Already/);
  assert.throws(()=>issueTicket(db,a.id,true),/No verified upload/);
  assert.equal((await fetch(url+'/v1/state')).status,401);
  assert.equal((await fetch(url+'/v1/state',{headers:{Origin:'https://other.invalid'}})).status,403);
  const retried=await claim(a.staged);
  assert.equal(retried.cloud.access,a.store.links.cloud.access);
  await assert.rejects(claim({...a.staged,cloud:{...a.staged.cloud,access:a.id+'.'+'7'.repeat(64)}}),/already used/);
  assert.equal((await cloudState(a.store.links.cloud)).revision,0);
});

test('a single cloud commit publishes encrypted backup and authorized peer mail, deduplicating replays',async t=>{
  const {a,b,db,url}=await fixture(t);
  await publishCloud(a.store,0);
  const backup=db.prepare('SELECT backup FROM devices WHERE id=?').get(a.id).backup;
  const mail=db.prepare('SELECT data FROM mail WHERE sender=?').get(a.id).data;
  for (const data of [mail,backup]) for (const value of ['Private customer',a.key,a.store.links.cloud.access]) {
    assert.equal(Buffer.from(data).includes(value),false);
  }
  const headers={Authorization:'Bearer '+a.store.links.cloud.access};
  assert.equal((await fetch(url+'/v1/mail/'+a.id+'/0',{headers})).status,404);
  assert.equal((await fetch(url+'/v1/preview',{headers})).status,404);
  const w=mockWriter(b.store);
  assert.deepEqual((await syncCloud(w,ready)).errors,[]);
  const first=w.current;
  assert.equal(first.links.peers[0].seen,5);
  await syncCloud(w,ready);
  assert.equal(first,w.current);
  await assert.rejects(publishCloud({...a.store,revision:6},0),/changed/);
  assert.equal((await cloudState(a.store.links.cloud)).revision,5);
});

test('interrupted relay storage rolls back all recipients and backup, retry succeeds once',async t=>{
  const {a,db}=await fixture(t);
  await publishCloud(a.store,0);
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON mail BEGIN SELECT RAISE(ABORT,'disk'); END;");
  const newer={...a.store,revision:6};
  await assert.rejects(publishCloud(newer,5),/503/);
  assert.equal(db.prepare('SELECT revision FROM mail').get().revision,5);
  assert.equal((await cloudState(a.store.links.cloud)).revision,5);
  db.exec('DROP TRIGGER fail');
  await publishCloud(newer,5);
  assert.equal(db.prepare('SELECT revision FROM mail').get().revision,6);
  await assert.rejects(publishCloud(newer,5),/changed/);
});

test('tampering and wrong routes never advance a checkpoint or change local stock',async t=>{
  const {a,b,db}=await fixture(t);
  await publishCloud(a.store,0);
  const links=b.store.links;
  const damaged=db.prepare('SELECT data FROM mail').get().data;
  damaged[40]^=1;
  db.prepare('UPDATE mail SET data=?').run(damaged);
  await assert.rejects(receiveCloud(links,links.peers[0]),/authentication/);
  assert.equal(links.peers[0].seen,0);
  assert.equal(b.store.snapshot.variants[0].stockQty,0);
  assert.equal((await syncCloud(mockWriter(b.store),ready)).errors.length,1);
  assert.equal((await cloudState(links.cloud)).revision,5);
});

test('invalid outlet SKU is held, independent backup continues, approval requires exact corrected revision',async t=>{
  const {a,b}=await fixture(t);
  const w=mockWriter(a.store), outlet=b.store;
  const v=outlet.snapshot.variants[0];
  outlet.snapshot.variants=[{...v,sku:'wrong'}];
  await publishCloud(outlet,0);
  const result=await syncCloud(w,ready);
  assert.match(result.errors[0],/SKU/);
  assert.equal(w.current.links.peers[0].hold.revision,5);
  assert.equal(w.current.links.peers[0].seen,0);
  assert.equal(result.state.revision,6);
  await assert.rejects(reviewConflict(w,'kdy',ready),/corrected/);
  outlet.snapshot.variants=[{...v,stockQty:3,branchStock:{...v.branchStock,kdy:3}}];
  await publishCloud({...outlet,revision:6},5);
  await syncCloud(w,ready);
  assert.equal(w.current.snapshot.variants[0].branchStock.kdy,0);
  const reviewed=await reviewConflict(w,'kdy',ready);
  await publishCloud({...outlet,revision:7},6);
  await assert.rejects(reviewConflict(w,'kdy',ready,reviewed),/changed/);
  const latest=await reviewConflict(w,'kdy',ready);
  await reviewConflict(w,'kdy',ready,latest);
  assert.equal(w.current.links.peers[0].seen,7);
  assert.equal(w.current.links.peers[0].hold,undefined);
  assert.equal(w.current.snapshot.variants[0].branchStock.kdy,3);
  assert.equal(w.current.snapshot.auditLogs[0].action,'CLOUD_RESOLVED');
});

test('converged devices stop sending revisions and idle checks protect an in-progress sale',async t=>{
  const {a,b}=await fixture(t);
  const main=mockWriter(a.store), outlet=mockWriter(b.store);
  await syncCloud(main,ready);
  await syncCloud(outlet,()=>false);
  assert.equal(outlet.current.revision,5);
  for (let i=0;i<3;i++) { await syncCloud(outlet,ready); await syncCloud(main,ready); }
  const stable=[main.current.revision,outlet.current.revision];
  for (let i=0;i<2;i++) { await syncCloud(outlet,ready); await syncCloud(main,ready); }
  assert.deepEqual([main.current.revision,outlet.current.revision],stable);
});

test('replacement revokes old writer, protects rotated recovery keys and restores only to an empty register',async t=>{
  const {a,b,db,url}=await fixture(t);
  const nextKey=issueCode();
  const protection=await enroll(nextKey,a.store.snapshot.settings.ownerOperatorId,a.store.protection.shopId);
  const links=await rotateCapsule(a.store,protection.key);
  const current={...a.store,protection,links};
  await publishCloud(current,0);
  const ticket=issueTicket(db,a.id,true);
  await assert.rejects(cloudState(links.cloud),Revoked);
  await assert.rejects(publishCloud({...current,revision:6},5),Revoked);
  await assert.rejects(cloudPreview(url,ticket,a.key),/Cannot verify/);
  const preview=await cloudPreview(url,ticket,nextKey);
  assert.equal(preview.backup.revision,5);
  assert.ok(!JSON.stringify(preview.backup).includes(current.snapshot.settings.operators[0].pin));
  assert.ok(!JSON.stringify(preview.backup).includes(links.cloud.access));
  const restore=(checksum=preview.checksum)=>recoverCloud(url,ticket,nextKey,checksum,'New owner','482719');
  await assert.rejects(restore('wrong'),/changed/);
  const put=IDBObjectStore.prototype.put;
  const fault=t.mock.method(IDBObjectStore.prototype,'put',function(obj,key){
    if (this.name==='customers') throw Error('Disk full');
    return put.call(this,obj,key);
  });
  await assert.rejects(restore(),/Disk full/);
  fault.mock.restore();
  assert.equal(await loadLocalSnapshot(),null);
  const recovered=await restore();
  assert.ok(recovered.revision>5);
  assert.equal(recovered.snapshot.settings.operators.length,1);
  assert.equal(recovered.snapshot.settings.operators[0].name,'New owner');
  assert.equal(recovered.snapshot.customers[0].loyaltyPoints,480);
  assert.equal(recovered.links.peers[0].key.extractable,false);
  assert.equal(recovered.protection.resetVerifier,null);
  assert.equal(recovered.links.cloud.pending,undefined);
  await assert.rejects(restore(),/already used/);
  await publishCloud(recovered,5);
  const msg=await receiveCloud(b.store.links,b.store.links.peers[0]);
  assert.equal(msg.rev,recovered.revision);
  const second=issueTicket(db,a.id,true);
  const again=await cloudPreview(url,second,nextKey);
  await assert.rejects(recoverCloud(url,second,nextKey,again.checksum,'Other','724951'),/another window/);
  await recordRevocation(recovered.links.code);
  const locked=new RegisterWriter(await loadLocalSnapshot(),()=>{},()=>{});
  assert.equal(locked.revoked,true);
  await assert.rejects(locked.transact(x=>x),/replaced/);
});

test('main-only monitoring distinguishes paused, late, held and pending from confirmed uploads',async t=>{
  const {a,b,url,db}=await fixture(t);
  const headers={Authorization:'Bearer '+b.store.links.cloud.access};
  assert.equal((await fetch(url+'/v1/health',{headers})).status,403);
  assert.equal((await fetch(url+'/v1/contact',{headers,method:'POST',body:'{}'})).status,400);
  await assert.rejects(readHealth(b.store),/main register/);
  await publishCloud(b.store,0);
  await reportHealth(b.store,true);
  const report=()=>readHealth(a.store);
  assert.equal((await report()).rows[1].status,'Sync paused');
  await reportHealth(b.store,false);
  assert.equal((await report()).rows[1].status,'Up to date');
  await reportHealth({...b.store,revision:6},false);
  assert.equal((await report()).rows[1].status,'Upload pending');
  b.store.links.peers[0].hold={reason:'Private customer'};
  await reportHealth(b.store,false);
  const h=await report();
  assert.equal(h.rows[1].status,'Delivery held');
  assert.equal(h.backup,'No verified backup');
  for (const secret of [a.id,b.id,b.store.links.cloud.access,'Private customer',b.key])
    assert.equal(JSON.stringify(h).includes(secret),false);
  db.exec("UPDATE contacts SET checked='2020-01-01T00:00:00Z'; UPDATE vault_status SET failed='2020-01-01T00:00:00Z'");
  assert.equal((await report()).rows[1].status,'Check-in overdue');
  assert.equal((await report()).backup,'Backup failed');
  db.exec("UPDATE vault_status SET verified=failed,failed=NULL");
  assert.equal((await report()).backup,'Backup overdue');
  issueTicket(db,b.id,true);
  assert.equal((await report()).rows[1].status,'Activation required');
  await assert.rejects(reportHealth(b.store,false),Revoked);
  assert.equal(db.prepare('SELECT count(*) AS n FROM contacts').get().n,0);
});

test('slow link budget is bounded, dropped push acknowledgment is reconciled before retry',async t=>{
  assert.equal(transferTimeout('push',65536*10),40000);
  assert.equal(transferTimeout('push',128*1024*1024),330000);
  assert.equal(transferTimeout('state'),15000);
  const {a,b}=await fixture(t);
  await publishCloud(b.store,0);
  const w=mockWriter(a.store);
  const fetchReal=globalThis.fetch;
  let writes=0;
  t.mock.method(globalThis,'fetch',async (...args)=>{
    const response=await fetchReal(...args);
    if(args[0].endsWith('/push')) {
      writes++;
      if(response.status===204 && writes===1) throw Error('Disconnected after commit');
    }
    return response;
  });
  await assert.rejects(syncCloud(w,ready),/Relay unavailable/);
  const before=w.current;
  const {state,errors}=await syncCloud(w,ready);
  assert.deepEqual(errors,[]);
  assert.equal(state.revision,before.revision);
  assert.equal(writes,1);
  assert.equal(w.current,before);
});
