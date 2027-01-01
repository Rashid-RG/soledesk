import React, {useMemo,useState} from 'react';
import type { CountLine } from '../types/pos';
import { usePOS } from '../context/POSContext';
import { downloadCsv } from '../domain/csv';
import { formatMoney } from '../domain/posMath';
import { calendar } from '../domain/journal';
import { scanIndex } from '../domain/counterWorkflow';
import { planStock, stockCsv, whole } from '../domain/stockPlan';
import { bulkPreview, type BulkFields } from '../domain/stockOperations';
import { Item, matches, useStockPost } from './StockCommon';

export function StockCount() {
  const {db,activeStore}=usePOS();
  const [base,setBase]=useState(db);
  const [counts,setCounts]=useState<Record<string,string>>({});
  const [query,setQuery]=useState('');
  const [note,setNote]=useState('');
  const [limit,setLimit]=useState(60);
  const [review,setReview]=useState(false);
  const [last,setLast]=useState('');
  const [undo,setUndo]=useState<{id:string; before:string}>();
  const [editing,setEditing]=useState('');
  const [view,setView]=useState<'All'|'Uncounted'|'Differences'>('All');
  const {save,busy,error,setError}=useStockPost();
  const {rows}=useMemo(()=>planStock(base),[base]);
  const resolve=useMemo(()=>scanIndex(base.variants),[base.variants]);
  const byId=useMemo(()=>new Map(rows.map(r=>[r.v.id,r])),[rows]);
  const entered=rows.filter(r=>!!counts[r.v.id]);
  const quantities=Object.fromEntries(entered.map(({v})=>[v.id,/^\d+$/.test(counts[v.id])?+counts[v.id]:NaN]));
  const lines:CountLine[]=entered.map(({v,style,size})=>({variantId:v.id,sku:v.sku,description:[style.name,v.colorway,size,v.width].join(' · '),
    expected:v.stockQty,counted:quantities[v.id],unitCostCents:style.costPriceCents}));

  const differences=lines.filter(l=>l.expected!==l.counted);
  const variance=lines.reduce((n,l)=>n+(l.counted-l.expected)*l.unitCostCents,0);
  const valid=!!lines.length && Number.isSafeInteger(variance) && lines.every(l=>whole(l.counted) && whole(l.unitCostCents)
    && Number.isSafeInteger((l.counted-l.expected)*l.unitCostCents));
  const countedUnits=lines.reduce((n,l)=>n+l.counted,0);
  const visible=(review?entered:rows).filter(r=>{
    const value=quantities[r.v.id];
    if (!review && editing===r.v.id) return !query || matches(r,query);
    if (view==='Differences' && (value===undefined || value===r.v.stockQty)) return false;
    if (view==='Uncounted' && (value!==undefined || r.review)) return false;
    return review || matches(r,query);
  });
  const countable=rows.filter(r=>!r.review).length;
  const history=db.auditLogs.filter(a=>a.stockCount?.storeId===activeStore.id);
  const day=calendar(db.settings.timezone);
  const money=(n:number)=>formatMoney(n,db.settings.currencySymbol);
  function report(items:CountLine[],reference:string,reason:string,operator:string,date:string) {
    downloadCsv('count-'+activeStore.code+'-'+reference+'.csv',stockCsv([
      ['Branch','Reference','Date','Manager','SKU','Product','Expected','Counted','Difference','Cost difference '+db.settings.currencyCode,'Reason'],
      ...items.map(l=>[activeStore.code,reference,date,operator,l.sku,l.description,l.expected,l.counted,l.counted-l.expected,
        ((l.counted-l.expected)*l.unitCostCents/100).toFixed(2),reason])]));
  }
  function reset() {
    setEditing('');setUndo(undefined);setView('All');setLimit(60);setCounts({}); setLast(''); setNote(''); setQuery(''); setError(''); setReview(false);
  }
  return <section className="stock-panel">
    <div className="stock-row justify-between">
      <div><h2 className="stock-title">Physical count · {activeStore.name}</h2>
        <p className="stock-muted">Blank leaves stock unchanged. Enter 0 for an empty shelf. Count pairs for footwear.</p></div>
      <button className="stock-button" disabled={!valid} onClick={()=>report(lines,'preview',note,'','')}>Export count preview</button>
    </div>
    <div className="count-overview">
      <div><b>{lines.length} / {countable} SKUs counted</b>
        <progress aria-label="Stock count progress" className="block accent-teal-700 w-full h-2" value={entered.length} max={countable || 1}/>
        <small>{valid ? countedUnits+' units counted' : lines.length ? 'Check quantities' : 'Ready to scan'}
          {rows.length>countable && ' · '+(rows.length-countable)+' need a stock check'}</small>
      </div>
      <div className="view-switch">
        {(['All','Uncounted','Differences'] as const).map(name=>
          (!review || name!=='Uncounted') && <button key={name} aria-pressed={view===name}
            onClick={()=>{setEditing('');setView(name);setLimit(60);setQuery('');}}>
            {name} {name==='Differences'?differences.length:name==='Uncounted'?countable-entered.length:''}
          </button>)}
      </div>
    </div>
    {!review && <>
      <form className="stock-row" onSubmit={e=>{
        e.preventDefault();
        const hit=resolve(query);
        const r=hit && byId.get(hit.id);
        const n=hit ? (quantities[hit.id] ?? 0)+1 : NaN;
        if (!r || r.review || !whole(n)) {
          setError('Check the exact barcode, SKU and count. Nothing added.');return;
        }
        setEditing('');setUndo({id:r.v.id,before:counts[r.v.id] ?? ''});
        setCounts({...counts,[r.v.id]:String(n)});setQuery('');setError('');setLast(r.v.sku+' · '+n+' counted');
      }}>
        <input className="stock-input flex-1" aria-label="Count search" placeholder="Filter items or scan an exact code + Enter" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button className="stock-button" disabled={!query.trim()}>Count one</button>
        <span role="status">{last}</span>
        {undo && <button type="button" className="stock-button" onClick={()=>{
          setCounts({...counts,[undo.id]:undo.before}); setLast('Last scan undone');setUndo(undefined);setError('');
        }}>Undo last scan</button>}
      </form>
      <p className="stock-muted">Counts stay on this screen until posted. Export a preview before leaving. Stop stock movements while counting.</p>
    </>}
    <div className="stock-scroll"><table className="stock-table stock-cards"><thead><tr>
      <th>Box label</th><th>Expected</th><th>Counted</th><th>Difference</th><th>At cost</th>
    </tr></thead><tbody>
      {!visible.length && <tr><td colSpan={5}>No matching boxes in this view.</td></tr>}
      {visible.slice(0,limit).map(r=>{
        const v=r.v, n=quantities[v.id],delta=n-v.stockQty;
        return <tr key={v.id}><td><Item r={r}/></td><td data-field="Expected">{v.stockQty}</td>
          <td data-field="Counted">{r.review?'Check stock':review?n:<input className="stock-input w-24" aria-label={'Count '+v.sku} inputMode="numeric" placeholder="—"
            value={counts[v.id] ?? ''} onFocus={()=>setEditing(v.id)} onChange={e=>{setCounts({...counts,[v.id]:e.target.value});setUndo(undefined);setLast('');setError('');}}/>}</td>
          <td data-field="Difference" className={delta?'text-amber-800 font-bold':''}>{whole(n)?delta:'—'}</td><td data-field="At cost">{whole(n)?money(delta*r.style.costPriceCents):'—'}</td></tr>;
      })}
    </tbody></table></div>
    {visible.length>limit && <button className="stock-button" onClick={()=>setLimit(limit+60)}>Show more · {visible.length-limit} left</button>}
    <div className="stock-row justify-between">
      <b>{lines.length} counted · {valid?differences.length+(differences.length===1?' difference · ':' differences · ')+money(variance):lines.length?'Check whole numbers':'Enter quantities'}</b>
      <button className="stock-button" onClick={()=>{if(!entered.length || window.confirm('Clear unposted counts?')){reset();setBase(db);}}}>Clear counts</button>
    </div>
    {review && <p className="stock-warning">Posting includes all {lines.length} counted SKUs, even those hidden by a filter. Blank counts stay unchanged.</p>}
    {review && <label className="stock-label">Reason for differences<input className="stock-input" value={note} onChange={e=>setNote(e.target.value)} maxLength={160}/></label>}
    {error && <p role="alert" className="stock-warning">{error}</p>}
    <div className="stock-row">
      {review && <button className="stock-button" onClick={()=>{setView('All');setReview(false);}}>Edit counts</button>}
      <button className="stock-primary" disabled={!valid || busy || (review && !!differences.length && !note.trim())} onClick={async()=>{
        if(!review){setEditing('');setView('All');setLimit(60);setReview(true);setError('');return;}
        if(await save(base,{kind:'COUNT',quantities,note},'Physical count recorded')) reset();
      }}>{review?'Post physical count':'Review differences'}</button>
    </div>
    <h3 className="font-bold">Posted discrepancy reports</h3>
    {!history.length && <p>No counts posted at this branch.</p>}
    {history.map(a=><div className="stock-row justify-between" key={a.id}><span>{day(a.createdAt)} · {a.operatorName} · {a.detail}</span>
      <button className="stock-button" onClick={()=>report(a.stockCount!.lines,a.id,a.stockCount!.note,a.operatorName,day(a.createdAt))}>Download count CSV</button></div>)}
  </section>;
}

