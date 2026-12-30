import { useEffect, useRef, useState } from 'react';
import type { StoreSettings } from '../types/pos';
import { check } from '../domain/transfers';
import { branchIdentity, recordRevocation } from '../storage/idbStore';
import { message, prepareLink, syncBranches, type Links } from '../storage/branchSync';
import type { RegisterWriter } from '../storage/registerWriter';
import { auditRecovery } from '../storage/backup';
import { cloudState, interruptTransfers, Isolated, readHealth, reconnectCloud, reportHealth, prepareCloud, registerId, reviewConflict, Revoked, syncCloud, type Review } from '../storage/cloud';

export function useBranchSync(writer:RegisterWriter, paused:boolean, authorize:(pin:string)=>Promise<StoreSettings>) {
  const [status,setStatus]=useState({busy:false,error:'',last:'',revision:0,saved:''});
  const [id,setId]=useState('');
  const [isolated,setIsolated]=useState(false);
  const [retryAt,setRetryAt]=useState(0);
  const next=useRef(0),failures=useRef(0);
  const running=useRef(false);
  const blocked=useRef(paused);
  blocked.current=paused;
  const links=writer.current.links;
  const active=!!links;
  const ready=()=>writer.availableForSync && !blocked.current && !writer.current.snapshot.heldSales.some(h=>h.checkout);
  useEffect(()=>{ if (links) void registerId(links.code).then(setId); },[links?.code]);

  async function revoke() {
    writer.retire();
    setStatus(s=>({...s,busy:false,error:'Device replaced.'}));
    try { await recordRevocation(writer.current.links!.code); }
    catch { /* Still block every write in this session. */ }
  }
  function schedule(failed:boolean) {
    const delayed=failed && !!writer.current.links?.cloud;
    failures.current=delayed ? Math.min(3,failures.current+1) : 0;
    const delay=delayed ? 30000*2**(failures.current-1)+Math.random()*3000 : 30000;
    next.current=Date.now()+delay;
    setRetryAt(delayed?next.current:0);
  }
  async function heartbeat(paused:boolean) {
    const store=writer.current;
    const cloud=store.links?.cloud;
    if (!cloud || cloud.pending || writer.revoked) return;
    try { await reportHealth(store,paused); }
    catch (e) {
      if (e instanceof Revoked || e instanceof Isolated) throw e;
      // Older relays have no contact endpoint. Still check for replacement.
      if (paused) await cloudState(cloud);
    }
  }
  async function failed(e:unknown) {
    if (e instanceof Revoked) return revoke();
    if (e instanceof Isolated) setIsolated(true);
    schedule(true);
    setStatus(s=>({...s,busy:false,error:message(e)}));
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
      await heartbeat(!ready() || writer.unsaved || errors.length>0);
      schedule(false);
      setStatus(s=>({...state,busy:false,error:errors.join(' '),last:errors.length?s.last:new Date().toISOString()}));
    } catch(e) {
      await failed(e);
    } finally { running.current=false; }
  }

  useEffect(()=>{
    if (!active) return;
    let last=Date.now(),wakeTimer=0,checking=false;
    const verifyAccess=async()=>{
      const c=writer.current.links?.cloud;
      if (!c || c.pending || writer.revoked || checking) return;
      checking=true;
      try { await cloudState(c); }
      catch (e) {
        if (c===writer.current.links?.cloud && e instanceof Revoked) await revoke();
      } finally { checking=false; }
    };
    const tick=()=>{
      const now=Date.now(),gap=now-last;
      last=now;
      if (gap>30000 || gap<0) { wake(); return; }
      if (writer.revoked || now<next.current) return;
      if (running.current) {
        // Long downloads should not delay lost-device checks.
        next.current=now+30000;
        void verifyAccess();
        return;
      }
      if (ready() && !writer.unsaved) { void run(); return; }
      // Defer merges while busy. A sleeping or locked register still has to
      // learn about revocation as soon as it can reach the relay.
      next.current=now+30000;
      if (writer.current.links?.cloud) {
        running.current=true;
        void heartbeat(true).catch(failed).finally(()=>{running.current=false;});
      }
    };
    const wake=()=>{
      last=Date.now();
      next.current=0;
      if (!writer.current.links?.cloud) { tick(); return; }
      clearTimeout(wakeTimer);
      wakeTimer=window.setTimeout(tick,500);
    };
    const visible=()=>{ if (document.visibilityState==='visible') wake(); };
    const show=(e:PageTransitionEvent)=>{ if (e.persisted) wake(); };
    const timer=window.setInterval(tick,5000);
    const first=window.setTimeout(tick,2000);
    window.addEventListener('offline',interruptTransfers);
    window.addEventListener('online',wake);
    window.addEventListener('pageshow',show);
    document.addEventListener('resume',wake);
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      clearTimeout(first);clearTimeout(wakeTimer);clearInterval(timer);
      window.removeEventListener('offline',interruptTransfers);
      window.removeEventListener('online',wake);
      window.removeEventListener('pageshow',show);
      document.removeEventListener('resume',wake);
      document.removeEventListener('visibilitychange',visible);
    };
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

  async function reconnect(pin:string,ticket:string) {
    await exclusive(async()=>{
      const start=writer.current;
      const settings=await authorize(pin);
      const links=await reconnectCloud(start,ticket.trim());
      check(ready() && !writer.unsaved && writer.current===start && settings===start.snapshot.settings,
        'Register changed. Review local records first.');
      await writer.transact(prev=>{
        check(prev===start.snapshot && ready(),'Register changed. Try again.');
        return auditRecovery(prev,'CLOUD_CONNECTED','Reconnected intact register after server recovery');
      },{links});
      setIsolated(false);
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

  return {status,configure,run,review,isolated,reconnect,retryAt,health:()=>readHealth(writer.current),folder:links?.directory?.name,id,
    cloud:links?.cloud?.origin,pending:!!links?.cloud?.pending,localRevision:writer.current.revision,
    peers:links?.peers.map(({branch,received,seen,hold})=>({branch,received,seen,hold})) ?? []};
}
