import { CloudPanel } from './CloudPanel';
import { useState } from 'react';
import { ArrowLeftRight, Copy, RefreshCw } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { branchIdentity } from '../storage/idbStore';
import { chooseFolder } from '../storage/automaticBackup';
import { message } from '../storage/branchSync';
import { emptyForLink, satellite } from '../domain/branches';
import { formatMoney } from '../domain/posMath';
import { box } from '../domain/stockPlan';

const input='block min-w-0 w-full mt-1 py-2 px-3 rounded-lg bg-white border border-slate-300 text-sm font-normal';
const button='inline-flex items-center justify-center gap-2 min-h-10 px-3 rounded-lg font-semibold border border-slate-200 bg-white text-teal-800 disabled:opacity-50';
const display = (iso:string) => new Date(iso).toLocaleString();

export function BranchPanel() {
  const {db,branchSync,activeStore,pushToast}=usePOS();
  const {status,peers,folder}=branchSync;
  const {stores,network}=db.settings;
  const [setup,setSetup]=useState(false);
  const [code,setCode]=useState('');
  const [other,setOther]=useState('');
  const [pin,setPin]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [target,setTarget]=useState('');
  const remote=satellite(db.settings);
  const available=stores.filter(s=>s.active && s.id!==activeStore.id && !network?.branches.includes(s.id));
  const options=[
    ...(!remote ? available.map(b=>({value:b.id,label:'Link '+b.name+' to this main register'})) : []),
    ...(emptyForLink(db)?[{value:'join',label:'Join as a new outlet'}]:[]),
    ...(network?[{value:'folder',label:'Reconnect the shared folder'}]:[]),
  ];
  const action=options.find(o=>o.value===target)?.value ?? options[0]?.value;
  const submit=async()=>{
    setError(''); setBusy(true);
    try {
      const handle=await chooseFolder();
      await branchSync.configure(pin,handle,action==='folder'?undefined:other,action==='join'?undefined:action);
      setOther(''); setSetup(false); setTarget('');
      pushToast('Branch connection saved. Review the sync status.', 'ok');
    } catch(e) { if ((e as Error).name!=='AbortError') setError(message(e)); }
    finally { setPin(''); setBusy(false); }
  };
  return <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs text-slate-600">
    <header className="flex flex-wrap gap-3 justify-between items-center">
      <div>
        <h2 className="text-base font-semibold text-slate-950 flex gap-2 items-center">
          <ArrowLeftRight className="size-4 text-teal-700"/>Branch sync
        </h2>
        <p>{network ? (remote?'Outlet':'Main register')+' · '+activeStore.code+' · '+(branchSync.cloud?'Cloud':folder) : 'This register works locally.'}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {network && <button className={button} disabled={busy || status.busy} onClick={()=>void branchSync.run()}>
          <RefreshCw className="size-4"/>{status.busy?'Checking…':'Sync now'}
        </button>}
        {!branchSync.cloud && <button className={button} disabled={busy} onClick={async()=>{
          setError(''); setPin('');
          if (!setup) {
            try { setCode((await branchIdentity()).code); }
            catch(e) { setError(message(e)); return; }
          }
          setSetup(!setup);
        }}>{setup?'Close setup':'Connect registers'}</button>}
      </div>
    </header>
    {network && <>
      <p>Checks every 30 seconds between baskets. {status.last ? (branchSync.cloud?'Last cloud check ':'Last folder check ')+display(status.last) : 'Waiting for first check.'} Remote figures reflect the last received data.</p>
      <CloudPanel/>
      {status.error && <p role="alert" className="p-3 text-amber-900 bg-amber-50 rounded-lg">{status.error}</p>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {stores.filter(b=>network.branches.includes(b.id)).map(b=>{
          const peer=peers.find(x=>x.branch===b.id);
          const sales=db.sales.filter(s=>s.storeId===b.id && s.status!=='VOIDED');
          const net=sales.reduce((n,s)=>n+s.grandTotalCents,0)+db.exchanges.filter(e=>e.storeId===b.id).reduce((n,e)=>n+e.netDeltaCents,0);
          const qty=db.variants.reduce((n,v)=>n+(v.branchStock?.[b.id] ?? 0),0);
          const inbound=db.stockTransfers?.filter(t=>t.toStoreId===b.id && t.status==='DISPATCHED').length ?? 0;
          return <div key={b.id} className="p-3 space-y-1 rounded-lg bg-slate-50">
            <b className="text-slate-900">{b.code} · {b.name}</b>
            <div className="text-lg text-teal-800 font-semibold">{formatMoney(net,db.settings.currencySymbol)}</div>
            <p>Lifetime net sales · {sales.length} invoices</p>
            <p>{qty} units on hand · {inbound} inbound slips</p>
            <p>{b.id===activeStore.id?'This register':!peer?'Via main register':peer.received?'Received '+display(peer.received):'Waiting for outlet'}</p>
          </div>;
        })}
      </div>
      <p>Use the main register for catalogue changes, edits to shared profiles, customer credit and point redemption. Each register keeps its own shifts, vouchers, suppliers and expenses.</p>
    </>}
    {setup && !branchSync.cloud && <div className="space-y-3 bg-teal-50 rounded-lg p-4">
      <h3 className="font-semibold text-sm text-teal-950">One selling register per branch</h3>
      <ol className="list-decimal pl-4 space-y-1">
        <li>Add a new, empty branch below on the main register. Finish baskets and close shifts.</li>
        <li>On a fresh outlet, open this panel. Copy its code to the main register and select that branch.</li>
        <li>Copy the main code back to the outlet and join. Both owners choose the same private shared folder. Verify codes directly with the owner.</li>
      </ol>
      <div className="flex items-end gap-2">
        <label className="flex-1 min-w-0 font-semibold">This register code<input className={input} readOnly onFocus={e=>e.target.select()} value={code}/></label>
        <button className={button} onClick={async()=>{
          try { await navigator.clipboard.writeText(code);pushToast('Code copied','ok'); }
          catch { setError('Select and copy the code manually.'); }
        }}><Copy className="size-4"/>Copy</button>
      </div>
      {action ? <>
        <label className="block font-semibold">Connection
          <select className={input} value={action} onChange={e=>setTarget(e.target.value)}>
            {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {action!=='folder' && <>
          <label className="block font-semibold">Other register code
            <input className={input} autoComplete="off" value={other} onChange={e=>setOther(e.target.value)}/>
          </label>
          <p>TEST only. Linking fixes this device to its branch and shares customers, invoices, offers and stock. Back up first. Linked registers cannot restore an older copy independently.</p>
        </>}
        <div className="flex gap-2 flex-wrap items-end">
          <label className="flex-1 min-w-36 font-semibold">Owner PIN for branch sync
            <input type="password" autoComplete="off" inputMode="numeric" value={pin} maxLength={8}
              onChange={e=>setPin(e.target.value)} className={input}/>
          </label>
          <button disabled={busy || status.busy || !pin || (action!=='folder' && !other.trim())}
            className="min-h-10 px-4 rounded-lg bg-teal-700 text-white font-semibold disabled:opacity-50"
            onClick={()=>void submit()}>{action==='folder'?'Choose folder':'Choose folder and link'}</button>
        </div>
      </> : <p>Add another branch to begin. Only a fresh outlet can join an existing shop.</p>}
    </div>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </section>;
}

export function BranchLookup() {
  const {db}=usePOS();
  const [search,setSearch]=useState('');
  const q=search.trim().toLowerCase();
  if (db.settings.stores.length<2) return null;
  const styles=new Map(db.styles.map(s=>[s.id,s.name]));
  const matches=q ? db.variants.filter(v=>[v.sku,v.barcode,styles.get(v.styleId),v.colorway,box(v),v.width]
    .join(' ').toLowerCase().includes(q)).slice(0,20) : [];
  return <div className="p-4 space-y-2 text-xs rounded-xl border border-slate-200 bg-white">
    <label className="font-semibold">Check stock across branches
      <input className={input} value={search} placeholder="SKU, barcode, style or size" onChange={e=>setSearch(e.target.value)}/>
    </label>
    {db.settings.network && <p>Remote quantities are from the last sync. Confirm availability before promising a pair.</p>}
    {q && !matches.length && <p>No matching SKU</p>}
    {matches.map(v=><div className="flex justify-between gap-2 flex-wrap py-2 border-t border-slate-100" key={v.id}>
      <span>{styles.get(v.styleId)} · {v.colorway} · {box(v)} · {v.width} · {v.sku}</span>
      <div className="flex gap-2 flex-wrap">{db.settings.stores.map(b=><b key={b.id} className="text-teal-800">{b.code} {v.branchStock?.[b.id] ?? 0}</b>)}</div>
    </div>)}
  </div>;
}
