import { branchPacket, mergeBranch, startNetwork, type Packet } from '../domain/branches';
import { check } from '../domain/transfers';
import type { POSDatabaseSnapshot as DB } from '../types/pos';
import type { StoredRegister } from './idbStore';
import type { RegisterWriter } from './registerWriter';

export interface Identity { code:string; privateKey:CryptoKey }
export interface Hold { revision:number; digest:string; reason:string; at:string }
export interface Cloud {
  origin:string; access:string; pending?:string; capsule:string; retired?:boolean;
}
export interface Peer {
  hold?:Hold;
  branch:string; code:string; key:CryptoKey; seen:number; digest?:string; received?:string;
}
export interface Links {
  code:string; directory?:FileSystemDirectoryHandle; peers:Peer[]; cloud?:Cloud;
}

const utf8 = new TextEncoder();
const algorithm = {name:'ECDH',namedCurve:'P-256'};
const max = 64*1024*1024;
const hex = (b:ArrayBuffer) => Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const digest = async (s:string) => hex(await crypto.subtle.digest('SHA-256',utf8.encode(s)));

export async function newIdentity():Promise<Identity> {
  const pair = await crypto.subtle.generateKey(algorithm,false,['deriveKey']);
  const data = new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
  return {code:btoa(String.fromCharCode(...data)),privateKey:pair.privateKey};
}

export async function connectKey(identity:Identity, code:string) {
  check(code!==identity.code && /^[A-Za-z0-9+/]{87}=$/.test(code),'Use the other register’s complete code.');
  const publicKey = await crypto.subtle.importKey('raw',Uint8Array.from(atob(code),c=>c.charCodeAt(0)),algorithm,false,[]);
  return crypto.subtle.deriveKey({name:'ECDH',public:publicKey},identity.privateKey,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}

async function channel(links:Links, peer:Peer, outgoing:boolean) {
  const route = 'SoleDesk-branch-v1/'+(outgoing ? links.code+'/'+peer.code : peer.code+'/'+links.code);
  return {name:'SoleDesk-'+(await digest(route)).slice(0,32)+'.solebranch',aad:utf8.encode(route)};
}

async function read(links:Links,peer:Peer,outgoing=false) {
  const {name,aad}=await channel(links,peer,outgoing);
  let handle:FileSystemFileHandle;
  try { handle=await links.directory!.getFileHandle(name); }
  catch (error) { if ((error as Error).name==='NotFoundError') return; throw error; }
  const file=await handle.getFile();
  check(file.size>28 && file.size<=max,'Incomplete or oversized branch file. Wait for the folder to finish syncing.');
  const bytes=await file.arrayBuffer();
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad},peer.key,bytes.slice(12));
  const {revision,packet}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)) as {revision:number;packet:Packet};
  check(Number.isSafeInteger(revision) && revision>0 && packet.version===1,'Invalid branch version.');
  return {revision,packet,digest:await digest(JSON.stringify(packet))};
}

// Only one register writes each direction. Full cumulative files tolerate missed
// intermediate deliveries. Never replace newer evidence after a profile rollback.
export async function publishBranch(store:StoredRegister,peer:Peer) {
  const links=store.links!;
  const previous=await read(links,peer,true);
  const packet=branchPacket(store.snapshot,peer.branch);
  const hash=await digest(JSON.stringify(packet));
  check(!previous || previous.revision<=store.revision,'The folder has newer register data. Check this register.');
  if (previous?.digest===hash) return;
  check(previous?.revision!==store.revision,'Two versions of the same revision. Review this register.');
  const {name,aad}=await channel(links,peer,true);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const plain=utf8.encode(JSON.stringify({revision:store.revision,packet}));
  check(plain.length+28<=max,'Branch file exceeds 64 MiB. Review with the owner.');
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},peer.key,plain);
  const file=await links.directory!.getFileHandle(name,{create:true});
  const stream=await file.createWritable();
  try {
    await stream.write(new Blob([iv,sealed]));
    await stream.close();
  } catch(error) {
    await stream.abort().catch(()=>{});
    throw error;
  }
  const verified=await read(links,peer,true);
  check(verified?.revision===store.revision && verified.digest===hash,'Branch copy could not be verified.');
}

export async function incomingBranch(db:DB,links:Links,peer:Peer,joining=false) {
  const message=await read(links,peer);
  if (!message) {
    check(!joining,'Main register file not found. Check the code and wait for the shared folder.');
    check(!peer.seen,'Missing branch file. Check the shared folder.');
    return;
  }
  const {revision,packet,digest}=message;
  check(revision>=peer.seen,'Older branch file ignored. Wait for the latest copy.');
  if (peer.seen===revision) {
    check(peer.digest===digest,'Conflicting branch copies. Review this register.');
    return;
  }
  check(joining || packet.from===peer.branch,'This packet belongs to a different branch.');
  const snapshot=mergeBranch(db,packet,joining);
  const next={...peer,branch:packet.from,seen:revision,digest,received:new Date().toISOString()};
  return {snapshot,links:{...links,peers:links.peers.map(p=>p===peer ? next : p)}};
}

export async function prepareLink(store:StoredRegister, identity:Identity, other:string,
  directory:FileSystemDirectoryHandle, branch?:string) {
  const code=other.trim();
  const peers=store.links?.peers ?? [];
  check(!peers.some(p=>p.code===code),'This register is already linked.');
  check(!store.links || store.links.code===identity.code,'Check the original register identity.');
  const peer:Peer={branch:branch ?? '',code,key:await connectKey(identity,code),seen:0};
  const links={directory,code:identity.code,peers:[...peers,peer]};
  if (branch) return {snapshot:startNetwork(store.snapshot,branch),links};
  const result=await incomingBranch(store.snapshot,links,peer,true);
  check(result,'Waiting for the main register.');
  return result;
}

export async function syncBranches(writer:RegisterWriter, canApply:()=>boolean) {
  check(!writer.current.links?.cloud,'This register uses cloud sync.');
  const errors:string[]=[];
  const peers=writer.current.links?.peers ?? [];
  for (const {code} of peers) {
    const start=writer.current;
    const links=start.links!;
    const peer=links.peers.find(p=>p.code===code)!;
    const name=start.snapshot.settings.stores.find(s=>s.id===peer.branch)?.code;
    try {
      const next=await incomingBranch(start.snapshot,links,peer);
      if (next) {
        if (!canApply() || writer.unsaved || start!==writer.current) throw Error('Update waiting for an idle register.');
        await writer.transact(prev=>{
          check(prev===start.snapshot && canApply(),'Register changed. Retrying later.');
          return next.snapshot;
        },{links:next.links});
      }
    } catch(e) { errors.push(name+' · '+message(e)); }
  }
  // File I/O never holds the register writer. A sale saved during upload is included next cycle.
  for (const peer of writer.current.links?.peers ?? []) {
    try { await publishBranch(writer.current,peer); }
    catch(e) { errors.push('Publish · '+message(e)); }
  }
  return errors;
}

export function message(e:unknown) {
  return e instanceof DOMException ? 'Check folder access and file integrity. Local records retained.' :
    e instanceof Error ? e.message : 'Review branch data and try again.';
}
