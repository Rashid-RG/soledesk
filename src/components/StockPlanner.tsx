import React, { useMemo, useState } from 'react';
import { usePOS } from '../context/POSContext';
import { demand, planStock, stockCsv, type StockRow } from '../domain/stockPlan';
import { downloadCsv } from '../domain/csv';
import { formatMoney } from '../domain/posMath';
import { matches, Item } from './StockCommon';
import { PurchaseEditor } from './PurchaseEditor';

export function StockPlanner({alerts=false}:{alerts?:boolean}) {
  const {db,activeStore}=usePOS();
  const [days,setDays]=useState(30);
  const [cover,setCover]=useState(14);
  const [view,setView]=useState(alerts?'Low stock':'All');
  const [query,setQuery]=useState('');
  const [supplier,setSupplier]=useState('');
  const [draft,setDraft]=useState<StockRow[]>();
  const [limit,setLimit]=useState(60);
  const {start,today,rows,issues}=useMemo(()=>planStock(db,days,cover),[db,days,cover]);
  const pool=rows.filter(r=>(!supplier || (r.supplier?.id ?? 'unassigned')===supplier) && matches(r,query));
  const filters:Record<string,(r:StockRow)=>boolean>={
    All:()=>true,'Low stock':r=>r.low,Reorder:r=>!!r.order,'Fast moving':r=>r.fast,'Dead stock':r=>r.dead,
    'Check records':r=>r.review,
  };
  const filtered=pool.filter(filters[view] ?? filters.All);
  if(view==='Fast moving') filtered.sort((a,b)=>b.net-a.net);
  if(view==='Dead stock') filtered.sort((a,b)=>b.v.stockQty*b.style.costPriceCents-a.v.stockQty*a.style.costPriceCents);
  const groups=view==='By size'||view==='By colour'?demand(pool,view==='By size'?'size':'colour'):null;
  const order=filtered.filter(r=>r.order>0);
  const oneSupplier=new Set(order.map(r=>r.supplier?.id)).size===1;
  const money=(n:number)=>formatMoney(n,db.settings.currencySymbol);
  function exportPlan() {
    const header=['Branch','From','To','Product','SKU','Colour','Box size','Width','Sold incl. swaps','Returned','Net','Stock','Inbound','Threshold','Suggested','Supplier','Lead days','Last sale','Status'];
    const data=filtered.map(r=>[activeStore.code,start,today,r.style.name,r.v.sku,r.v.colorway,r.size,r.v.width,
      r.sold,r.returns,r.net,r.v.stockQty,r.inbound,r.threshold,r.order,r.supplier?.name ?? '',r.lead,r.last,
      r.review?'Review':r.dead?'Dead stock':r.fast?'Fast moving':'']);
    downloadCsv('stock-'+activeStore.code+'-'+today+'.csv',stockCsv(groups?[
      ['Branch','From','To',view,'Sold','Returned','Net','On hand','Reorder'],
      ...groups.map(g=>[activeStore.code,start,today,g.name,g.sold,g.returns,g.net,g.stock,g.order])]:[header,...data]));
  }
  return <section className="stock-panel">
    <div className="stock-row justify-between">
      <div><h2 className="stock-title">Stock planner · {activeStore.code}</h2>
        <p className="stock-muted">{start} to {today} · Original box sizes · Units per SKU</p></div>
      <button className="stock-button" onClick={exportPlan}>Export plan CSV</button>
    </div>
    <div className="stock-row items-end">
      <label className="stock-label flex-1 min-w-[160px]">Find footwear or SKU
        <input className="stock-input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Style, colour, size, barcode"/></label>
      <label className="stock-label">Supplier
        <select className="stock-input" value={supplier} onChange={e=>setSupplier(e.target.value)}>
          <option value="">All suppliers</option><option value="unassigned">Unassigned</option>
          {db.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
      <label className="stock-label">Sales history<select className="stock-input" value={days} onChange={e=>setDays(+e.target.value)}>
        {[30,60,90].map(n=><option key={n} value={n}>{n} days</option>)}</select></label>
      <label className="stock-label">Extra cover<select className="stock-input" value={cover} onChange={e=>setCover(+e.target.value)}>
        {[7,14,21,30,60].map(n=><option key={n} value={n}>{n} days</option>)}</select></label>
    </div>
    <div className="stock-row">
      {[...Object.keys(filters),'By size','By colour'].map(k=>
        <button key={k} className={view===k?'stock-primary':'stock-button'} aria-pressed={view===k}
          onClick={()=>{setView(k);setLimit(60);}}>{k}{filters[k]?' · '+pool.filter(filters[k]).length:''}</button>)}
    </div>
    <details className="stock-muted"><summary className="cursor-pointer font-semibold">How recommendations work</summary>
      <p className="mt-2">Net demand includes replacement pairs and subtracts returns on their actual dates. Voids are excluded.
        Fast moving means at least one net unit per week on average. Dead stock means stock on hand with no sales or recorded additions in this period, excluding new styles.</p>
      <p>Low stock uses the higher of the SKU reorder point and projected sales during supplier lead time (7 days if unknown).
        When stock plus open deliveries and transfers is at or below this level, aim for lead time plus extra cover, at least one above the threshold.
        Dead stock and flagged records receive no suggestion. Review seasonal needs before ordering.</p>
    </details>
    {issues.map(i=><p key={i} className="stock-warning">{i}</p>)}
    {!groups && <div className="stock-row bg-teal-50 rounded-lg p-3 justify-between">
      <div><b>{order.reduce((n,r)=>n+r.order,0)} units suggested · {money(order.reduce((n,r)=>n+r.order*r.style.costPriceCents,0))}</b>
        <div className="stock-muted">{view==='Dead stock'?'Stock at current cost · '+money(filtered.reduce((n,r)=>n+r.v.stockQty*r.style.costPriceCents,0)):
          !oneSupplier && order.length?'Filter to one supplier for an order.':'Review quantities and unit costs before issuing.'}</div></div>
      <button className="stock-primary" disabled={!oneSupplier || !db.suppliers.length} onClick={()=>setDraft(order)}>Review reorder</button>
    </div>}
    {!db.suppliers.length && <p className="stock-muted">Add a supplier in Suppliers, then assign products in Bulk edit.</p>}
    {!filtered.length ? <p>No matching SKUs in this view.</p> : <div className="stock-scroll">
      {groups?<table className="stock-table stock-cards"><thead><tr>{[view,'Sold','Returns','Net','Stock','Reorder'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{groups.slice(0,limit).map(g=><tr key={g.name}><td>{g.name}</td><td data-field="Sold">{g.sold}</td><td data-field="Returns">{g.returns}</td><td data-field="Net"><b>{g.net}</b>
          <div className="bg-teal-600 h-1 rounded" style={{width:Math.max(0,g.net)*100/Math.max(1,groups[0].net)+'%'}}/></td><td data-field="Stock">{g.stock}</td><td data-field="Reorder">{g.order}</td></tr>)}</tbody></table>:
      <table className="stock-table stock-cards"><thead><tr>{['Product','On hand','Inbound','Order','Sold − returns','Cover','Last sold','Supplier'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{filtered.slice(0,limit).map(r=><tr key={r.v.id}>
          <td><Item r={r}/></td><td data-field="On hand" className={r.low?'text-amber-800 font-bold':''}>{r.v.stockQty}<div className="stock-muted">Low ≤ {r.threshold}</div></td>
          <td data-field="Inbound">{r.inbound}</td><td data-field="Order" className="text-teal-800 font-bold">{r.review?'Review':r.dead?'Dead stock':r.order || '—'}</td>
          <td data-field="Sold − returns">{r.sold} − {r.returns} = <b>{r.net}</b>{r.fast && <div className="stock-muted">Fast moving</div>}</td>
          <td data-field="Cover">{r.coverDays==null?'—':r.coverDays+'d'}</td><td data-field="Last sold">{r.last || '—'}</td><td data-field="Supplier">{r.supplier?.name ?? 'Unassigned'} · {r.lead}d</td>
        </tr>)}</tbody></table>}
    </div>}
    {(groups ?? filtered).length>limit && <button className="stock-button" onClick={()=>setLimit(limit+60)}>Show more</button>}
    {draft && <PurchaseEditor initial={draft} close={()=>setDraft(undefined)}/>}
  </section>;
}
