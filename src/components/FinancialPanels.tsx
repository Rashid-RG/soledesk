import React, {useState} from 'react';
import {Download} from 'lucide-react';
import type {BusinessReport} from '../domain/business';
import type {ShiftSession} from '../types/pos';
import {downloadCsv} from '../domain/csv';
import {formatMoney} from '../domain/posMath';
import {drawerCsv,drawerLines,offsetDate,type Report} from '../domain/financialViews';

type Daily=BusinessReport['daily'][number];

function series(r:BusinessReport) {
  const length=1+(Date.parse(r.to)-Date.parse(r.from))/86400000;
  if(length>31) return r.daily;
  const days=new Map(r.daily.map(d=>[d.date,d]));
  return Array.from({length},(_,i)=>{
    const date=offsetDate(r.from,i);
    return days.get(date) ?? {date,invoices:0,sales:0,revenue:0,gross:0,tax:0,cost:0,expenses:0,profit:r.verified?0:null};
  });
}

export function DailyPanel({r,sym,today,openDay}:{r:BusinessReport;sym:string;today:string;openDay:(day:string)=>void}) {
  const [choice,setChoice]=useState('');
  const days=series(r);
  const last=days.find(d=>d.date===today) ?? r.daily.at(-1) ?? days.at(-1);
  const chosen=days.find(d=>d.date===choice) ?? last;
  const [metric,setMetric]=useState<'revenue'|'profit'|'expenses'>('revenue');
  const data=days.map(d=>d[metric]).filter((v):v is number=>v!==null);
  const high=data.reduce((a,b)=>Math.max(a,b),0);
  const low=data.reduce((a,b)=>Math.min(a,b),0);
  const scale=100/(high-low || 1);
  const baseline=-low*scale;
  const money=(n:number|null)=>n===null?'Unavailable':formatMoney(n,sym);
  const label=(row:Daily)=>row.date+' · '+money(row[metric]);
  const position=chosen?days.indexOf(chosen):0;
  const start=Math.max(0,Math.min(days.length-7,position-3));
  return <section className="book-panel daily-panel">
    <div className="book-heading">
      <h2>Daily performance</h2>
      <div className="view-switch">
        {(['revenue','profit','expenses'] as const).map(m=><button key={m} aria-label={m==='expenses'?'Expense trend':undefined} aria-pressed={metric===m}
          onClick={()=>setMetric(m)}>{m==='revenue'?'Sales':m==='profit'?'Profit':'Expenses'}</button>)}
      </div>
    </div>
    {chosen ? <>
      <div className="book-heading daily-caption">
        <span>{metric==='revenue'?'Sales excluding VAT':metric==='profit'?'Net profit before levies and income tax':'Operating expenses'}</span>
        <small>{Date.parse(r.to)-Date.parse(r.from)<=30*86400000 ? '' : 'Active days · '}Select a bar for details</small>
      </div>
      {days.length>7 && <select aria-label="Inspect day" className="stock-input w-full" value={chosen.date} onChange={e=>setChoice(e.target.value)}>
        {days.map(d=><option key={d.date} value={d.date}>{label(d)}</option>)}
      </select>}
      <div className="day-bars" aria-label="Daily amounts">
        {days.slice(start,start+7).map(d=>{
          const n=d[metric];
          return <button key={d.date} type="button" aria-pressed={d===chosen} aria-label={label(d)} title={label(d)}
            onClick={()=>setChoice(d.date)}>
            <span className="day-track">
              <i style={{bottom:baseline+'%'}}/>
              {n===null?<b>?</b>:n!==0 && <span className={n<0?'negative':''} style={{bottom:(baseline+Math.min(n,0)*scale)+'%',height:Math.abs(n)*scale+'%'}}/>}
            </span>
            <small>{d.date===today?'Today':d.date.slice(8)+' '+new Date(d.date).toLocaleString('en-GB',{month:'short',timeZone:'UTC'})}</small>
          </button>;
        })}
      </div>
      <div className="book-heading day-controls">
        <button disabled={position===0} onClick={()=>setChoice(days[position-1].date)}>Earlier</button>
        <button onClick={()=>openDay(chosen.date)} disabled={r.from===r.to}>{chosen.date}{r.from!==r.to?' · View day':''}</button>
        <button disabled={position===days.length-1} onClick={()=>setChoice(days[position+1].date)}>Later</button>
      </div>
      <div className="daily-values" aria-live="polite">
        <span>Sales excl. VAT<b>{money(chosen.revenue)}</b></span>
        <span>Expenses<b>{money(chosen.expenses)}</b></span>
        <span>Net profit<b>{money(chosen.profit)}</b></span>
      </div>
    </>:<p>No sales or operating expenses in this period.</p>}
  </section>;
}

