import { DailyPanel, ExpensesPanel, ProfitPrint } from '../components/FinancialPanels';
import { useShopDay } from '../hooks/useShopDay';
import { OperationalReview } from '../components/OperationalReview';
import { BranchHealth } from '../components/BranchHealth';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Download, Plus, Undo2, X } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { businessReport, range, type BusinessReport, type Period } from '../domain/business';
import { accountantCsv, exportsList, type ExportName } from '../domain/businessCsv';
import { categories, entries, payFrom, signed, type Entry, type PostRequest } from '../domain/journal';
import { formatMoney, parsePaymentCents } from '../domain/posMath';
import { downloadCsv } from '../domain/csv';
import type { BusinessPosting, NavPage } from '../types/pos';

const panel = 'bg-white border border-border-hairline rounded-xl p-5 space-y-4 min-w-0';
const field = 'bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-sm min-w-0 max-w-full';
const primary = 'inline-flex gap-2 items-center justify-center rounded-lg bg-teal-700 text-white px-4 py-2.5 font-semibold hover:bg-teal-800 disabled:opacity-50';
const secondary = field + ' font-medium hover:bg-gray-50 inline-flex gap-2 items-center justify-center';
const tabs = ['Overview','Expenses','Journal','Customers','Suppliers','Accountant exports'] as const;
type Tab = typeof tabs[number];
type Form = {kind:'EXPENSE'} | {kind:'ORDER'; account:BusinessReport['orders'][number]} | {kind:'REVERSE'; row:Entry};

