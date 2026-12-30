import { useEffect, useRef, useState } from 'react';
import type { StoreSettings } from '../types/pos';
import { check } from '../domain/transfers';
import { branchIdentity } from '../storage/idbStore';
import { message, prepareLink, syncBranches } from '../storage/branchSync';
import type { RegisterWriter } from '../storage/registerWriter';
import { auditRecovery } from '../storage/backup';

export function useBranchSync(writer:RegisterWriter, paused:boolean, authorize:(pin:string)=>Promise<StoreSettings>) {
  const [status,setStatus]=useState({busy:false,error:'',last:''});
  const running=useRef(false);
  const blocked=useRef(paused);
  blocked.current=paused;
  const active=!!writer.current.links;
  const ready=()=>!blocked.current && !writer.current.snapshot.heldSales.some(h=>h.checkout);

  async function run() {
    if (running.current || !writer.current.links) return;
    if (!ready()) {
      setStatus(s=>({...s,error:'Finish the current basket to sync. The register will retry automatically.'}));
      return;
    }
    running.current=true;
    setStatus(s=>({...s,busy:true}));
    try {
      const errors=await syncBranches(writer,ready);
      setStatus(s=>({busy:false,error:errors.join(' '),last:errors.length?s.last:new Date().toISOString()}));
    } catch(e) {
      setStatus(s=>({...s,busy:false,error:message(e)}));
    } finally { running.current=false; }
  }

  useEffect(()=>{
    if (!active) return;
    const tick=()=>{ if (ready() && !writer.unsaved) void run(); };
    const timer=window.setInterval(tick,30000);
    const first=window.setTimeout(tick,2000);
    window.addEventListener('online',tick);
    return ()=>{clearTimeout(first);clearInterval(timer);window.removeEventListener('online',tick);};
  },[active,writer]);

  async function configure(pin:string, directory:FileSystemDirectoryHandle, other?:string, branch?:string) {
    check(!running.current && ready() && !writer.unsaved,'Finish the current basket or sync first.');
    running.current=true;
    try {
      const start=writer.current;
      const authorized=await authorize(pin);
      const identity=await branchIdentity();
      const next=other!==undefined ? await prepareLink(start,identity,other,directory,branch) :
        {snapshot:start.snapshot,links:start.links && {...start.links,directory}};
      const links=next.links;
      check(links,'Choose a branch link first.');
      check(ready() && !writer.unsaved && start===writer.current && authorized===start.snapshot.settings,
        'Register changed. Check the register before linking.');
      await writer.transact(prev=>{
        check(prev===start.snapshot && ready(),'The register changed. Try again.');
        return auditRecovery(next.snapshot,other===undefined?'SYNC_FOLDER_CHANGED':'BRANCH_LINKED',
          other===undefined?'Changed the shared folder':'Linked '+(branch ?? next.snapshot.settings.activeStoreId));
      },{links});
    } finally { running.current=false; }
    await run();
  }

  const links=writer.current.links;
  return {status,configure,run,folder:links?.directory.name,
    peers:links?.peers.map(({branch,received,seen})=>({branch,received,seen})) ?? []};
}
