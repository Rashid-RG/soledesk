// TEST relay. One database per shop. Run behind HTTPS on the same host.
// The CLI is the only provisioning authority. No HTTP endpoint can issue tickets.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const limit = 64 * 1024 * 1024;
export function openRelay(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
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
    CREATE TABLE IF NOT EXISTS mail (
      sender TEXT, recipient TEXT, revision INTEGER NOT NULL, data BLOB NOT NULL,
      PRIMARY KEY(sender,recipient)
    ) STRICT;`);
  return db;
}

export function issueTicket(db, id, replace=false) {
  if (!valid(id)) throw Error('Copy the 64-character register ID from Branch sync.');
  const token=randomBytes(32).toString('hex');
  if (replace) {
    const result=db.prepare('UPDATE devices SET ticket=?,auth=NULL WHERE id=? AND revision>0 AND backup IS NOT NULL')
      .run(hash(token),id);
    if (!result.changes) throw Error('No verified upload on this register. Keep the original device.');
  } else {
    const result=db.prepare('INSERT OR IGNORE INTO devices(id,ticket) VALUES (?,?)').run(id,hash(token));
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

export function relayServer(db,origins) {
  if (!origins.length || origins.some(o=>!o || new URL(o).origin!==o ||
      !(o.startsWith('https://') || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(o))))
    throw Error('Set exact HTTPS or loopback register origins.');
  return createServer({requestTimeout:60000},async(req,res)=>{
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
      const who=session(db,req);
      if (!who) return end(401);
      const {id,proof,auth,ticket,revision,saved}=who;
      const pending=proof===ticket;
      const route=req.method+' '+req.url;
      if (route==='GET /v1/preview' && pending) {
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
        if (!valid(key)) return end(400);
        const result=db.prepare('UPDATE devices SET auth=?,ticket=NULL WHERE id=? AND ticket=? AND auth IS NULL')
          .run(hash(key),id,proof);
        return end(result.changes?204:409);
      }
      if (auth!==proof) {
        if (db.prepare('SELECT 1 FROM revoked WHERE id=? AND proof=?').get(id,proof)) {
          res.setHeader('X-SoleDesk-Device','replaced');
          return end(410);
        }
        return end(401);
      }
      if (route==='GET /v1/state') {
        res.setHeader('X-Revision',String(revision));
        if (saved) res.setHeader('X-Saved',saved);
        return end(204);
      }
      if (route==='POST /v1/push') {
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
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [command,id]=process.argv.slice(2);
  const path=process.env.SOLEDESK_RELAY_DB;
  if (!path || resolve(path)!==path) throw Error('Set SOLEDESK_RELAY_DB to an absolute private path.');
  const db=openRelay(path);
  if (command==='serve') {
    const origins=(process.env.SOLEDESK_ORIGINS || 'http://127.0.0.1:48761').split(',');
    relayServer(db,origins).listen(Number(process.env.PORT || 48769),'127.0.0.1',function(){
      console.log('SoleDesk TEST relay on 127.0.0.1:'+this.address().port);
    });
  } else {
    if (command==='list') console.table(db.prepare('SELECT id,revision,saved,auth IS NOT NULL AS active FROM devices').all());
    else if (command==='register' || command==='replace') console.log(issueTicket(db,id,command==='replace'));
    else throw Error('Use serve, list, register ID or replace ID.');
    db.close();
  }
}
