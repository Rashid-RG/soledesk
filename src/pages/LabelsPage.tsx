import { useLanguage } from '../i18n/language';
import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Trash2 } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { printDocument } from '../domain/print';
import { BoxLabel } from '../components/BoxLabel';
import { formatVariantBadge } from '../domain/posMath';
import { labelBatch, labelsPerSheet, type LabelEntry } from '../domain/counterWorkflow';
import { codeKey, unsafeVariants, whole } from '../domain/stockPlan';

interface LabelsPageProps {
  initialStyleId?: string | null;
  initialDelivery?: string;
}

export const LabelsPage: React.FC<LabelsPageProps> = ({ initialStyleId, initialDelivery }) => {
  const {tr} = useLanguage();
  const { db, activeOperator, updateSettings } = usePOS();
  const sheet = React.useRef<HTMLDivElement>(null);
  const sym = db.settings.currencySymbol;
  const products=useMemo(()=>db.styles.filter(s=>s.active),[db.styles]);
  const byStyle=useMemo(()=>new Map(products.map(s=>[s.id,s])),[products]);
  const [error,setError]=useState('');
  const [scan,setScan]=useState('');
  const [batch,setBatch]=useState(0);
  const [queueLimit,setQueueLimit]=useState(60);
  const [receipt,setReceipt]=useState(initialDelivery ?? '');
  const [position,setPosition]=useState(0);
  const [skuFilter,setSkuFilter]=useState('');
  const proof=React.useRef<HTMLDivElement>(null);
  const preview=React.useRef<HTMLElement>(null);
  const deliveries=db.auditLogs.filter(a=>a.delivery?.storeId===db.settings.activeStoreId);
  const blocked=useMemo(()=>unsafeVariants(db),[db]);
  const variants=useMemo(()=>new Map(db.variants.map(v=>[v.id,v])),[db.variants]);
  const printable=(id:string)=>{
    const v=variants.get(id);
    return !!v && !blocked.has(id) && byStyle.has(v.styleId) &&
      /^[ -~]+$/.test(v.barcode) && v.barcode.trim()===v.barcode;
  };
  const [preset, setPreset] = useState<'50x30' | '60x40' | 'a4_grid'>(db.settings.labelPreset);
  const [showPrice, setShowPrice] = useState(true);
  function deliveryItems(id:string) {
    const row=deliveries.find(a=>a.id===id);
    if (!row?.delivery || new Set(row.delivery.items.map(i=>i.variantId)).size!==row.delivery.items.length ||
      row.delivery.items.some(i=>variants.get(i.variantId)?.sku!==i.sku || !printable(i.variantId) || !whole(i.qty) || !i.qty)) return [];
    return row.delivery.items.map(i=>({variantId:i.variantId,copies:i.qty}));
  }
  const [queue,setQueue]=useState<LabelEntry[]>(()=>initialDelivery ? deliveryItems(initialDelivery) : []);
  const [styleId, setStyleId] = useState(() => initialStyleId ?? variants.get(queue[0]?.variantId)?.styleId ?? products[0]?.id ?? '');
  const [source,setSource]=useState(initialDelivery ?? '');
  const origin=deliveries.find(a=>a.id===source)?.delivery;
  const rewind=()=>{setBatch(0);setPosition(0);setSource('');setError('');};

  useEffect(() => {
    if (initialStyleId) {
      setStyleId(initialStyleId);
    }
  }, [initialStyleId]);

  const activeStyle = products.find((s) => s.id === styleId) ?? products[0];
  const styleVariants = useMemo(
    () => (activeStyle ? db.variants.filter((v) => v.styleId === activeStyle.id) : []),
    [db.variants, activeStyle],
  );

  const {total,batches,page,start,end,labels,valid}=useMemo(()=>labelBatch(queue,preset,batch),[queue,preset,batch]);
  const ready=valid && queue.every(q=>printable(q.variantId));
  const expandedLabels=ready ? labels : [];
  const selected=Math.min(position, Math.max(0,expandedLabels.length-1));
  const selectedPage=Math.floor(selected/labelsPerSheet);
  const sheetCount=Math.ceil(expandedLabels.length/labelsPerSheet);
  const visibleVariants=styleVariants.filter(v=>!skuFilter.trim() ||
    codeKey([v.sku,v.barcode,v.colorway,v.sizeLabel || 'EU '+v.euSize,v.width].join(' ')).includes(codeKey(skuFilter)));
  function label(item:typeof labels[number]) {
    const v=variants.get(item.variantId)!;
    return <BoxLabel key={item.key} v={v} s={byStyle.get(v.styleId)!} preset={preset} sym={sym} showPrice={showPrice}/>;
  }
  function replace(items:typeof queue,delivery='') {
    if (!items.length || items.some(q=>!printable(q.variantId) || !whole(q.copies) || q.copies<1)) {
      setError('No printable batch. Check quantities, archived items, missing or duplicate codes.'); return;
    }
    if(queue.length && !window.confirm('Replace the current print queue?')) return;
    rewind();setSource(delivery);setQueue(items);setQueueLimit(60);
    setStyleId(variants.get(items[0].variantId)!.styleId);
    setSkuFilter('');
  }
  function addVariantToQueue(variantId:string) {
    if (!printable(variantId)) {setError('Check the SKU and barcode in Inventory before printing.');return;}
    rewind();
    setQueue(prev=>prev.some(q=>q.variantId===variantId)?
      prev.map(q=>q.variantId===variantId?{...q,copies:q.copies+1}:q):[...prev,{variantId,copies:1}]);
  }
  function loadDelivery() {
    const items=deliveryItems(receipt);
    if (!items.length) {setError('Check delivery items against current SKUs. Nothing loaded.');return;}
    replace(items,receipt);
  }
  function printBatch(single=false) {
    const target=single?proof.current:sheet.current;
    if (ready && target) printDocument(target,preset);
  }

  return (
    <div className="workspace-page p-3 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            {tr("Barcode Labels & Hang Tags")}
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Print barcode stickers for shoe boxes, bags and accessories.
          </p>
        </div>
        <button
          type="button"
          disabled={expandedLabels.length === 0}
          onClick={()=>printBatch()}
          className="min-h-[42px] px-5 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40"
        >
          <Printer className="w-4 h-4" />
          {tr("Print")} {expandedLabels.length} Label{expandedLabels.length === 1 ? '' : 's'}
        </button>
      </div>

      {source && !queue.length && <p role="alert" className="stock-warning">Delivery labels unavailable. Check the original SKUs in Inventory.</p>}
      {error && <p role="alert" className="stock-warning">{error}</p>}
      {queue.length>0 && !ready && <p role="alert" className="stock-warning">Check copies and item codes before printing.</p>}
      {ready && <div className="batch-bar">
        <div><b>Labels {start+1}–{end} of {total}</b>
          <small>{origin && 'Delivery '+origin.reference+' · '}{preset==='a4_grid'?sheetCount+' A4 sheet'+(sheetCount===1?'':'s')+' · 18 per sheet':'Thermal roll · '+preset.replace('x','×')+' mm'}</small>
        </div>
        <button className="stock-button" onClick={()=>preview.current?.scrollIntoView({block:'start'})}>View preview</button>
        {batches>1 && <div className="stock-row">
        <button className="stock-button" disabled={!page} onClick={()=>{setPosition(0);setBatch(page-1);}}>Previous batch</button>
        <b>Batch {page+1} of {batches} · Print each batch separately</b>
        <button className="stock-button" disabled={page+1>=batches} onClick={()=>{setPosition(0);setBatch(page+1);}}>Next batch</button>
        </div>}
      </div>}
      <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-6 items-start">
        {/* Left Controls */}
        <section className="no-print bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-5">
          <form className="stock-row" onSubmit={e=>{
            e.preventDefault();
            const hit=db.variants.filter(v=>[v.barcode,v.sku].some(c=>codeKey(c)===codeKey(scan)));
            if(hit.length!==1){setError('Scan a unique SKU or barcode. Nothing added.');return;}
            if(printable(hit[0].id)){setStyleId(hit[0].styleId);setSkuFilter('');}
            addVariantToQueue(hit[0].id);setScan('');
          }}>
            <input className="stock-input flex-1" aria-label="Scan label code" placeholder="Scan or type a SKU" value={scan} onChange={e=>setScan(e.target.value)}/>
            <button className="stock-button" disabled={!scan.trim()}>Add</button>
          </form>
          {!!deliveries.length && <div className="space-y-2">
            <label className="stock-label">Goods received<select className="stock-input" value={receipt} onChange={e=>setReceipt(e.target.value)}>
              <option value="">Select delivery</option>
              {deliveries.map(a=><option key={a.id} value={a.id}>{a.detail}</option>)}
            </select></label>
            <button className="stock-button w-full" disabled={!receipt} onClick={loadDelivery}>Load delivery labels</button>
          </div>}
          <div className="space-y-3">
            <div>
              <label htmlFor="label-style-select" className="block text-xs font-medium text-[#4B5563] mb-1">
                Product
              </label>
              <select
                id="label-style-select"
                value={styleId}
                onChange={(e) => {setStyleId(e.target.value);setSkuFilter('');}}
                className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white"
              >
                {products.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.brand} — {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="view-switch label-presets">
                {(
                  [
                    { id: '50x30', label: '50×30mm' },
                    { id: '60x40', label: '60×40mm' },
                    { id: 'a4_grid', label: 'A4 Sheet' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {setPreset(p.id);setBatch(0);setPosition(0);}}
                    aria-pressed={preset===p.id}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {activeOperator.id===db.settings.ownerOperatorId && preset!==db.settings.labelPreset &&
                <button className="text-xs font-semibold text-teal-800 underline" onClick={()=>updateSettings({labelPreset:preset})}>Save as default paper</button>}
              <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5563] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPrice}
                  onChange={(e) => setShowPrice(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E]"
                />
                {tr("Show price")}
              </label>
            </div>

            <p className="stock-muted">Both bulk options include every in-stock size of the selected product.</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={()=>replace(styleVariants.filter(v=>v.stockQty>0).map(v=>({variantId:v.id,copies:1})))}
                className="flex-1 min-h-[44px] rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
              >
                One per in-stock SKU
              </button>
              <button
                type="button"
                onClick={() => {setQueue([]);rewind();}}
                className="min-h-[44px] px-3 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                {tr("Clear")}
              </button>
            </div>
          </div>

          <button className="stock-button w-full" onClick={()=>replace(styleVariants.filter(v=>v.stockQty>0).map(v=>({variantId:v.id,copies:v.stockQty})))}>
            One per unit on hand
          </button>
          <div className="border-t border-[#E2E6EC] pt-4 space-y-2">
            <div className="text-xs font-semibold text-[#4B5563]">
              Add a copy · {visibleVariants.length} variants
            </div>
            <input className="stock-input w-full" aria-label="Filter label sizes" placeholder="Colour, size, width or SKU" value={skuFilter}
              onChange={e=>setSkuFilter(e.target.value)}/>
            <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F3F5] border border-[#E2E6EC] rounded-lg">
              {visibleVariants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => addVariantToQueue(v.id)}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[#ECFDF5] text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#111827] font-numeric">{v.sku}</div>
                    <div className="text-[#6B7280]">
                      {v.colorway} ·{' '}
                      {formatVariantBadge(
                        v.euSize,
                        v.width,
                        db.settings.primarySizeScale,
                        v.sizeLabel,
                        activeStyle?.productType,
                      )}
                    </div>
                  </div>
                  <span className="font-numeric text-[#0F766E] font-medium">+ Add</span>
                </button>
              ))}
            </div>
          </div>

          {queue.length > 0 && (
            <div className="border-t border-[#E2E6EC] pt-4 space-y-2">
              <div className="text-xs font-semibold text-[#4B5563]">
                Print Queue ({total} total)
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1.5">
                {queue.slice(0,queueLimit).map((q) => {
                  const v = variants.get(q.variantId);
                  if (!v) return null;
                  return (
                    <div
                      key={q.variantId}
                      className="flex items-center justify-between gap-2 bg-[#F6F7F9] px-3 py-2 rounded-lg text-xs"
                    >
                      <span className="font-numeric font-medium text-[#111827] truncate">
                        {v.sku}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={q.copies || ''}
                          aria-label={`Copies for ${v.sku}`}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            rewind();
                            setQueue((prev) =>
                              prev.map((x) => (x.variantId === q.variantId ? { ...x, copies: next } : x)),
                            );
                          }}
                          className="w-20 min-h-[44px] text-center font-numeric rounded border border-[#E2E6EC] bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => {rewind();setQueue(prev=>prev.filter(x=>x.variantId!==q.variantId));}}
                          aria-label={`Remove ${v.sku}`}
                          className="p-1 text-[#6B7280] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {queue.length>queueLimit && <button className="stock-button" onClick={()=>setQueueLimit(n=>n+60)}>
                  Show more · {queue.length-queueLimit} SKUs left
                </button>}
              </div>
            </div>
          )}
        </section>

        <section ref={preview} className="label-preview stock-panel">
          <div className="stock-row justify-between">
            <h2 className="stock-title">Print preview</h2>
            {ready && <button className="stock-button" onClick={()=>printBatch(true)}>Print one sample</button>}
          </div>
          {!ready ? <p className="stock-muted">Scan a box, pick a size or load a delivery. Check one sample before printing the batch.</p> : <>
            <div className="label-proof">
              <div ref={proof} data-paper={preset}>{label(expandedLabels[selected])}</div>
            </div>
            <div className="stock-row justify-between">
              <button className="stock-button" disabled={!selected} onClick={()=>setPosition(selected-1)}>Previous label</button>
              <b>Label {start+selected+1} of {total}</b>
              <button className="stock-button" disabled={selected+1>=expandedLabels.length} onClick={()=>setPosition(selected+1)}>Next label</button>
            </div>
            {preset==='a4_grid' && <>
              <div className="stock-row justify-between">
                <strong>Sheet {selectedPage+1} of {sheetCount} · Select a position to inspect</strong>
                {sheetCount>1 && <div className="view-switch">
                  {Array.from({length:sheetCount},(_,i)=><button key={i} aria-pressed={selectedPage===i}
                    onClick={()=>setPosition(i*labelsPerSheet)}>Sheet {i+1}</button>)}
                </div>}
              </div>
              <div className="label-map">
                {Array.from({length:labelsPerSheet},(_,n)=>{
                  const index=selectedPage*labelsPerSheet+n;
                  const entry=expandedLabels[index];
                  if(!entry) return <div key={index}/>;
                  const v=variants.get(entry.variantId)!;
                  return <button key={index} aria-pressed={index===selected} onClick={()=>setPosition(index)}>
                    <b>{start+index+1}</b> {v.sku}
                  </button>;
                })}
              </div>
            </>}
            <p className="stock-muted">Use actual size in the print dialog. A sample prints one label from the top left. Check the barcode and alignment before printing the full batch.</p>
            <button className="stock-primary w-full" onClick={()=>printBatch()}>Print batch · {expandedLabels.length} {expandedLabels.length===1?'label':'labels'}</button>
            {/* Separate the bounded print source from the on-screen controls and sample. */}
            <div ref={sheet} className="label-source" aria-hidden="true">
              {preset==='a4_grid' ? Array.from({length:sheetCount},(_,i)=>
                <div className="label-paper-page" key={i}>
                  {expandedLabels.slice(i*labelsPerSheet,(i+1)*labelsPerSheet).map(label)}
                </div>) : expandedLabels.map(label)}
            </div>
          </>}
        </section>
      </div>
    </div>
  );
};
