import { useEffect, useRef, useState } from 'react';
import { usePOS } from '../context/POSContext';
import type { readHealth } from '../storage/cloud';

const format=new Intl.DateTimeFormat('en-LK',{timeZone:'Asia/Colombo',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hour12:true});
export const localTime=(value?:string|null)=>value && Number.isFinite(Date.parse(value))?format.format(new Date(value)):'—';

export function BranchHealth() {
  const {branchSync:sync,db:{settings},activeOperator}=usePOS();
  if (!sync.cloud || sync.pending || settings.network?.main!==settings.activeStoreId ||
      !settings.ownerOperatorId || activeOperator.id!==settings.ownerOperatorId) return null;
  return <Report key={sync.id}/>;
}

function Report() {
  const {branchSync:sync,db:{settings}}=usePOS();
  const [report,setReport]=useState<Awaited<ReturnType<typeof readHealth>>>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const running=useRef(false);
  async function refresh() {
    if (running.current || document.visibilityState==='hidden') return;
    running.current=true;
    setBusy(true);
    try { setReport(await sync.health()); setError(false); }
    catch { setReport(undefined); setError(true); }
    finally { running.current=false; setBusy(false); }
  }
  useEffect(()=>{
    void refresh();
    const timer=setInterval(refresh,30000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{ clearInterval(timer); document.removeEventListener('visibilitychange',refresh); };
  },[]);
  return <section aria-label="Branch health" className="rounded-xl bg-white border border-slate-200 p-4 text-sm space-y-3">
    <div className="flex flex-wrap justify-between items-center gap-2">
      <div><h3 className="font-semibold text-slate-950">Branch health</h3>
        <p className="text-xs text-slate-600">Sri Lanka time{report?' · Checked '+localTime(report.at):''}</p>
      </div>
      <button className="font-semibold min-h-11 px-3 rounded-lg text-teal-800 border border-teal-200 disabled:opacity-60"
        onClick={()=>void refresh()} disabled={busy}>Refresh health</button>
    </div>
    {error && <p className="text-amber-900">Health unavailable. Check the connection and ask the relay administrator to enable monitoring for this main register.</p>}
    {report && <>
      <div className={'rounded-lg px-3 py-2 '+(report.backup==='Backup verified'?'bg-teal-50 text-teal-950':'bg-amber-50 text-amber-950')}>
        <strong>Server · {report.backup}</strong>
        <p className="text-xs mt-1">{report.verified?'Last verified archive '+localTime(report.verified):'No archive confirmed yet.'}
          {report.backup!=='Backup verified' && ' Keep local backups and ask the administrator to check server storage.'}</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        {report.rows.map(row=><article key={row.branch} className="border rounded-lg p-3 min-w-0 space-y-1 text-xs text-slate-700">
          <div className="flex justify-between items-baseline flex-wrap gap-1">
            <h4 className="font-semibold text-slate-950 text-sm break-all">{settings.stores.find(b=>b.id===row.branch)?.name ?? row.branch}</h4>
            <span className={'font-semibold '+(row.status==='Up to date'?'text-teal-800':'text-amber-900')}>{row.status}</span>
          </div>
          <p>Last check-in · {localTime(row.checked)}</p>
          <p>Last upload · {localTime(row.saved)}</p>
          <p>Local revision {row.local ?? '—'} · Uploaded {row.revision ?? '—'}</p>
          {!!row.holds && <p className="text-amber-900">{row.holds} held · Review in Branches &amp; Stores.</p>}
        </article>)}
      </div>
      <p className="text-xs text-slate-600">Check-ins over two minutes old are overdue. Compare upload revisions before closing. Other branches may still be waiting to receive them.</p>
    </>}
  </section>;
}
