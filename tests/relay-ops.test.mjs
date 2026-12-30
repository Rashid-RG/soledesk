import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,rmSync,mkdirSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {openRelay,issueTicket,relayServer} from '../scripts/relay.mjs';
import {createKey,restoreIsolated,snapshotRelay,verifyArchive,scheduler} from '../scripts/relay-vault.mjs';

const a='a'.repeat(64),b='b'.repeat(64);
const origins=['http://127.0.0.1:48761'];
function shop(t) {
  const root=mkdtempSync(join(tmpdir(),'sole-test-'));
  const path=join(root,'main.sqlite'),vault=join(root,'vault'),keyPath=join(root,'server.key');
  mkdirSync(vault);
  createKey(keyPath);
  const db=openRelay(path);
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true});});
  issueTicket(db,a);
  issueTicket(db,b);
  db.prepare('UPDATE devices SET revision=4,auth=?,ticket=NULL,saved=?,backup=? WHERE id=?')
    .run('1'.repeat(64),new Date().toISOString(),Buffer.alloc(256,4),a);
  db.prepare('INSERT INTO mail VALUES(?,?,4,?)').run(a,b,Buffer.alloc(256,7));
  return {db,config:{root,path,keyPath,vault,keep:2}};
}

test('verified online archive stages a separate locked database and never resurrects a ticket or writer',async t=>{
  const {db,config}=shop(t);
  const {root,keyPath}=config;
  const {dest}=await snapshotRelay(db,config);
  const encrypted=readFileSync(dest);
  assert(!encrypted.includes(a) && !encrypted.includes('SQLite format'));
  const rows=await verifyArchive(dest,keyPath,root);
  assert.deepEqual(rows.map(r=>r.revision),[4,0]);
  db.exec('UPDATE devices SET revision=5 WHERE revision=4; UPDATE mail SET revision=5');
  await assert.rejects(restoreIsolated(dest,keyPath,root),/exist/i);
  const target=join(root,'restored');
  await restoreIsolated(dest,keyPath,target);
  const recovered=openRelay(join(target,'relay.sqlite'));
  try {
    assert.equal(recovered.prepare('SELECT count(*) n FROM devices WHERE auth IS NOT NULL OR ticket IS NOT NULL').get().n,0);
    assert.equal(recovered.prepare('SELECT revision FROM mail').get().revision,4);
    assert.equal(db.prepare('SELECT revision FROM mail').get().revision,5);
    assert.throws(()=>relayServer(recovered,origins),/locked/);
    assert.throws(()=>issueTicket(recovered,a,true),/review/i);
    recovered.exec('DELETE FROM recovery_lock');
    assert.throws(()=>issueTicket(recovered,b,false,true),/isolated/);
    assert.match(issueTicket(recovered,b),/^[a-f0-9]{64}\./);
    const ticket=issueTicket(recovered,a,false,true);
    const server=relayServer(recovered,origins);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try {
      const url='http://127.0.0.1:'+server.address().port+'/v1/claim';
      const options={method:'POST',headers:{Authorization:'Bearer '+ticket},body:'9'.repeat(64)};
      const headers=options.headers;
      assert.equal((await fetch(url.replace('claim','preview'),{headers})).status,401);
      assert.equal((await fetch(url.replace('claim','reconnect'),{headers})).headers.get('X-Revision'),'4');
      assert.equal((await fetch(url,options)).status,204);
      assert.equal((await fetch(url,options)).status,401);
      assert.throws(()=>issueTicket(recovered,a,false,true),/isolated/);
    } finally {server.close();server.closeAllConnections();}
  } finally {recovered.close();}
});

test('damaged, truncated and wrong-key archives fail closed and leave no staged database',async t=>{
  const {db,config}=shop(t);
  const {root,keyPath}=config;
  const {dest}=await snapshotRelay(db,config);
  const damaged=join(root,'damaged'),wrong=join(root,'other.key');
  assert.throws(()=>createKey(keyPath),/exist/i);
  createKey(wrong);
  await assert.rejects(verifyArchive(dest,wrong,root));
  const data=readFileSync(dest);
  data[101]^=1;
  for (const content of [data,data.subarray(0,10)]) {
    writeFileSync(damaged,content);
    await assert.rejects(restoreIsolated(damaged,keyPath,join(root,'stage')));
    assert(!readdirSync(root).includes('stage'));
  }
  db.exec('UPDATE mail SET revision=6');
  await assert.rejects(snapshotRelay(db,config),/sequence/);
  assert.equal(readdirSync(config.vault).length,1);
  assert.equal((await verifyArchive(dest,keyPath,root))[0].revision,4);
});

test('automatic backup is single-flight, reports a missing volume and rotates only verified generations',async t=>{
  const {db,config}=shop(t);
  const {vault}=config;
  const status=()=>db.prepare('SELECT * FROM vault_status').get();
  const jobs=scheduler(db,config);
  try {
    const initial=jobs.run();
    assert.equal(jobs.run(),initial);
    await initial;
    assert(status().verified);
    const before=status().verified;
    renameSync(vault,vault+'-offline');
    await assert.rejects(jobs.run());
    assert(status().failed);
    assert.equal(status().verified,before);
    renameSync(vault+'-offline',vault);
    writeFileSync(join(vault,'other.solearchive'),'keep');
    await jobs.run();
    await jobs.run();
    assert.equal(status().failed,null);
    assert.equal(readdirSync(vault).length,3);
    assert.equal(readFileSync(join(vault,'other.solearchive'),'utf8'),'keep');
  } finally {await jobs.stop();}
});

test('opening an existing Phase 7H relay twice retains its credentials, ciphertext and checkpoints',t=>{
  const root=mkdtempSync(join(tmpdir(),'sole-upgrade-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'legacy.sqlite');
  const old=new DatabaseSync(path);
  old.exec(`CREATE TABLE devices(id TEXT PRIMARY KEY,ticket TEXT,auth TEXT,revision INTEGER NOT NULL DEFAULT 0,
    backup BLOB,saved TEXT) STRICT;
    CREATE TABLE mail(sender TEXT,recipient TEXT,revision INTEGER NOT NULL,data BLOB NOT NULL,
      PRIMARY KEY(sender,recipient)) STRICT;
    CREATE TABLE revoked(id TEXT,proof TEXT,PRIMARY KEY(id,proof)) STRICT;`);
  old.prepare('INSERT INTO devices VALUES(?,NULL,?,16,?,?)').run(a,b,Buffer.alloc(256,7),new Date().toISOString());
  old.prepare('INSERT INTO mail VALUES(?,?,16,?)').run(a,b,Buffer.alloc(256,2));
  old.prepare('INSERT INTO revoked VALUES(?,?)').run(a,'c'.repeat(64));
  const read=db=>['devices','mail','revoked'].map(name=>db.prepare('SELECT * FROM '+name).all());
  const before=read(old);
  old.close();
  for(let i=0;i<2;i++) {
    const current=openRelay(path);
    try {assert.deepEqual(read(current),before);}
    finally {current.close();}
  }
});