export function DrawerPanel({shift,report,sym,currency,clock}:{shift:ShiftSession;report:Report;sym:string;currency:string;clock:Intl.DateTimeFormat}) {
  const {rows,check}=drawerLines(shift,report);
  return <section className="book-panel">
    <div className="book-heading">
      <h2>{shift.status==='OPEN'?'Live drawer':'Z-report'} · {shift.storeName || shift.storeId}</h2>
      <button className="stock-button" onClick={()=>downloadCsv('SoleDesk-drawer-'+shift.id+'.csv',drawerCsv(shift,report,currency))}>
        <Download size={15}/> Drawer CSV
      </button>
    </div>
    <p className="book-caption">{shift.operatorName} · Opened {clock.format(new Date(shift.openedAt))}
      {shift.closedAt && ' · Closed '+clock.format(new Date(shift.closedAt))}</p>
    {rows.map(([name,n])=><div key={name} className="book-line">
      <span>{name}</span><strong>{Number.isSafeInteger(n)?formatMoney(n!,sym):'Unavailable'}</strong>
    </div>)}
    {check && <p role="alert">Review drawer records. The breakdown is incomplete or differs from the saved close.</p>}
    <p className="book-caption">Cash out includes expenses, supplier payments and safe drops paid from this drawer.</p>
    {!!shift.adjustments.length && <details><summary>Cash movements ({shift.adjustments.length})</summary>
      {shift.adjustments.map(a=><div key={a.id} className="book-line">
        <span>{a.reason} · {a.operatorName}</span><strong>{formatMoney(a.type==='CASH_IN'?a.amountCents:-a.amountCents,sym)}</strong>
      </div>)}
    </details>}
  </section>;
}

export function ExpensesPanel({r,sym,show}:{r:BusinessReport;sym:string;show:(category:string)=>void}) {
  const values=[...r.byCategory].sort((a,b)=>b[1]-a[1]);
  const max=values.reduce((m,[,v])=>Math.max(m,Math.abs(v)),1);
  return <section className="book-panel">
    <div className="book-heading"><h2>Expenses by category</h2><button className="stock-button" onClick={()=>show('')}>View expenses</button></div>
    {!values.length && <p className="book-caption">No expenses posted for this period.</p>}
    {values.map(([name,v])=><button key={name} className="expense-bar" onClick={()=>show(name)}>
      <span className="book-heading">{name}<strong>{formatMoney(v,sym)}</strong></span>
      <span className="amount-bar"><i style={{width:100*Math.abs(v)/max+'%'}} className={v<0?'negative':''}/></span>
    </button>)}
    {!!values.length && <p className="book-caption">Includes corrections posted during the period. Select a category to see the entries.</p>}
  </section>;
}

export function ProfitPrint({r,sym,shop,scope,currency,zone,network}:{network:boolean;r:BusinessReport;sym:string;shop:string;scope:string;currency:string;zone:string}) {
  return <article className="profit-print">
    <h1>{shop} · Profit and loss</h1>
    <p>{scope} · {r.from} to {r.to} · {zone} · {currency}</p>
    {network && <p>Remote sales reflect received data only. Expenses and supplier payments are local to this counter.</p>}
    {r.issues.map((issue,i)=><p key={i}>Review · {issue}</p>)}
    <h2>Trading results</h2>
    {r.summary.map(([label,value],index)=><React.Fragment key={label}>
      {index===12 && <h2>Account settlements</h2>}
      <div className="book-line"><span>{label}</span><strong>{value===null?'Unavailable':formatMoney(value,sym)}</strong></div>
    </React.Fragment>)}
    {!!r.byCategory.size && <h2>Expense detail</h2>}
    {[...r.byCategory].map(([label,value])=><div key={label} className="book-line"><span>{label}</span><strong>{formatMoney(value,sym)}</strong></div>)}
    <p>Based on recorded item costs and posted expenses. Account settlements are shown separately.</p>
    <p>SoleDesk · RS Nextward</p>
  </article>;
}
