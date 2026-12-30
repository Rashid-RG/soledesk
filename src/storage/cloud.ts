import { createShop } from '../data/shop';
import { branchPacket, mergeBranch, type Packet } from '../domain/branches';
import { BranchError, check } from '../domain/transfers';
import { auditRecovery, enroll, materialize, previewRecovery, seal, type CloudArchive } from './backup';
import type { Cloud, Identity, Links, Peer } from './branchSync';
import { commitSnapshot, type StoredRegister } from './idbStore';
import type { RegisterWriter } from './registerWriter';

const utf8=new TextEncoder();
const sizeLimit=64*1024*1024;
const text=(bytes:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const hex=(buf:ArrayBuffer)=>Array.from(new Uint8Array(buf),n=>n.toString(16).padStart(2,'0')).join('');
const hash=async(data:BufferSource)=>hex(await crypto.subtle.digest('SHA-256',data));
export const registerId=(code:string)=>hash(utf8.encode('SoleDesk cloud register v1/'+code));
const access=(id:string)=>id+'.'+hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
const idOf=(token:string)=>token.split('.')[0];

export function relayOrigin(input:string) {
  const u=new URL(input.trim());
  check(!u.username && !u.password && u.href===u.origin+'/' &&
    (u.protocol==='https:' || (u.protocol==='http:' && ['127.0.0.1','localhost'].includes(u.hostname))),
    'Enter the HTTPS relay origin without a path or password.');
  return u.origin;
}

export function transferTimeout(path:string,size=0) {
  if (path==='push') return Math.min(330000,30000+Math.ceil(size/65536)*1000);
  return path.startsWith('mail/') || path==='preview' ? 300000 : 15000;
}
// Cancel stuck transfers on link loss. A fresh cycle always checks server
// state before sending again, even when an acknowledgment was interrupted.
let connection=new AbortController();
export function interruptTransfers() {
  connection.abort();
  connection=new AbortController();
}
export class Isolated extends Error {}
export class Revoked extends Error {}
class Unauthorized extends Error {}
export class ClaimPending extends Error {}
async function request(origin:string,token:string,path:string,body?:Blob) {
  check(/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token),'Enter the complete one-use relay ticket.');
  let r:Response;
  try {
    r=await fetch(relayOrigin(origin)+'/v1/'+path,{method:body?'POST':'GET',body,
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
      headers:{Authorization:'Bearer '+token},signal:AbortSignal.any([
        connection.signal,AbortSignal.timeout(transferTimeout(path,body?.size)),
      ])});
  } catch { throw Error('Relay unavailable. Local changes will retry automatically.'); }
  if (r.status===410 && r.headers.get('X-SoleDesk-Device')==='replaced') throw new Revoked('Cloud device access revoked.');
  if (r.status===401) throw new Unauthorized(path==='preview' || path==='claim' ?
    'Ticket expired or already used.' : 'Check relay authorization. Local changes retained.');
  if (r.status===423) throw new Isolated('Server recovered. Pause trading and ask the owner to reconnect this register.');
  if (r.status===409) throw Error('Cloud revision changed. Recheck the registered device.');
  if (r.status===404 && path.startsWith('mail/')) throw Error('Waiting for the other register’s first upload.');
  check(r.ok,'Check relay permissions and storage ('+r.status+').');
  return r;
}

function revision(r:Response) {
  const raw=r.headers.get('X-Revision'), value=Number(raw);
  check(raw!==null && String(value)===raw && Number.isSafeInteger(value) && value>=0,'Invalid relay revision.');
  return value;
}
async function bytes(r:Response,limit=sizeLimit) {
  const stream=r.body?.getReader();
  check(stream,'Missing cloud file.');
  const chunks:Uint8Array<ArrayBuffer>[]=[];
  let size=0;
  for (;;) {
    const {value,done}=await stream.read();
    if (done) break;
    size+=value.length;
    if (size>limit) { await stream.cancel(); throw Error('Cloud response exceeds the size limit.'); }
    chunks.push(new Uint8Array(value));
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

async function encrypt(key:CryptoKey,label:string,data:unknown) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(label)},key,
    utf8.encode(JSON.stringify(data)));
  const out=new Uint8Array(12+sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed),12);
  return out;
}

async function decrypt<T>(key:CryptoKey,label:string,data:Uint8Array<ArrayBuffer>):Promise<T> {
  try {
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:utf8.encode(label)},
      key,data.slice(12));
    return JSON.parse(text(new Uint8Array(plain)));
  } catch { throw Error('Cloud authentication failed. Keep both copies and check the relay.'); }
}

