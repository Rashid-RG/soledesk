import { useLanguage } from '../i18n/language';
import React, { useMemo, useState } from 'react';
import { usePOS } from '../context/POSContext';
import { box, offsetDay, planStock, whole, type StockRow } from '../domain/stockPlan';
import { formatMoney, parsePaymentCents } from '../domain/posMath';
import type { PurchaseOrder } from '../types/pos';
import { Item, matches, useStockPost } from './StockCommon';

export function PurchaseEditor({initial,close}:{initial?:StockRow[];close:()=>void}) {
  const {tr} = useLanguage();
  const {db,activeStore}=usePOS();
  const [base]=useState(db);
  const {rows,today}=useMemo(()=>planStock(base),[base]);
  const {save,busy,error,setError}=useStockPost();
  const [supplierId,setSupplier]=useState(initial?.[0]?.supplier?.id ?? base.suppliers[0]?.id ?? '');
  const expectedFor=(id:string)=>{
    const days=base.suppliers.find(s=>s.id===id)?.leadTimeDays;
    return offsetDay(today,days!=null && whole(days) && days<=365?days:7);
  };
  const [expected,setExpected]=useState(()=>expectedFor(supplierId));
  const [notes,setNotes]=useState('');
  const [query,setQuery]=useState('');
  const [qty,setQty]=useState<Record<string,string>>(()=>Object.fromEntries((initial ?? []).map(r=>[r.v.id,String(r.order)])));
  const [costs,setCosts]=useState<Record<string,string>>({});
  const [review,setReview]=useState(!!initial);
  const [limit,setLimit]=useState(60);
  const [scannedId, setScannedId] = useState<string>();
  const quantityFields = React.useRef(new Map<string, HTMLInputElement>());
  const focusQuantity = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const code = query.trim().toLowerCase();
    if (!code) return;
    const exact = rows.filter(({v}) => [v.sku,v.barcode].some(value => value?.toLowerCase() === code));
    if (exact.length !== 1 || exact[0].review) return;
    // Narrow the list before moving focus, even for an item beyond the first page.
    setScannedId(exact[0].v.id);
    setQuery(exact[0].v.sku);
    requestAnimationFrame(() => {
      const field = quantityFields.current.get(exact[0].v.id);
      field?.focus();
      field?.select();
    });
  };
  const selected=rows.filter(r=>!!qty[r.v.id] && qty[r.v.id]!=='0');
  const [reviewIds,setReviewIds]=useState(()=>new Set(initial?.map(r=>r.v.id)));
  const visible=review?rows.filter(r=>reviewIds.has(r.v.id)):rows.filter(r=>scannedId ? r.v.id === scannedId : matches(r,query));
  const cost=(r:StockRow)=>costs[r.v.id] ?? (r.style.costPriceCents/100).toFixed(2);
  const lines=selected.map(r=>({id:r.v.id,qty:/^\d+$/.test(qty[r.v.id])?Number(qty[r.v.id]):NaN,cost:parsePaymentCents(cost(r))}));
  const total=lines.reduce((n,l)=>n+l.qty*l.cost,0);
  const valid=!!lines.length && whole(total) && lines.every(l=>l.qty>0 && whole(l.qty) && whole(l.cost)) &&
    !selected.some(r=>r.review) && !!supplierId && !!expected;
  const mismatched=selected.filter(r=>r.supplier && r.supplier.id!==supplierId);
  return <div className="stock-dialog" role="dialog" aria-modal="true" aria-label="Create purchase order"><div>
    <div className="stock-row justify-between"><h2 className="stock-title">{review?tr('Review purchase order'):tr('Create Purchase Order')} · {activeStore.code}</h2>
      <button className="stock-button" disabled={busy} onClick={close}>{tr("Cancel")}</button></div>
    <div className="stock-row">
      <label className="stock-label flex-1 min-w-[150px]">{tr("Supplier")}<select className="stock-input" value={supplierId}
        onChange={e=>{setSupplier(e.target.value);setExpected(expectedFor(e.target.value));}}>
        {base.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="stock-label">{tr("Expected delivery")}<input className="stock-input" type="date" value={expected} onChange={e=>setExpected(e.target.value)}/></label>
    </div>
    {review?<p>Check all selected sizes, quantities and unit costs. Issuing an order leaves stock unchanged.</p>:
      <input className="stock-input w-full" aria-label={tr('Find order items')} placeholder={tr('Search all products, box sizes, colours or codes')} value={query} onKeyDown={focusQuantity} onChange={e=>{setScannedId(undefined);setQuery(e.target.value);}}/>}
    <div className="stock-scroll max-h-[40dvh]">
      {visible.slice(0,review?visible.length:limit).map(r=><div key={r.v.id} className="stock-row p-3 border-b border-slate-100">
        <div className="flex-1"><Item r={r}/><div className="stock-muted">{r.review?'Check inventory first':r.v.stockQty+' on hand · '+r.inbound+' inbound'}</div></div>
        <label className="stock-label">{tr("Units")}<input className="stock-input w-20" aria-label={'Order quantity for '+r.v.sku} inputMode="numeric" placeholder="0"
          ref={field => { if (field) quantityFields.current.set(r.v.id,field); else quantityFields.current.delete(r.v.id); }}
          disabled={r.review} value={qty[r.v.id] ?? ''} onChange={e=>setQty({...qty,[r.v.id]:e.target.value})}/></label>
        <label className="stock-label">{tr('Unit cost')} · {db.settings.currencyCode}<input className="stock-input w-32" aria-label={'Unit cost for '+r.v.sku} inputMode="decimal"
          value={cost(r)} onChange={e=>setCosts({...costs,[r.v.id]:e.target.value})}/></label>
      </div>)}
      {!visible.length && <p className="p-4">No items selected or matching this search.</p>}
      {!review && limit<visible.length && <button className="stock-button" onClick={()=>setLimit(limit+60)}>{tr("Show more items")}</button>}
    </div>
    <input className="stock-input w-full" aria-label="Order notes" placeholder="Supplier notes or agreed terms" value={notes} onChange={e=>setNotes(e.target.value)}/>
    {!!mismatched.length && <div className="stock-warning">{mismatched.length} items have another preferred supplier. Check before issuing.</div>}
    {!valid && lines.length>0 && <p role="alert">Check the supplier, date, whole quantities and costs.</p>}
    {error && <p role="alert" className="stock-warning">{error}</p>}
    <div className="stock-row justify-between">
      <b>{lines.length} SKUs · {valid?lines.reduce((n,l)=>n+l.qty,0)+' units · '+formatMoney(total,db.settings.currencySymbol):'Check order'}</b>
      {review && <button className="stock-button" onClick={()=>setReview(false)}>{tr("Edit items")}</button>}
      <button className="stock-primary" disabled={busy||!valid} onClick={async()=>{
        if (!review) {setReviewIds(new Set(selected.map(r=>r.v.id)));setReview(true);setError('');return;}
        if (await save(base,{kind:'PO_CREATED',supplierId,lines,expected,notes},'Purchase order issued. See Suppliers.')) close();
      }}>{review?tr('Issue Purchase Order'):tr('Review order')}</button>
    </div>
  </div></div>;
}

