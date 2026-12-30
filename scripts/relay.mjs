// TEST relay. One database per shop. Use host for TLS, serve for private loopback drills.
// The CLI is the only provisioning authority. No HTTP endpoint can issue tickets.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createServer as createTLS } from 'node:https';
import { existsSync, readFileSync } from 'node:fs';
import {createKey,restoreIsolated,scheduler,snapshotRelay,validateVault,verifyArchive} from './relay-vault.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const limit = 64 * 1024 * 1024;
export function openRelay(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, checked TEXT NOT NULL, local INTEGER NOT NULL, holds INTEGER NOT NULL, paused INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS vault_status (id INTEGER PRIMARY KEY,verified TEXT,failed TEXT) STRICT;
    INSERT OR IGNORE INTO vault_status(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS recovery_lock (locked INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS isolated (id TEXT PRIMARY KEY, proof TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, ticket TEXT, auth TEXT, revision INTEGER NOT NULL DEFAULT 0,
      backup BLOB, saved TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS revoked (
      id TEXT, proof TEXT, PRIMARY KEY(id,proof)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS retire AFTER UPDATE OF auth ON devices
      WHEN OLD.auth IS NOT NULL AND NEW.auth IS NULL
      BEGIN INSERT INTO revoked(id,proof) VALUES (OLD.id,OLD.auth); END;
    CREATE TRIGGER IF NOT EXISTS end_isolation AFTER UPDATE OF auth ON devices
      WHEN NEW.auth IS NOT NULL BEGIN DELETE FROM isolated WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS clear_contact AFTER UPDATE OF auth ON devices
      BEGIN DELETE FROM contacts WHERE id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS mail (
      sender TEXT, recipient TEXT, revision INTEGER NOT NULL, data BLOB NOT NULL,
      PRIMARY KEY(sender,recipient)
    ) STRICT;`);
  return db;
}

export function issueTicket(db, id, replace=false, reconnect=false) {
  if (db.prepare('SELECT 1 FROM recovery_lock').get()) throw Error('Review restored registers before provisioning.');
  if (!valid(id)) throw Error('Copy the 64-character register ID from Branch sync.');
  const token=randomBytes(32).toString('hex');
  if (reconnect) {
    const result=db.prepare('UPDATE devices SET ticket=? WHERE id=? AND auth IS NULL AND id IN (SELECT id FROM isolated)')
      .run(hash(token),id);
    if (!result.changes) throw Error('Only an isolated register can reconnect.');
  } else if (replace) {
    const result=db.prepare('UPDATE devices SET ticket=?,auth=NULL WHERE id=? AND revision>0 AND backup IS NOT NULL')
      .run(hash(token),id);
    if (!result.changes) throw Error('No verified upload on this register. Keep the original device.');
    db.prepare('DELETE FROM isolated WHERE id=?').run(id);
  } else {
    // Only a never-activated invitation cleared by a restore can be reissued.
    const result=db.prepare(`INSERT INTO devices(id,ticket) VALUES (?,?)
      ON CONFLICT(id) DO UPDATE SET ticket=excluded.ticket WHERE devices.ticket IS NULL
      AND devices.auth IS NULL AND devices.revision=0 AND devices.id NOT IN (SELECT id FROM isolated)`).run(id,hash(token));
    if (!result.changes) throw Error('Already provisioned. Do not create a second writer.');
  }
  return id+'.'+token;
}

function session(db,req) {
  const match=/^Bearer ([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!match) return;
  const row=db.prepare('SELECT id,auth,ticket,revision,saved FROM devices WHERE id=?').get(match[1]);
  if (row) return {...row, proof:hash(match[2])};
}

function unpack(data,sender) {
  const n=data.readUInt32BE(0);
  if (n>16384) throw Error();
  const {revision,base,parts}=JSON.parse(data.subarray(4,4+n).toString('utf8'));
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(base) || revision<=base || base<0 ||
      !Array.isArray(parts) || parts.length<2 || parts.length>65) throw Error();
  const files=new Map();
  let offset=n+4;
  for (const {to,size} of parts) {
    if (!valid(to) || files.has(to) || !Number.isSafeInteger(size) || size<=28 || size>limit) throw Error();
    files.set(to,data.subarray(offset,offset+size));
    offset+=size;
  }
  if (offset!==data.length || !files.has(sender)) throw Error();
  return {revision,base,files};
}

function save(db,session,bundle) {
  const {id,proof}=session, {revision,base,files}=bundle;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Recheck the credential after reading the body. A replacement may have
    // revoked a slow upload while its request was still arriving.
    const changed=db.prepare('UPDATE devices SET revision=?,backup=?,saved=? WHERE id=? AND auth=? AND revision=?')
      .run(revision,files.get(id),new Date().toISOString(),id,proof,base);
    if (!changed.changes) { db.exec('ROLLBACK'); return false; }
    db.prepare('DELETE FROM mail WHERE sender=?').run(id);
    const put=db.prepare('INSERT INTO mail(sender,recipient,revision,data) VALUES(?,?,?,?)');
    for (const [to,file] of files) if (to!==id) put.run(id,to,revision,file);
    db.exec('COMMIT');
    return true;
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}

export function relayServer(db,origins,{monitor,tls,interval=60}={}) {
  if (db.prepare('SELECT 1 FROM recovery_lock').get()) throw Error('Restored relay is locked for offline review.');
  if (monitor && !valid(monitor)) throw Error('Select a single main register ID for monitoring.');
  if (!origins.length || origins.some(o=>!o || new URL(o).origin!==o ||
      !(o.startsWith('https://') || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(o))))
    throw Error('Set exact HTTPS or loopback register origins.');
  let uploads=0;
  const handler=async(req,res)=>{
    const end=(status,body='')=>{ res.writeHead(status); res.end(body); };
    try {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Type','application/octet-stream');
      const origin=req.headers.origin;
      if (origin && !origins.includes(origin)) return end(403);
      if (origin) res.setHeader('Access-Control-Allow-Origin',origin);
      res.setHeader('Vary','Origin');
      res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
      res.setHeader('Access-Control-Expose-Headers','X-Revision, X-Saved, X-Checksum, X-SoleDesk-Device');
      if (req.method==='OPTIONS') return end(204);
      if (req.method==='GET' && req.url==='/v1/ready') {
        db.prepare('SELECT 1 FROM devices LIMIT 1').get();
        return end(204);
      }
      const who=session(db,req);
      if (!who) return end(401);
      const {id,proof,auth,ticket,revision,saved}=who;
      const pending=proof===ticket;
      const route=req.method+' '+req.url;
      if (route==='GET /v1/reconnect' && pending && db.prepare('SELECT 1 FROM isolated WHERE id=?').get(id)) {
        res.setHeader('X-Revision',String(revision));
        return end(204);
      }
      if (route==='GET /v1/preview' && pending && !db.prepare('SELECT 1 FROM isolated WHERE id=?').get(id)) {
        res.setHeader('X-Revision',String(revision));
        return revision ? end(200,db.prepare('SELECT backup FROM devices WHERE id=?').get(id).backup) : end(204);
      }
      if (route==='POST /v1/claim' && pending) {
        const chunks=[];
        let size=0;
        for await (const chunk of req) {
          if ((size+=chunk.length)>256) return end(413);
          chunks.push(chunk);
        }
        const key=Buffer.concat(chunks).toString();
        if (!valid(key) || db.prepare('SELECT 1 FROM revoked WHERE id=? AND proof=?').get(id,hash(key))) return end(400);
        const result=db.prepare('UPDATE devices SET auth=?,ticket=NULL WHERE id=? AND ticket=? AND auth IS NULL')
          .run(hash(key),id,proof);
        return end(result.changes?204:409);
      }
      if (auth!==proof) {
        if (db.prepare('SELECT 1 FROM isolated WHERE id=? AND proof=?').get(id,proof)) return end(423);
        if (db.prepare('SELECT 1 FROM revoked WHERE id=? AND proof=?').get(id,proof)) {
          res.setHeader('X-SoleDesk-Device','replaced');
          return end(410);
        }
        return end(401);
      }
      if (route==='POST /v1/contact') {
        let body='';
        for await(const chunk of req) {
          if (body.length+chunk.length>256) return end(413);
          body+=chunk.toString('ascii');
        }
        let report;
        try { report=JSON.parse(body); } catch {return end(400);}
        if (!report || !Number.isSafeInteger(report.local) || report.local<0 ||
            !Number.isInteger(report.holds) || report.holds<0 || report.holds>64 || typeof report.paused!=='boolean') return end(400);
        // Verify after reading a slow report in case an administrator replaced the writer.
        const logged=db.prepare(`INSERT OR REPLACE INTO contacts(id,checked,local,holds,paused)
          SELECT id,?,?,?,? FROM devices WHERE id=? AND auth=?`)
          .run(new Date().toISOString(),report.local,report.holds,Number(report.paused),id,proof);
        if (!logged.changes) return end(409);
        return end(204);
      }
      if (route==='GET /v1/health') {
        if (id!==monitor) return end(403);
        const devices=db.prepare(`SELECT d.id,d.revision,d.saved,d.auth IS NOT NULL AS active,
          c.checked,c.local,c.holds,c.paused FROM devices d LEFT JOIN contacts c ON d.id=c.id
          ORDER BY d.id`).all();
        const vault=db.prepare('SELECT verified,failed FROM vault_status WHERE id=1').get();
        res.setHeader('Content-Type','application/json');
        return end(200,JSON.stringify({devices,vault,interval,at:new Date().toISOString()}));
      }
      if (route==='GET /v1/state') {
        res.setHeader('X-Revision',String(revision));
        if (saved) res.setHeader('X-Saved',saved);
        return end(204);
      }
      if (route==='POST /v1/push') {
        if (Number(req.headers['content-length'])>limit*2) return end(413);
        if (uploads>=2) { res.setHeader('Retry-After','10'); return end(503); }
        uploads++;
        try {
          const chunks=[];
          let size=0;
          for await (const chunk of req) {
            if ((size+=chunk.length)>limit*2) return end(413);
            chunks.push(chunk);
          }
          let bundle;
          try { bundle=unpack(Buffer.concat(chunks),id); } catch { return end(400); }
          if (!save(db,who,bundle)) return end(409);
          const stored=db.prepare('SELECT backup FROM devices WHERE id=?').get(id);
          res.setHeader('X-Checksum',hash(stored.backup));
          return end(204);
        } finally { uploads--; }
      }
      const read=/^GET \/v1\/mail\/([a-f0-9]{64})\/(\d{1,16})$/.exec(route);
      if (read) {
        const sender=read[1];
        const mail=db.prepare('SELECT revision FROM mail WHERE sender=? AND recipient=?').get(sender,id);
        if (!mail) return end(404);
        res.setHeader('X-Revision',String(mail.revision));
        if (mail.revision===Number(read[2])) return end(204);
        return end(200,db.prepare('SELECT data FROM mail WHERE sender=? AND recipient=?').get(sender,id).data);
      }
      return end(404);
    } catch { if (!res.headersSent) end(503); else res.destroy(); }
  };
  const options={requestTimeout:360000,headersTimeout:15000,keepAliveTimeout:5000};
  const server=tls ? createTLS({...options,...tls,minVersion:'TLSv1.2'},handler) : createServer(options,handler);
  server.maxConnections=96;
  server.setTimeout(60000);
  return server;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [command,id,target]=process.argv.slice(2);
  const env=process.env;
  const path=env.SOLEDESK_RELAY_DB;
  const keyPath=env.SOLEDESK_BACKUP_KEY;
  const vault=env.SOLEDESK_BACKUP_DIR;
  const keep=Number(env.SOLEDESK_BACKUP_KEEP || 168);
  const interval=Number(env.SOLEDESK_BACKUP_MINUTES || 60);
  if (!path || resolve(path)!==path) throw Error('Set SOLEDESK_RELAY_DB to an absolute private path.');
  const root=dirname(path);
  if(command==='keygen') createKey(keyPath);
  else if(command==='verify') console.table(await verifyArchive(id,keyPath,root));
  else if(command==='restore') console.table(await restoreIsolated(id,keyPath,target));
  else {
    const hosted=command==='host';
    if (command==='init' && existsSync(path)) throw Error('Existing relay preserved.');
    if (!existsSync(path) && !['init','serve'].includes(command)) throw Error('Missing relay. Check the volume or initialise a fresh TEST shop.');
    if (hosted) {
      const existing=new DatabaseSync(path,{readOnly:true});
      try { existing.prepare('SELECT id,revision FROM devices LIMIT 1').get(); }
      finally { existing.close(); }
    }
    const db=openRelay(path);
    if (command==='serve' || hosted) {
      const origins=(env.SOLEDESK_ORIGINS || 'http://127.0.0.1:48761').split(',');
      if (hosted && (!env.SOLEDESK_ORIGINS || !vault || !keyPath || !env.SOLEDESK_TLS_CERT || !env.SOLEDESK_TLS_KEY))
        throw Error('Hosted TEST requires explicit origins, TLS certificate, TLS key and private backup configuration.');
      if (hosted) validateVault({root,vault,keyPath,keep});
      const tls=hosted?{cert:readFileSync(env.SOLEDESK_TLS_CERT),key:readFileSync(env.SOLEDESK_TLS_KEY)}:undefined;
      const server=relayServer(db,origins,{tls,monitor:env.SOLEDESK_MONITOR_ID,interval});
      const jobs=hosted || vault || keyPath ? scheduler(db,{path,vault,keyPath,interval,keep}) : undefined;
      const bind=hosted ? env.SOLEDESK_BIND || '127.0.0.1' : '127.0.0.1';
      const stop=()=>server.close(async()=>{await jobs?.stop();db.close();});
      process.once('SIGTERM',stop);
      process.once('SIGINT',stop);
      server.listen(Number(env.PORT || 48769),bind,function(){
        console.log('SoleDesk TEST relay on '+bind+':'+this.address().port);
      });
    } else try {
      if (command==='list') console.table(db.prepare('SELECT id,revision,saved,auth IS NOT NULL AS active FROM devices').all());
      else if (['register','replace','reconnect'].includes(command))
        console.log(issueTicket(db,id,command==='replace',command==='reconnect'));
      else if (command==='backup') {
        if (db.prepare('SELECT 1 FROM recovery_lock').get()) throw Error('Release the recovered server before archiving.');
        const result=await snapshotRelay(db,{root,vault,keyPath,keep}).catch(error=>{
          db.prepare('UPDATE vault_status SET failed=? WHERE id=1').run(new Date().toISOString());
          throw error;
        });
        db.prepare('UPDATE vault_status SET verified=?,failed=NULL WHERE id=1').run(new Date().toISOString());
        console.log(result.dest);
      } else if(command==='release' && id==='OLD-SERVER-ISOLATED') {
        if (!db.prepare('DELETE FROM recovery_lock').run().changes) throw Error('No staged recovery.');
        console.log('Recovery released. All previous credentials remain disabled.');
      } else if(command!=='init') throw Error('Use init, serve, host, list, register, replace, reconnect, keygen, backup, verify, restore or release.');
    } finally { db.close(); }
  }
}
