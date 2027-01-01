import React,{useMemo} from 'react';
import {usePOS} from '../context/POSContext';
import {trialChecks,type Drill} from '../domain/trialReview';
import {appVersion} from '../updates/runtime';

const labels={
  closed:'Latest shift closed · Rs. 3,000 opening',
  invoice:'One completed Rs. 1,000 invoice for one pair',
  tender:'Rs. 400 cash and Rs. 600 training card',
  stock:'One matching deduction in the stock ledger',
  drawer:'Rs. 3,400 counted and expected · No other activity',
  backup:'Matching protected backup at this revision',
};

export function ShiftTrial({drill}:{drill?:Drill}) {
  const {db,backup,activeStore}=usePOS();
  const checks=useMemo(()=>trialChecks(db,backup.revision,drill),[db,backup.revision,drill]);
  const keys=Object.keys(labels) as (keyof typeof labels)[];
  const passed=keys.filter(key=>checks[key]).length;
  const ready=passed===keys.length;
  function save() {
    const report={version:appVersion,scope:'TEST split shift and in-memory recovery only',
      recordedAt:new Date().toISOString(),checks,result:ready?'Practice records match':'Review required',
      hardwareVerified:false,commercialApproval:false};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const a=document.createElement('a');
    a.download='SoleDesk-practice-shift.json';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <section className="trial-review rounded-xl border border-slate-200 bg-white p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Practice shift review</h2>
      <strong className="trial-score">{passed} of {keys.length} matched</strong>
    </div>
    <p>Read-only comparison for {activeStore.code}. A normal trading shift can differ. Never edit a sale to match this exercise.</p>
    <details className="rounded-lg bg-slate-50 p-3">
      <summary className="font-semibold cursor-pointer">Run the exercise in an empty TEST profile</summary>
      <ol className="pl-5 list-decimal space-y-2 mt-3">
        <li>Use a separate, unlinked practice shop. Set up recovery. Add a sample pair priced at Rs. 1,000 after tax. Note its opening stock.</li>
        <li>Open with Rs. 3,000. Sell one pair. Add Rs. 400 cash to a split payment. Use practice money only.</li>
        <li>Sleep and wake the PC when safe. Check that cash appears once. Add Rs. 600 by training card and finish once. Never charge a real card.</li>
        <li>Check the invoice and remaining stock. Close the shift at Rs. 3,400 with no other activity. Save a fresh encrypted backup.</li>
        <li>Run the emergency recovery drill below with that copy. Compare the result here before leaving this tab.</li>
      </ol>
    </details>
    <ul>{keys.map(key=><li key={key} className="flex gap-2 border-b border-slate-100 py-2">
      <b className={checks[key]?'text-teal-800':'text-slate-600'}>{checks[key]?'Match':'Check'}</b>
      <span>{labels[key]}</span>
    </li>)}</ul>
    <p role="status">{ready?'Practice records match. Verify actual sleep and equipment separately.':
      'Review unmatched steps. A backup check expires when the counter changes or you leave this tab.'}</p>
    <button className="stock-button" onClick={save}>Save shift review</button>
    <p className="text-xs text-slate-600">The report includes pass flags, time and app version. Shop and transaction details stay on this counter.</p>
  </section>;
}
