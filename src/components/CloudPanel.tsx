import { BranchHealth, localTime } from './BranchHealth';
import { useState } from 'react';
import { Cloud, ShieldCheck } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type { Review } from '../storage/cloud';

const field='block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-sm mt-1';
const button='rounded-lg border bg-white text-teal-800 border-teal-200 px-3 py-2.5 font-semibold disabled:opacity-50';

export function CloudPanel() {
  const {branchSync:sync,db,backup}=usePOS();
  const [open,setOpen]=useState(false);
  const [url,setUrl]=useState('');
  const [ticket,setTicket]=useState('');
  const [pin,setPin]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [preview,setPreview]=useState<Review>();
  const {status,cloud,id}=sync;
  const holds=sync.peers.filter(p=>p.hold);
  const run=async(task:()=>Promise<void>)=>{
    if (busy) return;
    setBusy(true); setError('');
    try { await task(); }
    catch(e) { setError(e instanceof Error?e.message:'Unable to verify this change.'); }
    finally { setBusy(false); setPin(''); }
  };
  const owner=<label className="block">Owner PIN for cloud sync
    <input type="password" className={field} autoComplete="off" inputMode="numeric" value={pin}
      onChange={e=>setPin(e.target.value)} maxLength={8}/>
  </label>;
  return <section className="rounded-xl p-4 bg-slate-50 border border-slate-200 space-y-3">
    <div className="flex justify-between items-center flex-wrap gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Cloud className="size-4"/>
        {cloud?'Cloud sync':'Cloud sync available'}</h3>
      {!cloud && <button className={button} disabled={busy} onClick={()=>{
        setOpen(!open);setError('');setTicket('');setPin('');
      }}>{open?'Cancel setup':'Set up cloud'}</button>}
    </div>
    {cloud && <div className="space-y-2">
      <p className="break-all">{cloud}</p>
      <div className="flex gap-2 items-center text-sm font-semibold text-teal-900">
        <ShieldCheck className="size-4 shrink-0"/>
        {sync.pending?'Waiting for activation':status.revision?
          'Cloud backup · Revision '+status.revision+' · '+localTime(status.saved)+' (Sri Lanka)':'Waiting for verified upload'}
      </div>
      {status.revision<sync.localRevision && <p className="text-amber-800">Local changes waiting · Revision {sync.localRevision}</p>}
      {!!sync.retryAt && <p>Automatic retry around {localTime(new Date(sync.retryAt).toISOString())} (Sri Lanka).</p>}
      {sync.isolated && <fieldset disabled={busy} className="space-y-2 rounded-lg p-3 bg-amber-50 text-amber-950">
        <h4 className="font-semibold">Reconnect after server recovery</h4>
        <p>Stop trading. Confirm this is the original working register, keep a local backup and check the restored revisions with the owner. This keeps local records and uploads them to the recovered server.</p>
        <label className="block">Reconnection ticket<input type="password" className={field} autoComplete="off"
          value={ticket} onChange={e=>setTicket(e.target.value)}/></label>
        {owner}
        <button className={button} disabled={status.busy || !pin || !ticket.trim()} onClick={()=>void run(async()=>{
          await sync.reconnect(pin,ticket); setTicket('');
        })}>Keep local records and reconnect</button>
      </fieldset>}
      <details><summary className="cursor-pointer font-semibold">Replace this register</summary>
        <p className="mt-2">Finish sales, close shifts and check the latest upload. Stop using this device. Give the relay administrator the register ID below to issue a replacement ticket. On the new device choose Recover your shop and Cloud backup. Keep the recovery key private.</p>
        <p className="font-mono break-all mt-2">{id}</p>
      </details>
    </div>}
    {open && !cloud && <>
      <p>First pair all outlets and finish a folder sync. This switches the paired group to cloud delivery, one register at a time. Keep all registers idle until each shows its first cloud backup. Additional pairing is unavailable in cloud mode.</p>
      <label className="block">Register ID for relay administrator
        <input readOnly value={id} onFocus={e=>e.target.select()} className={field}/>
      </label>
      {!backup.configured ? <p className="text-amber-900">Create and save a recovery key in Windows App &amp; Backups first.</p> :
        <fieldset disabled={busy} className="space-y-3">
          <p>Use your shop’s trusted TEST relay. Each register uploads encrypted business records and a backup. Keep the recovery key separate from your ticket.</p>
          <label className="block">Relay URL<input type="url" className={field} placeholder="https://relay.example.com"
            value={url} onChange={e=>setUrl(e.target.value.trim())}/></label>
          <label className="block">One-use register ticket<input type="password" className={field}
            value={ticket} onChange={e=>setTicket(e.target.value.trim())} autoComplete="off"/></label>
          {owner}
          <button className={button} disabled={status.busy || !ticket || !pin || !url} onClick={()=>void run(async()=>{
            await sync.configure(pin,url,ticket); setTicket(''); setOpen(false);
          })}>{busy?'Verifying…':'Enable cloud sync'}</button>
        </fieldset>}
    </>}
    {!!holds.length && !sync.isolated && <div className="rounded-lg bg-amber-50 text-amber-950 p-3 space-y-3">
      <h3 className="font-bold">Held deliveries · {holds.length}</h3>
      <p>Local records are unchanged. Compare the original documents at the sending branch. After a corrected upload, check the new totals and approve only a matching delivery. Enter your PIN for each step.</p>
      {owner}
      {holds.map(({branch,hold})=><div key={branch} className="border-t border-amber-200 pt-2 space-y-2">
        <p className="font-semibold">{db.settings.stores.find(b=>b.id===branch)?.name} · Revision {hold!.revision}</p>
        <p>{hold!.reason}</p>
        {preview?.branch===branch && <p>Verified revision {preview.revision} adds {preview.sales} invoices, {preview.returns} returns, {preview.slips} transfers and {preview.newCustomers} customers.
          <span className="block font-semibold">Branch stock {preview.stockBefore} → {preview.stockAfter} units · Net point change {preview.pointsDelta}</span>
        </p>}
        <button className={button} disabled={status.busy || busy || !pin} onClick={()=>void run(async()=>{
          const approve=preview?.branch===branch?preview:undefined;
          setPreview(undefined);
          const result=await sync.review(branch,pin,approve);
          if (!approve) setPreview(result);
        })}>{preview?.branch===branch?'Approve verified delivery':'Review latest upload'}</button>
      </div>)}
    </div>}
    <BranchHealth/>
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </section>;
}