function Table({headers,rows}:{headers:string[];rows:React.ReactNode[][]}) {
  if (!rows.length) return <p className="text-sm text-slate-500">No matching records.</p>;
  return <div className="overflow-x-auto">
    <table className="book-table w-full text-sm text-left tabular-nums">
      <thead><tr>{headers.map(h=><th key={h} className="text-xs text-slate-500 py-3 pr-5 whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i} className="border-t border-slate-100">
        {row.map((cell,j)=><td key={j} data-title={headers[j]} className="pr-5 py-3 whitespace-nowrap">{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function PostingForm({form,today,exit}:{form:Form;today:string;exit:(saved:boolean,postedDay?:string)=>void}) {
  const {activeStore,activeShift,db,savePosting,writing} = usePOS();
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [id] = useState(()=>'book-'+crypto.randomUUID());
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const account = form.kind === 'ORDER' ? form.account : undefined;
  const reverse = form.kind === 'REVERSE' ? form.row : undefined;
  const opening = account?.unconfirmed;
  const [method,setMethod] = useState<BusinessPosting['method']>(reverse?.business.method ?? (opening ? 'OPENING' : 'BANK_TRANSFER'));
  const [day,setDay] = useState(today);
  const [amount,setAmount] = useState('');
  const [category,setCategory] = useState(categories[0]);
  const [note,setNote] = useState('');
  const [reference,setReference] = useState('');
  const cents=parsePaymentCents(amount);
  const title = reverse ? 'Reverse entry' : opening ? 'Confirm previous payments' : account ? 'Record supplier payment' : 'Add expense';
  const money = (n:number) => formatMoney(n,db.settings.currencySymbol);
  useEffect(()=>{
    const el = dialog.current!;
    if (el.showModal) el.showModal(); else el.setAttribute('open','');
    return ()=>el.close?.();
  },[]);
  const submit = async (event:React.FormEvent) => {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    const common = {note,reference,method,amountCents:parsePaymentCents(amount)};
    const request:PostRequest = reverse ? {kind:'REVERSE',target:reverse.id,note} :
      account ? {...common,kind:opening ? 'OPENING_PAID' : 'SUPPLIER_PAYMENT',poId:account.po.id} :
      {...common,kind:'EXPENSE',category,day};
    try {
      await savePosting(request,id);
      exit(true, request.kind === 'EXPENSE' ? request.day : today);
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : 'Entry not saved. Check storage and retry.');
      saving.current = false;
      setBusy(false);
    }
  };
  return <dialog ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)exit(false);}}
    className="m-auto rounded-xl p-6 w-[min(94vw,460px)] max-h-[92vh] overflow-auto shadow-xl backdrop:bg-slate-950/40">
    <form className="space-y-4" onSubmit={submit}>
      <div className="flex items-center justify-between"><h2 className="font-bold text-xl">{title}</h2>
        <button type="button" disabled={busy} aria-label="Close entry" onClick={()=>exit(false)}><X size={20}/></button>
      </div>
      <p className="text-sm text-gray-600">{activeStore.name} · {today} · {db.settings.currencyCode}</p>
      {account && <div className="rounded-lg bg-slate-50 p-3 text-sm">
        <strong>{account.po.supplierName} · {account.po.poNumber}</strong>
        <p>Received {money(account.received)} · {opening ? 'Payment history unknown' : 'Due '+money(account.due!)}</p>
        {opening && <p className="mt-2">Check the supplier statement. Enter the amount already paid against received goods. Enter zero if unpaid. This adds no new cash movement.</p>}
      </div>}
      {reverse ? <div className="rounded-lg bg-amber-50 p-3 text-sm">
        <strong>{reverse.business.category ?? reverse.business.kind.replaceAll('_',' ')} · {money(reverse.business.amountCents)}</strong>
        <p>{reverse.business.day} · {payFrom[method]} · {reverse.business.note}</p>
        <p className="mt-2">A correction will be recorded today. The original entry stays in the journal.</p>
      </div> : <>
        {!account && <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1">Category<select className={field} value={category} onChange={e=>setCategory(e.target.value)}>
            {categories.map(c=><option key={c}>{c}</option>)}</select></label>
          <label className="grid gap-1">Expense date<input className={field} type="date" required max={today} disabled={method==='DRAWER'}
            value={day} onChange={e=>setDay(e.target.value)}/></label>
        </div>}
        <label className="grid gap-1">{opening ? 'Already paid' : 'Amount'}
          <input required inputMode="decimal" className={field} value={amount} placeholder="0.00" onChange={e=>setAmount(e.target.value)}/>
        </label>
        {!opening && <label className="grid gap-1">Payment source
          <select className={field} value={method} onChange={e=>{
            setMethod(e.target.value as BusinessPosting['method']);
            if(e.target.value==='DRAWER')setDay(today);
          }}>
            {Object.entries(payFrom).filter(([k])=>k!=='OPENING').map(([key,label])=>
              <option key={key} value={key} disabled={key==='DRAWER' && !activeShift}>{label}{key==='DRAWER' && !activeShift ? ' · open shift required' : ''}</option>)}
          </select>
        </label>}
        <label className="grid gap-1">Reference (optional)
          <input className={field} maxLength={80} value={reference} onChange={e=>setReference(e.target.value)} placeholder="Bill or payment reference"/>
        </label>
      </>}
      <label className="grid gap-1">{reverse ? 'Reason for reversal' : account ? 'Note (optional)' : 'Description'}
        <input className={field} required={!account} maxLength={200} value={note} onChange={e=>setNote(e.target.value)}/>
      </label>
      {!reverse && Number.isSafeInteger(cents) && <div className="book-line">
        <span>{account ? 'Balance after payment' : category+' · '+day}</span>
        <strong>{account ? money((opening?account.received:account.due!)-cents) : money(cents)}</strong>
      </div>}
      {method === 'DRAWER' ? <p className="text-sm text-amber-800">{reverse ? 'Confirm the cash is back in this drawer.' : 'This deducts cash from this shift. Do not also record a cash drop.'}</p> :
        !opening && <p className="text-xs text-slate-600">Record completed transactions here. SoleDesk does not move money.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button type="submit" className={primary+' w-full'} disabled={busy || writing}>
        {busy ? 'Saving…' : reverse ? 'Confirm reversal' : opening ? 'Confirm amount' : account ? 'Save supplier payment' : 'Save expense'}
      </button>
    </form>
  </dialog>;
}

export default function BusinessPage({ navigate }: { navigate: (page: NavPage) => void }) {
  const {db,activeStore,activeOperator,pushToast,activeShift,lowStockStyleCount} = usePOS();
  const today=useShopDay(db.settings.timezone);
  const [period,setPeriod] = useState<Period>('Last 7 days');
  const [anchor,setAnchor] = useState<string>();
  const [end,setEnd] = useState(today);
  const [branch,setBranch] = useState(db.settings.network ? activeStore.id : 'ALL');
  const [tab,setTab] = useState<Tab>('Overview');
  const [form,setForm] = useState<Form>();
  const [query,setQuery] = useState('');
  const [category,setCategory]=useState('');
  const [source,setSource]=useState('');
  const [status,setStatus]=useState('');
  const dates = range(period,anchor ?? today,end);
  const from = dates?.from, to = dates?.to;
  const result = useMemo(()=>{
    if (!from || !to) return;
    try { return businessReport(db,from,to,branch); }
    catch (e) { return e instanceof Error ? e : Error('Check the selected period.'); }
  },[db,branch,from,to]);
  if (activeOperator.role !== 'manager' || activeOperator.id !== db.settings.ownerOperatorId) return null;
  const money = (v:number|null) => v === null ? 'Unavailable' : formatMoney(v,db.settings.currencySymbol);
  const reversed = new Set(entries(db).map(a=>a.business.reverses));
  const r = result instanceof Error ? undefined : result;
  const orders = new Map(db.purchaseOrders.map(p=>[p.id,p]));
  const matches = (s:string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const go = (next:Tab) => {setTab(next);setQuery('');setSource('');setStatus('');setCategory('');};
  const openDay=(date?:string)=>{setPeriod('Day');setAnchor(date);};
  const expenses=tab==='Expenses';
  const customers=r?.customers.filter(c=>matches(c.name) && (!status || (status==='due' ? c.balance>0 :
    c.limit!=null && c.balance>0 && c.balance>=c.limit))) ?? [];
  const accounts=r?.orders.filter(a=>matches(a.po.supplierName+' '+a.po.poNumber) &&
    (!status || (status==='review'?a.due===null:status==='due'?(a.due??0)>0:a.due===0))) ?? [];
  const supplierIds=new Set(accounts.map(a=>a.po.supplierId));
  const journal=r?.journal.filter(a=>{
    const p=a.business;
    const po=orders.get(p.poId ?? '');
    return (!expenses || p.kind==='EXPENSE') && (!category || p.category===category) &&
      (!source || p.method===source) && matches([p.category,p.kind,po?.poNumber,po?.supplierName,p.note,p.reference,a.operatorName].join(' '));
  }) ?? [];
  const customerIds=new Set(customers.map(c=>c.id));
  const scope=branch==='ALL'?'All branches':db.settings.stores.find(s=>s.id===branch)?.name ?? branch;
  const partial=tab==='Customers'?'Customer balances':tab==='Suppliers'?'Supplier balances':'Business journal';
  const exportCsv = (name:ExportName,filtered=false) => {
    if (!r) return;
    const current = name.endsWith('balances');
    const scope = name === 'Customer balances' ? 'ALL' : branch;
    const stamp = current ? 'current-'+today : r.from+'-'+r.to;
    const data=filtered?{...r,customers,orders:accounts,journal}:r;
    downloadCsv('SoleDesk-'+(filtered?(expenses?'Expenses-':'Filtered-'):'')+name.replaceAll(' ','-')+'-'+scope+'-'+stamp+'.csv',
      accountantCsv(name,data,db,new Date().toISOString()));
  };
  const openOrders=r?.orders.filter(a=>(a.due??0)>0).length ?? 0;
  const invoiceCount = r?.finance.sales.filter(s=>s.status!=='VOIDED').length;
  return <div className="workspace-page book-page p-3 md:p-5 space-y-3 max-w-7xl mx-auto">
    <header className="flex items-center justify-between flex-wrap gap-3">
      <div><h1 className="font-bold text-2xl tracking-tight">Owner dashboard</h1>
        {db.settings.network && <p className="text-xs text-amber-800">Remote sales use the last received data. Expenses, supplier balances and shifts are local. Check each branch before combining profit figures.</p>}
        <p className="text-gray-600 text-sm">Posting at {activeStore.name} · {db.settings.currencyCode} · {db.settings.timezone}</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button className={secondary} onClick={()=>go('Accountant exports')}><Download size={16}/>Export CSV</button>
        <button className={primary} disabled={!r?.verified} onClick={()=>setForm({kind:'EXPENSE'})}><Plus size={17}/>Add expense</button>
      </div>
    </header>
    <div className="book-safety"><OperationalReview/></div>
    <div className="book-filters">
      <div className="view-switch">
        {(['Day','Last 7 days','Month','Year','Custom'] as Period[]).map(p=><button key={p} aria-pressed={period===p}
          onClick={()=>{setPeriod(p);if(p==='Custom')setEnd(anchor ?? today);}}>{p}</button>)}
      </div>
      <input type="date" title={period==='Last 7 days'?'Seven days ending on this date':'Report date'} aria-label="Report date" className={field} value={anchor ?? today} onChange={e=>setAnchor(e.target.value)}/>
      {period==='Custom' && <input type="date" aria-label="Through date" className={field} value={end} onChange={e=>setEnd(e.target.value)}/>}
      <select aria-label="Dashboard branch" className={field} value={branch} onChange={e=>setBranch(e.target.value)}>
        <option value="ALL">All branches</option>
        {db.settings.stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button className="text-teal-800 font-semibold text-sm" onClick={()=>openDay()}>Today</button>
    </div>
    <div className="book-tabs flex flex-wrap gap-x-4 gap-y-1 border-b border-gray-200">
      {tabs.map(t=><button key={t} onClick={()=>go(t)} aria-pressed={tab===t}
        className={'whitespace-nowrap min-h-[44px] font-semibold border-b-2 '+(tab===t?'text-teal-800 border-teal-700':'border-transparent text-gray-600')}>{t==='Customers'?'Customer balances':t==='Suppliers'?'Supplier balances':t}</button>)}
    </div>
    {!r ? <p role="alert">{result instanceof Error ? result.message : 'Choose a valid period. The end date must follow or equal the start date.'}</p> :
      <>
        <p className="text-sm text-slate-600">{scope} · {r.from} to {r.to} · {invoiceCount} {invoiceCount===1?'invoice':'invoices'} · {r.finance.units} net {r.finance.units===1?'unit':'units'}</p>
        {!!r.issues.length && <details className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900 text-sm" open>
          <summary className="font-semibold cursor-pointer">Review before using these figures ({r.issues.length})</summary>
          {r.issues.map((issue,i)=><p key={i} className="mt-1">{issue}</p>)}
        </details>}
        {tab==='Overview' && <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 book-metrics">
            {([['Sales excluding VAT',r.revenue],['Gross profit',r.finance.profit],['Operating expenses',r.expenses],['Net profit',r.net]] as const)
              .map(([label,value])=><div key={label} className={'rounded-xl p-4 border '+(label==='Net profit'?'bg-teal-900 text-white border-teal-900':'bg-white border-border-hairline')}>
                <p className="text-xs font-medium opacity-80">{label}</p>
                <p className="font-bold text-lg md:text-xl tabular-nums break-words mt-2">{money(value)}</p>
                {label==='Net profit' && <p className="text-xs mt-1 text-teal-100">Before SSCL and income tax</p>}
              </div>)}
          </div>
          <div className="book-overview">
            <DailyPanel r={r} sym={db.settings.currencySymbol} today={today} openDay={openDay} key={JSON.stringify([branch,r.from,r.to])}/>
            <section className="book-panel current-book">
              <h2>Balances now</h2>
              <button onClick={()=>go('Customers')}>
                <span>Customers owe · all branches</span>
                <b>{money(r.outstanding)}<ArrowUpRight size={17}/></b>
                <small>{r.customers.filter(c=>c.balance>0).length} unpaid accounts</small>
              </button>
              <button onClick={()=>go('Suppliers')}>
                <span>Confirmed supplier dues · {scope}</span>
                <b>{money(r.payable)}<ArrowUpRight size={17}/></b>
                <small>{openOrders} open {openOrders===1?'order':'orders'} · {r.review} to review</small>
              </button>
              <p className="book-caption">During this period customers repaid {money(r.payments)} and supplier payments totalled {money(r.supplierPayments)}.</p>
            </section>
          </div>
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold">Shop actions <span className="text-slate-500 font-normal">· Current balances and stock</span></h2>
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2 mt-3">
              {([
                [activeShift ? 'View shift' : 'Start a shift', activeStore.code, () => navigate(activeShift ? 'reports' : 'register')],
                ['Review stock', lowStockStyleCount + ' low styles · ' + activeStore.code, () => navigate('inventory')],
                ['Review customer credit', r.customers.filter(c=>c.balance>0).length + ' customers · all branches', () => go('Customers')],
                ['Check suppliers', [...r.suppliers.values()].filter(s=>s.due>0 || s.review).length + ' due or unverified · selected scope', () => go('Suppliers')],
              ] as const).map(([label,detail,action]) =>
                <button key={label} onClick={action} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-left hover:bg-teal-50">
                  <span><span className="block font-semibold text-teal-800">{label}</span><span className="text-xs text-slate-600">{detail}</span></span>
                  <ArrowUpRight size={16} className="shrink-0 text-teal-700"/>
                </button>)}
            </div>
          </section>
          <div className="grid lg:grid-cols-2 gap-4">
            <section className={panel}>
              <h2 className="text-lg font-bold">Profit and loss</h2>
              <div className="divide-y divide-slate-100">
                {r.summary.slice(0,12).map(([label,value])=><div key={label} className="flex justify-between py-2 gap-2">
                  <span className="text-slate-600">{label}</span><strong className="tabular-nums">{money(value)}</strong>
                </div>)}
              </div>
              {r.revenue !== null && r.revenue > 0 && r.net !== null && r.finance.profit !== null &&
                <div className="flex flex-wrap gap-4 rounded-lg bg-teal-50 text-teal-900 p-3 text-sm">
                  <strong>Gross margin {(r.finance.profit*100/r.revenue).toFixed(2)}%</strong>
                  <strong>Net margin {(r.net*100/r.revenue).toFixed(2)}%</strong>
                </div>}
              <p className="text-xs text-gray-600">Based on saved item costs and posted expenses. Supplier payments settle purchases and customer repayments settle credit.</p>
            </section>
            <div className="space-y-4 min-w-0">
              <ExpensesPanel r={r} sym={db.settings.currencySymbol} show={c=>{go('Expenses');setCategory(c);}}/>
              <BranchHealth/>
            </div>
          </div>
        </>}
        {['Customers','Suppliers','Journal','Expenses'].includes(tab) && <section className="book-panel">
          <div className="book-filters">
            <input aria-label="Filter records" className={field} value={query} placeholder="Search records…" onChange={e=>setQuery(e.target.value)}/>
            {(expenses || tab==='Journal') && <>
              {expenses && <select className={field} aria-label="Expense category" value={category} onChange={e=>setCategory(e.target.value)}>
                <option value="">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}
              </select>}
              <select className={field} aria-label="Filter payment source" value={source} onChange={e=>setSource(e.target.value)}>
                <option value="">All sources</option>{Object.entries(payFrom).filter(([k])=>!expenses || k!=='OPENING').map(([k,v])=>
                  <option value={k} key={k}>{v}</option>)}
              </select>
            </>}
            {(tab==='Customers'||tab==='Suppliers') && <select className={field} aria-label="Balance status" value={status} onChange={e=>setStatus(e.target.value)}>
              <option value="">All balances</option><option value="due">Outstanding</option>
              {tab==='Customers'?<option value="limit">At or above limit</option>:<>
                <option value="review">Needs review</option><option value="paid">Settled</option>
              </>}
            </select>}
            <button className={secondary} onClick={()=>go(tab)}>Reset filters</button>
            <button className={secondary} onClick={()=>exportCsv(partial,true)}><Download size={15}/>Export matching CSV</button>
          </div>
          <strong className="text-sm" role="status">
            {tab==='Customers'?customers.length+' customers · '+money(customers.reduce((n,c)=>n+c.balance,0))+' outstanding':
              tab==='Suppliers'?accounts.length+' orders · '+money(accounts.reduce((n,a)=>n+(a.due??0),0))+' confirmed due · '+accounts.filter(a=>a.due===null).length+' to review':
              journal.length+' entries'+(expenses?' · '+money(journal.reduce((n,a)=>n+signed(a.business),0))+' net expenses':'')}
          </strong>
        </section>}
        {(tab==='Journal'||expenses) && <section className={panel}>
          <h2 className="font-bold text-lg">{expenses?'Operating expenses':'Expense and supplier journal'}</h2>
          <p className="text-sm text-slate-600">Reverse incorrect entries at the original branch. The correction appears on the day you make it.</p>
          <Table headers={['Date','Branch','Entry','Description','Method','Amount','Reference','Action']} rows={journal.flatMap(a=>{
            const p = a.business;
            const po = orders.get(p.poId ?? '');
            const label = p.category ?? (p.kind==='OPENING_PAID'?'Previously paid':'Supplier payment');
            const description = po ? po.poNumber+' · '+po.supplierName : p.note;
            const canReverse = !p.reverses && !reversed.has(a.id);
            return [[p.day,db.settings.stores.find(s=>s.id===p.storeId)?.name ?? p.storeId,
              (p.reverses?'Reversal · ':'')+label,<div className="max-w-60 whitespace-normal break-words">{description}
              {(po || p.reverses) && <p className="text-xs text-slate-500">{p.note}</p>}</div>,
              payFrom[p.method],money(signed(p)),p.reference,
              !canReverse ? (p.reverses?'Correction':'Reversed') : p.storeId !== activeStore.id ? 'Switch branch' :
              <button className={secondary} disabled={!r.verified} onClick={()=>setForm({kind:'REVERSE',row:a})}><Undo2 size={15}/>Reverse</button>]];
          })}/>
        </section>}
        {tab==='Customers' && <>
          <section className={panel}>
            <h2 className="text-lg font-bold">Current customer balances · {money(r.outstanding)} overall</h2>
            <p className="text-sm text-gray-600">Customers have one account across all branches. Record repayments from Customers in the main menu.</p>
            <Table headers={['Customer','Outstanding','Credit limit','Available credit']} rows={customers.map(c=>
              [c.name,money(c.balance),c.limit==null?'No limit':money(c.limit),c.limit==null?'—':c.balance>c.limit?'Over by '+money(c.balance-c.limit):money(c.limit-c.balance)])}/>
          </section>
          <section className={panel}>
            <h2 className="text-lg font-bold">Account activity in this period · separate from current balances</h2>
            <Table headers={['Date','Customer','Activity','Reference','Balance change']} rows={r.movements.filter(m=>matches(m.name+' '+m.reference) && (!status || customerIds.has(m.id)))
              .sort((a,b)=>b.date.localeCompare(a.date)).map(m=>[m.date,m.name,m.kind,m.reference,money(m.change)])}/>
          </section>
        </>}
        {tab==='Suppliers' && <>
          <section className={panel}>
            <h2 className="text-lg font-bold">Current supplier balances · {money(r.payable)} confirmed due overall</h2>
            <p className="text-sm text-slate-600">Supplier totals include all received orders for each matching supplier. Filters and CSV apply to the order list below. Check older orders against supplier statements before recording new payments.</p>
            <Table headers={['Supplier','Received','Recorded paid','Confirmed due','Orders to review']} rows={[...r.suppliers].filter(([id])=>supplierIds.has(id)).map(([,a])=>a)
              .map(a=>[a.name,money(a.received),money(a.paid),money(a.due),a.review])}/>
          </section>
          <section className={panel}>
            <h2 className="text-lg font-bold">Received orders</h2>
            <Table headers={['Order','Supplier','Branch','Received','Paid','Due','Action']} rows={accounts
              .map(a=>[a.po.poNumber,a.po.supplierName,db.settings.stores.find(s=>s.id===a.po.storeId)?.name ?? 'Unassigned',
                a.invalid?'Review':money(a.received),a.due===null?'Unknown':money(a.paid),a.due===null?'Unknown':money(a.due),
                a.invalid?'Check quantities':a.due===0?'Settled':a.po.storeId && a.po.storeId!==activeStore.id?'Switch branch':
                <button className={secondary} disabled={!r.verified} onClick={()=>setForm({kind:'ORDER',account:a})}>
                  {a.unconfirmed?'Confirm previous payments':'Record payment'}
                </button>])}/>
          </section>
        </>}
        {tab==='Accountant exports' && <section className={panel}>
          <div className="book-heading"><h2>Accountant exports</h2>
            <button className={secondary} onClick={()=>window.print()}>Print profit and loss</button>
          </div>
          <p className="text-sm text-slate-600">Full exports use the dashboard period and branch. Daily performance lists days with sales, returns or expenses. CSV files contain private financial data. Save them securely. Empty amounts can indicate missing history. Check any review items before sharing.</p>
          <div className="divide-y divide-slate-100">
            {exportsList.map(name=><div key={name} className="flex items-center justify-between gap-3 py-3">
              <div><strong>{name}</strong><p className="text-xs text-slate-500 mt-1">
                {name==='Customer balances'?'Current · all branches':name==='Supplier balances'?'Current · received orders in selected branches':
                  r.from+' to '+r.to+' · selected branches'}
              </p></div>
              <button className={secondary} onClick={()=>exportCsv(name)} aria-label={'Download '+name}><Download size={16}/>CSV</button>
            </div>)}
          </div>
        </section>}
        <ProfitPrint r={r} sym={db.settings.currencySymbol} scope={scope} shop={db.settings.shopName || activeStore.name}
          currency={db.settings.currencyCode} zone={db.settings.timezone} network={!!db.settings.network}/>
      </>}
    {form && <PostingForm form={form} today={today} exit={(saved,postedDay)=>{
      if (saved) {
        pushToast('Business entry saved at '+activeStore.name,'ok');
        if (form.kind==='ORDER') go('Suppliers');
        else go(expenses?'Expenses':'Journal');
        if(postedDay && from && to && (postedDay<from || postedDay>to)){
          setPeriod('Day');setAnchor(postedDay);
        }
        if(branch!=='ALL' && branch!==activeStore.id)setBranch(activeStore.id);
      }
      setForm(undefined);
    }}/>}
  </div>;
}
