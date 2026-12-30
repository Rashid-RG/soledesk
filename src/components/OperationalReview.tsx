import React,{useEffect,useMemo,useState} from 'react';
import {usePOS} from '../context/POSContext';
import {auditSnapshot} from '../storage/backup';
import {auditTrading,recoveryReminders} from '../domain/readiness';

export const localTime=(value:string)=>new Date(value).toLocaleString('en-GB',{
  timeZone:'Asia/Colombo',dateStyle:'medium',timeStyle:'short',
});

export function RecoveryAlerts() {
  const {backup}=usePOS();
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const id=setInterval(()=>setNow(Date.now()),60000);
    return ()=>clearInterval(id);
  },[]);
  const warnings=recoveryReminders(backup.configured,backup.status,backup.checkedAt,now);
  return warnings.length ? <div role="status" className="p-3 bg-amber-50 rounded-lg text-amber-950">
    <strong>Backup and recovery</strong>
    {warnings.map(w=><p key={w}>{w}</p>)}
  </div> : <p className="text-teal-800">Folder backup and key check are current.</p>;
}

export function OperationalReview() {
  const {db,activeOperator}=usePOS();
  const issues=useMemo(()=>{
    try {
      auditSnapshot(db);
      return auditTrading(db);
    } catch {
      return ['Check receipts, journal entries, customer balances and branch stock. Keep previous backup files and investigate before restoring.'];
    }
  },[db]);
  if (activeOperator.id!==db.settings.ownerOperatorId) return null;
  const records=db.auditLogs.filter(a=>a.approval);
  return <section className="p-4 rounded-xl border border-slate-200 bg-white space-y-3 text-sm break-words">
    <h2 className="font-semibold text-base">Counter safety</h2>
    <RecoveryAlerts/>
    {issues.length ? <div role="alert" className="text-red-800">{issues.map(i=><p key={i}>{i}</p>)}</div> :
      <p>Local checks passed for receipts, returns, journal entries and footwear stock.</p>}
    <details>
      <summary className="cursor-pointer font-semibold">Transaction approvals · {records.length}</summary>
      <p className="text-slate-600">Latest 20 on this counter · Sri Lanka time · All local branches</p>
      {records.slice(0,20).map(a=><div key={a.id} className="border-t py-2">
        <p>{localTime(a.createdAt)} · {db.settings.stores.find(s=>s.id===a.approval!.storeId)?.name ?? a.approval!.storeId}</p>
        <p>{a.operatorName} · Approved by {a.approval!.managerName}</p>
        <p>{a.approval!.reason}</p>
      </div>)}
    </details>
  </section>;
}
