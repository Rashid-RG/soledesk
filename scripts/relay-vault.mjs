// Encrypted online SQLite snapshots. Plaintext staging stays on the private server disk.
import {backup,DatabaseSync} from 'node:sqlite';
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream,openSync,closeSync,fsyncSync,readSync,
  statSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,renameSync,readdirSync} from 'node:fs';
import {join,dirname,isAbsolute} from 'node:path';
import {pipeline} from 'node:stream/promises';

const magic=Buffer.from('SoleDesk-TEST-relay-v1\n');
const tagBytes=16;
function check(ok,why) { if(!ok) throw Error(why); }
function sync(path) {
  const fd=openSync(path,'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
export function createKey(path) {
  check(isAbsolute(path),'Set an absolute backup key file path.');
  writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600,flush:true});
}
function loadKey(path) {
  check(path && isAbsolute(path) && statSync(path).isFile() && statSync(path).size===32,'Check the server backup key.');
  check(process.platform==='win32' || (statSync(path).mode&0o077)===0,'Restrict backup key to the service user.');
  return readFileSync(path);
}
function examine(path) {
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','Archive database integrity failed.');
    const rows=db.prepare('SELECT id,revision,saved,length(backup) AS bytes FROM devices ORDER BY id').all();
    check(rows.every(r=>/^[a-f0-9]{64}$/.test(r.id) && Number.isSafeInteger(r.revision) &&
      (r.revision===0 ? r.bytes===null : r.revision>0 && r.bytes>28 && Number.isFinite(Date.parse(r.saved)))),
      'Invalid register in archive.');
    check(!db.prepare('SELECT 1 FROM mail m LEFT JOIN devices d ON d.id=m.sender WHERE d.id IS NULL OR m.revision<>d.revision OR length(m.data)<=28 LIMIT 1').get(),
      'Invalid delivery sequence.');
    return rows;
  } finally { db.close(); }
}
async function unseal(file,key,target) {
  const size=statSync(file).size;
  const header=Buffer.alloc(magic.length+12),tag=Buffer.alloc(tagBytes);
  check(size>header.length+tag.length,'Incomplete relay archive.');
  const fd=openSync(file,'r');
  try {
    check(readSync(fd,header,0,header.length,0)===header.length && header.subarray(0,magic.length).equals(magic) &&
      readSync(fd,tag,0,tag.length,size-tag.length)===tag.length,'Unexpected archive format.');
  } finally {closeSync(fd);}
  const cipher=createDecipheriv('aes-256-gcm',key,header.subarray(magic.length));
  cipher.setAAD(header);
  cipher.setAuthTag(tag);
  await pipeline(createReadStream(file,{start:header.length,end:size-tag.length-1}),cipher,
    createWriteStream(target,{flags:'wx',mode:0o600}));
  return examine(target);
}

export async function verifyArchive(file,keyPath,privateRoot) {
  const tmp=mkdtempSync(join(privateRoot,'.verify-'));
  try { return await unseal(file,loadKey(keyPath),join(tmp,'verify.sqlite')); }
  finally { rmSync(tmp,{recursive:true,force:true}); }
}

export function validateVault(config) {
  const {root,vault,keyPath,keep=168}=config;
  check([root,vault,keyPath].every(p=>p && isAbsolute(p)) && Number.isInteger(keep) && keep>=2 && keep<=10000,
    'Check private paths and snapshot retention (2–10000).');
  check(statSync(vault).isDirectory(),'Backup volume is missing.');
  return loadKey(keyPath);
}

export async function snapshotRelay(db,config) {
  const {root,vault,keep=168}=config;
  const key=validateVault(config);
  const prefix='sole-'+createHash('sha256').update(key).digest('hex').slice(0,16)+'-';
  const tmp=mkdtempSync(join(root,'.snapshot-'));
  const dest=join(vault,prefix+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.solearchive');
  const part=dest+'.partial';
  try {
    const source=join(tmp,'relay.sqlite');
    await backup(db,source,{rate:256});
    const iv=randomBytes(12),header=Buffer.concat([magic,iv]);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(header);
    writeFileSync(part,header,{flag:'wx',mode:0o600});
    await pipeline(createReadStream(source),cipher,createWriteStream(part,{flags:'a'}));
    writeFileSync(part,cipher.getAuthTag(),{flag:'a',flush:true});
    const rows=await unseal(part,key,join(tmp,'readback.sqlite'));
    renameSync(part,dest);
    if(process.platform!=='win32') sync(vault);
    // Retain only our own completed generations. Never delete the just-verified file, even after clock rollback.
    const generated=/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9-]{36}\.solearchive$/;
    const previous=readdirSync(vault).filter(n=>n.startsWith(prefix) &&
      generated.test(n.slice(prefix.length)) && join(vault,n)!==dest).sort().reverse();
    for(const name of previous.slice(keep-1)) rmSync(join(vault,name));
    return {dest,rows};
  } finally {
    rmSync(part,{force:true}); rmSync(tmp,{recursive:true,force:true});
  }
}

// A restored database cannot be opened by any former register or unused ticket.
// A new directory and explicit review are mandatory. Never install over a live WAL.
export async function restoreIsolated(file,keyPath,targetDir) {
  check(isAbsolute(targetDir),'Choose an absolute new directory.');
  mkdirSync(targetDir,{mode:0o700});
  const path=join(targetDir,'.staging.sqlite');
  try {
    const rows=await unseal(file,loadKey(keyPath),path);
    const db=new DatabaseSync(path);
    try {
      db.exec(`PRAGMA synchronous=FULL; BEGIN IMMEDIATE;
        INSERT OR REPLACE INTO isolated(id,proof) SELECT id,auth FROM devices WHERE auth IS NOT NULL;
        UPDATE devices SET auth=NULL,ticket=NULL;
        DELETE FROM contacts;
        DELETE FROM vault_status;
        DELETE FROM recovery_lock;
        INSERT INTO recovery_lock VALUES(1);
        COMMIT; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;`);
    } finally { db.close(); }
    examine(path);
    sync(path);
    renameSync(path,join(targetDir,'relay.sqlite'));
    if(process.platform!=='win32') sync(targetDir);
    return rows;
  } catch(e) { rmSync(targetDir,{recursive:true,force:true}); throw e; }
}

export function scheduler(db,{path,vault,keyPath,interval=60,keep=168}) {
  check(Number.isInteger(interval) && interval>=5 && interval<=1440,'Backup interval must be 5–1440 minutes.');
  let pending;
  const record=db.prepare('UPDATE vault_status SET verified=coalesce(?,verified),failed=? WHERE id=1');
  const run=()=>{
    if(!pending) pending=snapshotRelay(db,{root:dirname(path),vault,keyPath,keep})
      .then(result=>{record.run(new Date().toISOString(),null);return result;})
      .catch(e=>{record.run(null,new Date().toISOString());throw e;})
      .finally(()=>{pending=undefined;});
    return pending;
  };
  const tick=()=>run().catch(()=>console.error('TEST relay backup failed. Check the key, storage and permissions.'));
  const due=()=>{
    const last=db.prepare('SELECT verified,failed FROM vault_status WHERE id=1').get();
    const elapsed=Date.now()-Date.parse(last.verified);
    if (last.failed || !(elapsed>=0 && elapsed<interval*60000)) void tick();
  };
  const timer=setInterval(due,60000);
  timer.unref();
  due();
  return {run,stop:()=>{clearInterval(timer);return pending?.catch(()=>{});}};
}