export function ReceiveEditor({po,close}:{po:PurchaseOrder;close:()=>void}) {
  const {tr} = useLanguage();
  const {db,activeStore}=usePOS();
  const [base]=useState(db);
  const [qty,setQty]=useState<Record<string,string>>({});
  const [ref,setRef]=useState('');
  const [review,setReview]=useState(false);
  const {save,busy,error}=useStockPost();
  const lines=po.lines.filter(l=>l.orderedQty>l.receivedQty);
  const quantities=Object.fromEntries(lines.map(l=>{
    const value=qty[l.variantId] || '0';
    return [l.variantId,/^\d+$/.test(value)?Number(value):NaN];
  }));
  const units=lines.reduce((n,l)=>n+quantities[l.variantId],0);
  const cost=lines.reduce((n,l)=>n+quantities[l.variantId]*l.unitCostCents,0);
  const valid=whole(units) && units>0 && whole(cost) && lines.every(l=>quantities[l.variantId]<=l.orderedQty-l.receivedQty);
  return <div className="stock-dialog" role="dialog" aria-modal="true" aria-label={'Receive '+po.poNumber}><div>
    <h2 className="stock-title">Receive shipment · {po.poNumber}</h2>
    <p>{po.supplierName} → <b>{activeStore.name}</b> · Enter only the good units received today. Leave shortages open.</p>
    <label className="stock-label">Delivery note or unique reference<input className="stock-input" disabled={review} maxLength={80} value={ref} onChange={e=>setRef(e.target.value)}/></label>
    {!review && <button className="stock-button" onClick={()=>setQty(Object.fromEntries(lines.map(l=>[l.variantId,String(l.orderedQty-l.receivedQty)])))}>{tr("Fill all remaining")}</button>}
    <div className="stock-scroll max-h-[40dvh]">
      {lines.filter(l=>!review || quantities[l.variantId]).map(l=><div className="stock-row justify-between p-3 border-b border-slate-100" key={l.variantId}>
        <div><b>{l.styleName}</b> · {l.colorway} · {box(l)} · {l.width}
          <div className="stock-muted">{l.sku} · {l.orderedQty-l.receivedQty} remaining · {formatMoney(l.unitCostCents,db.settings.currencySymbol)} each</div></div>
        <input className="stock-input w-24" inputMode="numeric" aria-label={'Receive quantity for '+l.sku} placeholder="0"
          disabled={review} value={qty[l.variantId] ?? ''} onChange={e=>setQty({...qty,[l.variantId]:e.target.value})}/>
      </div>)}
    </div>
    <p className="font-bold">{valid?units+' units · '+formatMoney(cost,db.settings.currencySymbol):'Enter whole units within the remaining quantity.'}</p>
    {error && <p className="stock-warning" role="alert">{error}</p>}
    <div className="stock-row justify-end">
      <button className="stock-button" onClick={close}>{tr("Cancel")}</button>
      {review && <button className="stock-button" onClick={()=>setReview(false)}>Edit receipt</button>}
      <button className="stock-primary" disabled={!valid || !ref.trim() || busy} onClick={async()=>{
        if (!review) {setReview(true);return;}
        if(await save(base,{kind:'PO_RECEIVED',poId:po.id,quantities,reference:ref},'Delivery saved. Open Labels for this batch.')) close();
      }}>{review?tr('Post to Stock Ledger'):tr('Review receipt')}</button>
    </div>
  </div></div>;
}