const capsuleLabel=(code:string)=>'SoleDesk cloud routes v1/'+code;
async function wrap(key:CryptoKey,code:string,secrets:string[]) {
  return btoa(String.fromCharCode(...await encrypt(key,capsuleLabel(code),secrets)));
}
async function unwrap(key:CryptoKey,code:string,capsule:string) {
  return decrypt<string[]>(key,capsuleLabel(code),Uint8Array.from(atob(capsule),c=>c.charCodeAt(0)));
}
async function installKeys(a:CloudArchive,secrets:string[]) {
  check(a.peers.length>0 && a.peers.length===secrets.length && a.peers.length<=64 &&
    new Set(a.peers.map(p=>p.branch)).size===a.peers.length,'Check the branch list.');
  return Promise.all(a.peers.map(async(p,i)=>({...p,key:await crypto.subtle.importKey('raw',
    Uint8Array.from(atob(secrets[i]),c=>c.charCodeAt(0)),'AES-GCM',false,['encrypt','decrypt'])})));
}

// Derive separate cloud channel keys on the original paired devices. Only the
// protected recovery capsule travels in backups. Device credentials never do.
async function channelSecret(identity:Identity,other:string) {
  const publicKey=await crypto.subtle.importKey('raw',Uint8Array.from(atob(other),c=>c.charCodeAt(0)),
    {name:'ECDH',namedCurve:'P-256'},false,[]);
  const shared=await crypto.subtle.deriveKey({name:'ECDH',public:publicKey},identity.privateKey,
    {name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
  const context='SoleDesk cloud channel v1/'+[identity.code,other].sort().join('/');
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC',shared,utf8.encode(context)))));
}

export async function rotateCapsule(store:StoredRegister,key:CryptoKey) {
  const links=store.links;
  if (!links?.cloud) return;
  const secrets=await unwrap(store.protection!.key,links.code,links.cloud.capsule);
  return {...links,cloud:{...links.cloud,capsule:await wrap(key,links.code,secrets)}};
}

function archive(links:Links):CloudArchive {
  return {code:links.code,capsule:links.cloud!.capsule,peers:links.peers.map(({key,...rest})=>rest)};
}

export async function prepareCloud(store:StoredRegister,identity:Identity,url:string,ticket:string):Promise<Links> {
  const {links,protection,snapshot}=store;
  check(protection && links && !links.cloud && links.code===identity.code && snapshot.settings.network,
    'Set up a recovery key and pair the registers first.');
  check(!snapshot.shifts.some(s=>s.status==='OPEN') && !snapshot.heldSales.length,'Close shifts and finish all baskets.');
  const origin=relayOrigin(url), id=await registerId(links.code);
  check(idOf(ticket)===id,'This ticket belongs to another register.');
  const r=await request(origin,ticket,'preview');
  check(r.status===204 && !revision(r),'Use a new register ticket. Recover existing data on an empty device.');
  const secrets=await Promise.all(links.peers.map(p=>channelSecret(identity,p.code)));
  const capsule=await wrap(protection.key,links.code,secrets);
  const peers=await installKeys({...links,capsule},secrets);
  const next={code:links.code,peers,cloud:{origin,capsule,pending:ticket,access:access(id)}};
  // Detect a corrupt local ledger or oversized initial copy before switching transports.
  await bundle({...store,links:next},0);
  return next;
}

// Commit the proposed credential locally first. A lost response or a crash
// after claim can be retried with that exact credential, never a second writer.
export async function claim(links:Links):Promise<Links> {
  const c=links.cloud!;
  if (!c.pending) return links;
  try { await request(c.origin,c.access,'state'); }
  catch(e) {
    if (!(e instanceof Unauthorized)) throw e;
    await request(c.origin,c.pending,'claim',new Blob([c.access.split('.')[1]]));
    await request(c.origin,c.access,'state');
  }
  const {pending,...cloud}=c;
  return {...links,cloud};
}

export async function resumeClaim(store:StoredRegister) {
  if (!store.links?.cloud?.pending) return store;
  const links=await claim(store.links);
  return commitSnapshot(store,store.snapshot,{links});
}

export async function cloudPreview(url:string,ticket:string,code:string) {
  const origin=relayOrigin(url);
  const r=await request(origin,ticket,'preview');
  check(r.status===200,'Use a replacement ticket for a register with an uploaded backup.');
  const data=await bytes(r);
  const backup=await previewRecovery(data,code);
  const a=backup.archive;
  check(a && backup.revision===revision(r) && await registerId(a.code)===idOf(ticket) && backup.data.settings.network,
    'The backup does not match this register and revision.');
  return {backup,checksum:await hash(data)};
}

export async function recoverCloud(url:string,ticket:string,code:string,expected:string,name:string,pin:string) {
  const {backup,checksum}=await cloudPreview(url,ticket,code);
  check(checksum===expected,'The cloud copy changed. Review it again.');
  const a=backup.archive!;
  const {settings}=await createShop(backup.data.settings.storeName,name,pin);
  settings.operators[0].assignedStoreId=backup.data.settings.activeStoreId;
  const snapshot=materialize(backup,settings);
  const protection=await enroll(code,settings.ownerOperatorId!,backup.shopId);
  protection.resetVerifier=null;
  const peers=await installKeys(a,await unwrap(protection.key,a.code,a.capsule));
  const network=snapshot.settings.network!;
  const here=snapshot.settings.activeStoreId;
  const expectedPeers=here===network.main?network.branches.filter(id=>id!==here):[network.main];
  check(network.branches.includes(here) && peers.length===expectedPeers.length &&
    peers.every(p=>expectedPeers.includes(p.branch)),'Review the recovered branch assignments.');
  const links:Links={code:a.code,peers,cloud:{origin:relayOrigin(url),capsule:a.capsule,
    access:access(idOf(ticket)),pending:ticket}};
  const staged=await commitSnapshot(null,auditRecovery(snapshot,'CLOUD_RESTORED',
    'Restored verified cloud revision '+backup.revision),{links,protection,restoredRevision:backup.revision});
  try { return await resumeClaim(staged); }
  catch { throw new ClaimPending('Backup saved on this device. Reconnect and reopen this profile to finish activation.'); }
}

const route=(from:string,to:string,rev:number)=>'SoleDesk cloud packet v1/'+from+'/'+to+'/'+rev;
async function bundle(store:StoredRegister,base:number) {
  const links=store.links!, c=links.cloud!, from=idOf(c.access);
  const backup=await seal(store,archive(links));
  const files=[{to:from,data:backup}];
  for (const peer of links.peers) {
    const to=await registerId(peer.code);
    const data=await encrypt(peer.key,route(from,to,store.revision),branchPacket(store.snapshot,peer.branch));
    files.push({to,data});
  }
  const parts=files.map(f=>({to:f.to,size:f.data.length}));
  const meta=utf8.encode(JSON.stringify({revision:store.revision,base,parts}));
  const header=new Uint8Array(4);
  new DataView(header.buffer).setUint32(0,meta.length);
  const body=new Blob([header,meta,...files.map(f=>f.data)]);
  check(parts.every(p=>p.size<=sizeLimit) && body.size<=2*sizeLimit,'Cloud upload too large. Check with the owner.');
  return {body,checksum:await hash(backup)};
}

export async function publishCloud(store:StoredRegister,base:number) {
  const c=store.links!.cloud!;
  check(!c.retired && !c.pending && base<store.revision,'Cloud upload needs an active, newer register.');
  const {body,checksum}=await bundle(store,base);
  const r=await request(c.origin,c.access,'push',body);
  check(r.headers.get('X-Checksum')===checksum,'Cloud backup readback mismatch. Retain the local copy.');
}

export async function cloudState(c:Cloud) {
  const r=await request(c.origin,c.access,'state');
  return {revision:revision(r),saved:r.headers.get('X-Saved') ?? ''};
}

const unchanged=new WeakMap<Peer,number>();
export async function receiveCloud(links:Links,peer:Peer,review=false) {
  const c=links.cloud!, sender=await registerId(peer.code);
  const seen=review?0:unchanged.get(peer) ?? peer.seen;
  const r=await request(c.origin,c.access,'mail/'+sender+'/'+seen);
  const rev=revision(r);
  check(rev>=peer.seen && rev>=seen,'Relay has an older copy. Check the source register.');
  if (r.status===204) { check(rev===seen,'Check cloud delivery.'); return; }
  const packet=await decrypt<Packet>(peer.key,route(sender,idOf(c.access),rev),await bytes(r));
  check(packet.from===peer.branch && packet.version===1,'Wrong cloud sender.');
  const digest=await hash(utf8.encode(JSON.stringify(packet)));
  if (!review && peer.digest===digest) { unchanged.set(peer,rev); return; }
  check(rev>peer.seen,'Conflicting copies of the same revision. Keep both records.');
  return {packet,digest,rev};
}

type Delivery=NonNullable<Awaited<ReturnType<typeof receiveCloud>>>;
function merged(store:StoredRegister,peer:Peer,message:Delivery) {
  const snapshot=mergeBranch(store.snapshot,message.packet);
  const {hold,...rest}=peer;
  const next={...rest,seen:message.rev,digest:message.digest,received:new Date().toISOString()};
  return {snapshot,links:{...store.links!,peers:store.links!.peers.map(p=>p===peer?next:p)}};
}

async function apply(writer:RegisterWriter,start:StoredRegister,ready:()=>boolean,
  result:ReturnType<typeof merged>) {
  check(!writer.unsaved && start===writer.current && ready(),'Register changed. Retry between baskets.');
  await writer.transact(prev=>{
    check(prev===start.snapshot && ready(),'Register changed. Retry between baskets.');
    return result.snapshot;
  },{links:result.links});
}

export interface Review {
  localRevision:number; stockBefore:number; stockAfter:number; pointsDelta:number;
  branch:string; revision:number; digest:string; sales:number; returns:number; slips:number; newCustomers:number;
}

// The owner sees a validated, cumulative replacement. Re-read the exact
// revision on approval. A held document can never be force-posted or skipped.
export async function reviewConflict(writer:RegisterWriter,branch:string,ready:()=>boolean,approval?:Review) {
  const start=writer.current, links=start.links!;
  const peer=links.peers.find(p=>p.branch===branch);
  check(peer?.hold && links.cloud && ready(),'Choose a held cloud delivery between baskets.');
  const msg=await receiveCloud(links,peer,true);
  check(msg && msg.rev>peer.hold.revision,'Waiting for a corrected upload from this branch.');
  const {snapshot,links:updated}=merged(start,peer,msg);
  const stock=(s:StoredRegister['snapshot'])=>s.variants.reduce((n,v)=>n+(v.branchStock?.[branch] ?? 0),0);
  const points=(s:StoredRegister['snapshot'])=>s.customers.reduce((n,c)=>n+c.loyaltyPoints-(c.pointsDebt ?? 0),0);
  const result:Review={branch,revision:msg.rev,digest:msg.digest,localRevision:start.revision,
    stockBefore:stock(start.snapshot),stockAfter:stock(snapshot),pointsDelta:points(snapshot)-points(start.snapshot),
    sales:snapshot.sales.length-start.snapshot.sales.length,returns:snapshot.exchanges.length-start.snapshot.exchanges.length,
    slips:(snapshot.stockTransfers?.length ?? 0)-(start.snapshot.stockTransfers?.length ?? 0),
    newCustomers:snapshot.customers.length-start.snapshot.customers.length};
  if (approval) {
    check(JSON.stringify(result)===JSON.stringify(approval),'Delivery changed. Review the latest copy.');
    await apply(writer,start,ready,{links:updated,snapshot:auditRecovery(snapshot,'CLOUD_RESOLVED',
      branch+' · held '+peer.hold.revision+' · accepted '+msg.rev)});
  }
  return result;
}

export async function syncCloud(writer:RegisterWriter,ready:()=>boolean) {
  const errors:string[]=[];
  const initial=writer.current;
  check(initial.links?.cloud && !initial.links.cloud.retired && !writer.revoked,'Device replaced. Keep this profile.');
  if (initial.links.cloud.pending) {
    const links=await claim(initial.links);
    await apply(writer,initial,ready,{links,snapshot:initial.snapshot});
  }
  const c=writer.current.links!.cloud!;
  let state=await cloudState(c);
  check(state.revision<=writer.current.revision,'Cloud has newer data. Review the active device before syncing.');
  for (const {branch} of writer.current.links!.peers) {
    if (!ready() || writer.unsaved) break;
    const start=writer.current, links=start.links!;
    const peer=links.peers.find(p=>p.branch===branch)!;
    const name=start.snapshot.settings.stores.find(s=>s.id===branch)?.name ?? branch;
    if (peer.hold) { errors.push(name+' · Review held delivery.'); continue; }
    try {
      const msg=await receiveCloud(links,peer);
      if (!msg) continue;
      let next:ReturnType<typeof merged>;
      try { next=merged(start,peer,msg); }
      catch(e) {
        const reason=e instanceof BranchError?e.message:'Invalid business records.';
        const hold={revision:msg.rev,digest:msg.digest,reason,at:new Date().toISOString()};
        await apply(writer,start,ready,{snapshot:auditRecovery(start.snapshot,'CLOUD_HELD',name+' · '+msg.rev+' · '+reason),
          links:{...links,peers:links.peers.map(p=>p===peer?{...peer,hold}:p)}});
        errors.push(name+' · '+reason);
        continue;
      }
      await apply(writer,start,ready,next);
    } catch(e) {
      if (e instanceof Revoked) throw e;
      errors.push(name+' · '+(e instanceof Error?e.message:'Retry when the register is idle.'));
    }
  }
  // A held peer must not stop the register's own backup or other branches.
  const store=writer.current;
  if (ready() && !writer.unsaved && store.revision>state.revision) {
    await publishCloud(store,state.revision);
    state=await cloudState(c);
    check(state.revision===store.revision,'Check the latest uploaded backup.');
  }
  return {errors,state};
}

// A disaster restore never grants the old credential access. Stage a fresh
// one-use claim on this same register while keeping all local documents.
export async function reconnectCloud(store:StoredRegister,ticket:string):Promise<Links> {
  const links=store.links, c=links?.cloud;
  check(c && links && !c.pending && !c.retired && idOf(ticket)===await registerId(links.code),
    'Use a reconnection ticket for this register.');
  let isolated=false;
  try { await cloudState(c); } catch(e) { if (!(e instanceof Isolated)) throw e; isolated=true; }
  check(isolated,'Only a register isolated by a server restore can reconnect.');
  const r=await request(c.origin,ticket,'reconnect');
  check(revision(r)<=store.revision,'The restored server has newer data. Keep both copies for review.');
  return {...links,cloud:{...c,pending:ticket,access:access(idOf(ticket))}};
}

export async function reportHealth(store:StoredRegister,paused:boolean) {
  const links=store.links!,c=links.cloud!;
  const report={local:store.revision,holds:links.peers.filter(p=>p.hold).length,paused};
  await request(c.origin,c.access,'contact',new Blob([JSON.stringify(report)]));
}

interface Device {
  id:string; revision:number; saved:string|null; active:number;
  checked:string|null; local:number|null; holds:number|null; paused:number|null;
}
interface Health {
  devices:Device[]; at:string; interval:number;
  vault:{verified:string|null; failed:string|null};
}
const date=(value:unknown)=>typeof value==='string' && Number.isFinite(Date.parse(value));
const count=(value:number|null)=>value!==null && Number.isSafeInteger(value) && value>=0;
export async function readHealth(store:StoredRegister) {
  const {links,snapshot:{settings}}=store;
  const c=links?.cloud;
  check(links && c && !c.pending && !c.retired && settings.network?.main===settings.activeStoreId &&
    settings.ownerOperatorId && settings.ownerOperatorId===settings.activeOperatorId,'Use the main register owner account.');
  const r=await request(c.origin,c.access,'health');
  const h:Health=JSON.parse(text(await bytes(r,128*1024)));
  check(date(h.at) && Array.isArray(h.devices) && h.vault && Number.isInteger(h.interval) && h.interval>=5 &&
    h.interval<=1440 && [h.vault.verified,h.vault.failed].every(v=>v===null || date(v)) &&
    h.devices.every(d=>count(d.revision) && (d.revision===0?d.saved===null:date(d.saved)) &&
      (d.active===1 || d.active===0) && (d.checked===null || (date(d.checked) && count(d.local) &&
      count(d.holds) && (d.paused===0 || d.paused===1)))),'Check the server health report.');
  const expected=[{code:links.code,branch:settings.activeStoreId},...links.peers];
  const rows=await Promise.all(expected.map(async p=>{
    const id=await registerId(p.code);
    const d=h.devices.find(d=>d.id===id);
    const status=!d?'Unregistered':!d.active?'Activation required':!d.checked?'No check-in':
      Date.parse(h.at)-Date.parse(d.checked)>120000?'Check-in overdue':
      d.holds?'Delivery held':d.paused?'Sync paused':!d.revision?'Waiting for upload':
      d.local!>d.revision?'Upload pending':d.local!==d.revision?'Review revisions':'Up to date';
    return {branch:p.branch,status,checked:d?.checked,saved:d?.saved,revision:d?.revision,local:d?.local,holds:d?.holds};
  }));
  const {verified,failed}=h.vault;
  const elapsed=Date.parse(h.at)-Date.parse(verified ?? '');
  const backup=failed?'Backup failed':!verified?'No verified backup':elapsed<0?'Check server clock':
    elapsed>(h.interval+5)*60000?'Backup overdue':'Backup verified';
  return {rows,at:h.at,verified,backup};
}
