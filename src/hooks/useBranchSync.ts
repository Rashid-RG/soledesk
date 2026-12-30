import { useEffect, useRef, useState } from 'react';
import type { StoreSettings } from '../types/pos';
import { check } from '../domain/transfers';
import { branchIdentity, recordRevocation } from '../storage/idbStore';
import { message, prepareLink, syncBranches, type Links } from '../storage/branchSync';
import type { RegisterWriter } from '../storage/registerWriter';
import { auditRecovery } from '../storage/backup';
import { cloudState, prepareCloud, registerId, reviewConflict, Revoked, syncCloud, type Review } from '../storage/cloud';

export function useBranchSync(writer:RegisterWriter, paused:boolean, authorize:(pin:string)=>Promise<StoreSettings>) {
  const [status,setStatus]=useState({busy:false,error:'',last:'',revision:0,saved:''});
  const [id,setId]=useState('');
  const running=useRef(false);
  const blocked=useRef(paused);
  blocked.current=paused;
  const links=writer.current.links;
  const active=!!links;
  const ready=()=>!writer.revoked && !blocked.current && !writer.current.snapshot.heldSales.some(h=>h.checkout);
  useEffect(()=>{ if (links) void registerId(links.code).then(setId); },[links?.code]);

  async function revoke() {
    writer.retire();
    setStatus(s=>({...s,busy:false,error:'Device replaced.'}));
    try { await recordRevocation(writer.current.links!.code); }
    catch { /* Still block every write in this session. */ }
  }
  async function run() {
    if (running.current || !writer.current.links || writer.revoked) return;
    if (!ready()) {
      setStatus(s=>({...s,error:'Finish the current basket to sync. The register will retry automatically.'}));
      return;
    }
    running.current=true;
    setStatus(s=>({...s,busy:true}));
    try {
      const {errors,state}=writer.current.links.cloud ? await syncCloud(writer,ready) :
        {errors:await syncBranches(writer,ready),state:{revision:0,saved:''}};
      setStatus(s=>({...state,busy:false,error:errors.join(' '),last:errors.length?s.last:new Date().toISOString()}));
    } catch(e) {
      if (e instanceof Revoked) await revoke();
      else setStatus(s=>({...s,busy:false,error:message(e)}));
    } finally { running.current=false; }
  }

  useEffect(()=>{
    if (!active) return;
    const tick=()=>{
      if (ready() && !writer.unsaved) { void run(); return; }
      const c=writer.current.links?.cloud;
      // A basket defers merging records, never a revocation check.
      if (c && !c.pending && !writer.revoked && !running.current)
        void cloudState(c).catch(e=>{ if (e instanceof Revoked) void revoke(); });
    };
    const timer=window.setInterval(tick,30000);
    const first=window.setTimeout(tick,2000);
    window.addEventListener('online',tick);
    return ()=>{clearTimeout(first);clearInterval(timer);window.removeEventListener('online',tick);};
  },[active,writer]);

  async function exclusive<T>(fn:()=>Promise<T>) {
    check(!running.current && ready() && !writer.unsaved,'Finish the current basket or sync first.');
    running.current=true;
    try { return await fn(); }
    catch(e) { if (e instanceof Revoked) await revoke(); throw e; }
    finally { running.current=false; }
  }

  async function configure(pin:string, directory:FileSystemDirectoryHandle | string, other?:string, branch?:string) {
    await exclusive(async()=>{
      const start=writer.current;
      check(!start.links?.cloud,'This device is already linked to the cloud.');
      const authorized=await authorize(pin);
      const identity=await branchIdentity();
      const next=typeof directory==='string' ?
        {snapshot:start.snapshot,links:await prepareCloud(start,identity,directory,other!.trim())} :
        other!==undefined ? await prepareLink(start,identity,other,directory,branch) :
        {snapshot:start.snapshot,links:start.links && {...start.links,directory}};
      const links:Links|undefined=next.links;
      check(links,'Choose a branch link first.');
      check(ready() && !writer.unsaved && start===writer.current && authorized===start.snapshot.settings,
        'Register changed. Check the register before linking.');
      await writer.transact(prev=>{
        check(prev===start.snapshot && ready(),'The register changed. Try again.');
        if (links.cloud) return auditRecovery(prev,'CLOUD_CONNECTED','Enabled protected cloud delivery');
        return auditRecovery(next.snapshot,other===undefined?'SYNC_FOLDER_CHANGED':'BRANCH_LINKED',
          other===undefined?'Changed the shared folder':'Linked '+(branch ?? next.snapshot.settings.activeStoreId));
      },{links});
    });
    await run();
  }

  async function review(branch:string,pin:string,approval?:Review) {
    const result=await exclusive(async()=>{
      const start=writer.current;
      const settings=await authorize(pin);
      return reviewConflict(writer,branch,()=>ready() && writer.current===start && start.snapshot.settings===settings,approval);
    });
    if (approval) await run();
    return result;
  }

  return {status,configure,run,review,folder:links?.directory?.name,id,
    cloud:links?.cloud?.origin,pending:!!links?.cloud?.pending,localRevision:writer.current.revision,
    peers:links?.peers.map(({branch,received,seen,hold})=>({branch,received,seen,hold})) ?? []};
}
