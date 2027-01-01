import React,{useState} from 'react';
import {usePOS} from '../context/POSContext';
import {DeviceTrial} from './DeviceTrial';
import {field,primary} from './Recovery';
import {localTime} from './OperationalReview';
import {recoveryReminders} from '../domain/readiness';
import type {Drill} from '../domain/trialReview';
import {ShiftTrial} from './ShiftTrial';

type Tab='app'|'staff'|'tax'|'branches'|'license';

function RecoveryDrill({result,setResult}:{result?:Drill;setResult:(result?:Drill)=>void}) {
  const {backup}=usePOS();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [file,setFile]=useState<File>();
  const [key,setKey]=useState('');
  async function run() {
    if (busy || !file || !key) return;
    setBusy(true);setKey('');setError('');setResult(undefined);
    try {setResult(await backup.rehearse(file,key));}
    catch (e) {setError(e instanceof Error ? e.message : 'Could not open this file. Keep the original.');}
    finally {setBusy(false);}
  }
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
    <h2 className="font-semibold text-lg">Emergency recovery drill</h2>
    <p>Use an encrypted copy from your backup drive or off-site folder. SoleDesk rebuilds it in memory and checks the recorded totals. The working register and undo copy stay unchanged.</p>
    {!backup.configured ? <p className="text-amber-800">Set up a recovery key first.</p> :
      <fieldset disabled={busy} className="space-y-3 min-w-0">
        <label className="block">Trial backup file
          <input className={field} type="file" accept=".soledesk" onChange={e=>{
            setFile(e.target.files?.[0]);setResult(undefined);setKey('');setError('');
          }}/>
        </label>
        <label className="block">Key for this backup
          <input className={field} type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/>
        </label>
        <button className={primary} disabled={!file || !key} onClick={run}>{busy?'Checking file…':'Rehearse recovery'}</button>
      </fieldset>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {result && <div role="status" className="rounded-xl bg-teal-50 p-3 space-y-1">
      <strong>File rebuilt in memory · Totals verified</strong>
      <p>{localTime(result.savedAt)} SL time · File revision {result.revision} · Counter revision at check {result.current}</p>
      <p>{result.invoices} invoices · {result.units} units · {result.customers} customers</p>
      {result.current !== backup.revision ?
        <p className="text-amber-900">The counter changed after this check. Run the drill again.</p> :
        result.differences.length ?
          <div className="text-amber-950">
            <strong>Review differences before recovery</strong>
            <p>{result.differences.join(' · ')}</p>
            <p>Keep both copies. Check later transactions and unsent branch changes with the owner.</p>
          </div> :
          <p>Business records match this counter.</p>}
      {!result.branch && <p className="text-red-800">This file is for another branch.</p>}
      {result.revision!==result.current && <p className="text-amber-900">Revisions differ. Reconcile intervening invoices before any real recovery.</p>}
      {result.pending && <p className="text-red-800">Unfinished payment found. Check payment records before collecting again.</p>}
      {result.linked && <p>Coordinate linked device replacement with the main branch.</p>}
    </div>}
    <details><summary className="font-semibold cursor-pointer">If the counter is lost or fails</summary>
      <ol className="list-decimal pl-5 space-y-2 mt-2">
        <li>Pause billing on the old counter. Preserve its profile, unsent sales and backup files.</li>
        <li>On an empty replacement, choose Recover an existing shop. For linked branches use coordinated cloud recovery. Never create a duplicate shop.</li>
        <li>Confirm the branch, last invoice, unsettled payments, stock and customer balances. Replace the license and retire the old counter before resuming.</li>
      </ol>
    </details>
  </section>;
}

export function TrialPanel({go}:{go:(tab:Tab)=>void}) {
  const {db,backup,licensing}=usePOS();
  const [result,setResult]=useState<Drill>();
  const s=db.settings;
  const warnings=recoveryReminders(backup.configured,backup.status,backup.checkedAt);
  const items:[Tab,string,string][]=[
    ['branches','Shop and branch',s.storeName],
    ['tax','Pricing and paper',s.currencyCode+' · '+s.timezone+' · '+s.primarySizeScale.replace('_',' ')+' · '+s.receiptWidth],
    ['staff','Staff access',s.operators.length>1?s.operators.length+' staff profiles':'Owner only · Add staff if needed'],
    ['app','Backups',warnings[0] ?? 'Folder and key checks current'],
    ['license','Counter license',licensing.status.label],
  ];
  return <div className="grid lg:grid-cols-2 gap-4 text-sm items-start">
    <div className="space-y-4 min-w-0">
      <section className="p-4 rounded-xl bg-white border border-slate-200">
        <h2 className="font-semibold text-lg">Prepare this counter</h2>
        <p className="mb-3">Use TEST records only. Review each setting before your first shift.</p>
        {items.map(([tab,title,value])=><button key={tab} className="flex w-full items-center gap-3 text-left border-t py-3" onClick={()=>go(tab)}>
          <span className="grow min-w-0 break-words"><strong>{title}</strong><br/>{value}</span>
          <span className="text-teal-800 font-semibold">Review ›</span>
        </button>)}
      </section>
      <div id="shift-review" tabIndex={-1}><ShiftTrial drill={result}/></div>
      <div id="drill" tabIndex={-1}><RecoveryDrill result={result} setResult={setResult}/></div>
    </div>
    <div id="devices" tabIndex={-1} className="min-w-0"><DeviceTrial shopName={s.shopName?.trim() || s.storeName} paper={s.receiptWidth} label={s.labelPreset}/></div>
  </div>;
}