const empty:BulkFields={brand:'',supplierId:'',cost:'',price:'',percent:'',point:''};
export function BulkEdit() {
  const {db}=usePOS();
  const [base]=useState(db);
  const [ids,setIds]=useState<string[]>([]);
  const [fields,setFields]=useState(empty);
  const [query,setQuery]=useState('');
  const [review,setReview]=useState(false);
  const {save,busy,error,setError}=useStockPost();
  const styles=base.styles.filter(s=>s.active && [s.styleCode,s.name,s.brand,s.category].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const preview=useMemo(()=>{
    try {return bulkPreview(base,ids,fields);}
    catch(e){return e instanceof Error?e:new Error('Check your changes.');}
  },[base,ids,fields]);
  const money=(n:number)=>formatMoney(n,db.settings.currencySymbol);
  const supplier=(id:string)=>base.suppliers.find(s=>s.id===id)?.name || 'Unassigned';
  return <section className="stock-panel">
    <div><h2 className="stock-title">Bulk edit · All branches</h2>
      <p>Choose active products. Blank fields keep existing values. Stock, box sizes, codes, past invoices, held prices and variant price overrides stay unchanged.</p></div>
    {!review && <>
      <div className="stock-row">
        <input className="stock-input flex-1" aria-label="Find products for bulk edit" placeholder="Name, brand, category or style code" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button className="stock-button" onClick={()=>setIds([...new Set([...ids,...styles.map(s=>s.id)])])}>Select matching ({styles.length})</button>
        <button className="stock-button" onClick={()=>setIds([])}>Clear selection</button>
      </div>
      <div className="stock-scroll max-h-60">
        {styles.map(s=><label className="flex items-center gap-3 p-3 border-b border-slate-100" key={s.id}>
          <input type="checkbox" checked={ids.includes(s.id)} onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
          {s.styleCode} · {s.brand} {s.name} · {money(s.retailPriceCents)}</label>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {([['brand','Brand'],['cost','Cost · '+db.settings.currencyCode],['price','Fixed selling price · '+db.settings.currencyCode],
          ['percent','Or change selling price by %'],['point','Reorder point per SKU']] as const).map(([key,name])=>
          <label key={key} className="stock-label">{name}<input className="stock-input" value={fields[key]}
            placeholder={key==='percent'?'e.g. -10':'Keep current'} onChange={e=>setFields({...fields,[key]:e.target.value})}/></label>)}
        <label className="stock-label">Preferred supplier<select className="stock-input" value={fields.supplierId} onChange={e=>setFields({...fields,supplierId:e.target.value})}>
          <option value="">Keep current</option>{base.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
    </>}
    {preview instanceof Error?<p className="stock-muted">{preview.message}</p>:<>
      <p>{ids.length} products selected · {preview.points.length} reorder points changing · {preview.overrides} price overrides preserved</p>
      {review && <>
        <div className="stock-scroll"><table className="stock-table stock-cards"><thead><tr><th>Product</th><th>Brand</th><th>Supplier</th><th>Cost</th><th>Selling price</th></tr></thead>
          <tbody>{preview.rows.map(({old,next})=><tr key={old.id}>
            <td>{old.styleCode} · {old.name}</td><td data-field="Brand">{old.brand} → {next.brand}</td><td data-field="Supplier">{supplier(old.supplierId)} → {supplier(next.supplierId)}</td>
            <td data-field="Cost">{money(old.costPriceCents)} → {money(next.costPriceCents)}</td><td data-field="Selling price">{money(old.retailPriceCents)} → {money(next.retailPriceCents)}</td>
          </tr>)}</tbody></table></div>
        {!!preview.points.length && <details><summary>Reorder points → {fields.point}</summary>
          {preview.points.map(v=><div key={v.id}>{v.sku} · {v.reorderPoint} → {fields.point}</div>)}</details>}
        {preview.rows.some(({next})=>next.retailPriceCents<next.costPriceCents) && <p className="stock-warning">Some selling prices are below cost.</p>}
      </>}
    </>}
    {error && <p role="alert" className="stock-warning">{error}</p>}
    <div className="stock-row">{review && <button className="stock-button" onClick={()=>setReview(false)}>Edit selection</button>}
      <button className="stock-primary" disabled={busy || preview instanceof Error} onClick={async()=>{
        if (!review){setReview(true);setError('');return;}
        if (await save(base,{kind:'BULK_EDIT',ids,fields},'Catalogue updated across branches')) {
          setReview(false);setFields(empty);setIds([]);
        }
      }}>{review?'Apply across branches':'Preview changes'}</button></div>
  </section>;
}
