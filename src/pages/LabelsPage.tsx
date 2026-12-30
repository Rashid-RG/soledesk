import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Trash2 } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { printDocument } from '../domain/print';
import { BarcodeSvg } from '../components/BarcodeSvg';
import { formatMoney, formatVariantBadge } from '../domain/posMath';
import { box, codeKey, unsafeVariants, whole } from '../domain/stockPlan';

interface LabelsPageProps {
  initialStyleId?: string | null;
}

export const LabelsPage: React.FC<LabelsPageProps> = ({ initialStyleId }) => {
  const { db, activeOperator, updateSettings } = usePOS();
  const sheet = React.useRef<HTMLDivElement>(null);
  const sym = db.settings.currencySymbol;
  const products=db.styles.filter(s=>s.active);
  const [styleId, setStyleId] = useState(initialStyleId ?? products[0]?.id ?? '');
  const [error,setError]=useState('');
  const [scan,setScan]=useState('');
  const [batch,setBatch]=useState(0);
  const [receipt,setReceipt]=useState('');
  const deliveries=db.auditLogs.filter(a=>a.delivery?.storeId===db.settings.activeStoreId);
  const blocked=useMemo(()=>unsafeVariants(db),[db]);
  const variants=useMemo(()=>new Map(db.variants.map(v=>[v.id,v])),[db.variants]);
  const printable=(id:string)=>{
    const v=variants.get(id);
    return !!v && !blocked.has(id) && products.some(s=>s.id===v.styleId) &&
      /^[ -~]+$/.test(v.barcode) && v.barcode.trim()===v.barcode;
  };
  const [preset, setPreset] = useState<'50x30' | '60x40' | 'a4_grid'>(db.settings.labelPreset);
  const [showPrice, setShowPrice] = useState(true);
  const [queue, setQueue] = useState<Array<{ variantId: string; copies: number }>>([]);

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

  const total=queue.reduce((n,q)=>n+q.copies,0);
  const perBatch=preset==='a4_grid'?54:50;
  const batches=Math.ceil(total/perBatch);
  const page=Math.min(batch,Math.max(0,batches-1));
  const ready=whole(total) && total>0 && queue.every(q=>printable(q.variantId) && whole(q.copies) && q.copies>0);
  function replace(items:typeof queue) {
    if (!items.length || items.some(q=>!printable(q.variantId) || !whole(q.copies) || q.copies<1)) {
      setError('No printable batch. Check quantities, archived items, missing or duplicate codes.'); return;
    }
    if(queue.length && !window.confirm('Replace the current print queue?')) return;
    setBatch(0); setQueue(items); setError('');
  }
  function addVariantToQueue(variantId:string) {
    if (!printable(variantId)) {setError('Check the SKU and barcode in Inventory before printing.');return;}
    setError('');
    setQueue(prev=>prev.some(q=>q.variantId===variantId)?
      prev.map(q=>q.variantId===variantId?{...q,copies:q.copies+1}:q):[...prev,{variantId,copies:1}]);
  }
  function loadDelivery() {
    const row=deliveries.find(a=>a.id===receipt);
    if (!row?.delivery || row.delivery.items.some(i=>variants.get(i.variantId)?.sku!==i.sku)) {
      setError('Check delivery items against current SKUs.');return;
    }
    replace(row.delivery.items.map(i=>({variantId:i.variantId,copies:i.qty})));
  }
  // Render one bounded batch, even when a shop loads thousands of boxes.
  const expandedLabels=useMemo(()=>{
    const out:{key:string;variantId:string}[]=[];
    if (!ready) return out;
    let start=0;
    for (const q of queue) {
      const end=start+q.copies;
      for(let i=Math.max(start,page*perBatch);i<Math.min(end,(page+1)*perBatch);i++)
        out.push({key:String(i),variantId:q.variantId});
      start=end;
    }
    return out;
  },[queue,ready,page,perBatch]);

  const handlePrint = () => {
    if(!ready) return;
    if (activeOperator.id === db.settings.ownerOperatorId && preset !== db.settings.labelPreset) {
      updateSettings({ labelPreset: preset });
    }
    if (sheet.current) printDocument(sheet.current, preset);
  };

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Barcode Labels & Hang Tags
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Generate offline Code-128 stickers for shoe boxes, handbags, backpacks, and accessories.
          </p>
        </div>
        <button
          type="button"
          disabled={expandedLabels.length === 0}
          onClick={handlePrint}
          className="min-h-[42px] px-5 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40"
        >
          <Printer className="w-4 h-4" />
          Print {expandedLabels.length} Label{expandedLabels.length === 1 ? '' : 's'}
        </button>
      </div>

      {error && <p role="alert" className="stock-warning">{error}</p>}
      {queue.length>0 && !ready && <p role="alert" className="stock-warning">Check copies and item codes before printing.</p>}
      {batches>1 && ready && <div className="stock-row">
        <button className="stock-button" disabled={!page} onClick={()=>setBatch(page-1)}>Previous batch</button>
        <b>Batch {page+1} of {batches} · Print each batch separately</b>
        <button className="stock-button" disabled={page+1>=batches} onClick={()=>setBatch(page+1)}>Next batch</button>
      </div>}
      <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-6 items-start">
        {/* Left Controls */}
        <section className="no-print bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-5">
          <form className="stock-row" onSubmit={e=>{
            e.preventDefault();
            const hit=db.variants.filter(v=>[v.barcode,v.sku].some(c=>codeKey(c)===codeKey(scan)));
            if(hit.length!==1){setError('Scan a unique SKU or barcode. Nothing added.');return;}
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
                onChange={(e) => setStyleId(e.target.value)}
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
              <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg">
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
                    onClick={() => {setPreset(p.id);setBatch(0);}}
                    className={`min-h-[44px] px-2.5 text-xs font-medium rounded-md whitespace-nowrap ${
                      preset === p.id ? 'bg-white text-[#111827] shadow-sm' : 'text-[#6B7280]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5563] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPrice}
                  onChange={(e) => setShowPrice(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E]"
                />
                Show price
              </label>
            </div>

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
                onClick={() => {setQueue([]);setBatch(0);setError('');}}
                className="min-h-[44px] px-3 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                Clear
              </button>
            </div>
          </div>

          <button className="stock-button w-full" onClick={()=>replace(styleVariants.filter(v=>v.stockQty>0).map(v=>({variantId:v.id,copies:v.stockQty})))}>
            One per unit on hand
          </button>
          <div className="border-t border-[#E2E6EC] pt-4 space-y-2">
            <div className="text-xs font-semibold text-[#4B5563]">
              Tap SKU to add copy ({styleVariants.length} variants)
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F3F5] border border-[#E2E6EC] rounded-lg">
              {styleVariants.map((v) => (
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
                {queue.map((q) => {
                  const v = db.variants.find((x) => x.id === q.variantId);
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
                            setQueue((prev) =>
                              prev.map((x) => (x.variantId === q.variantId ? { ...x, copies: next } : x)),
                            );
                          }}
                          className="w-20 min-h-[44px] text-center font-numeric rounded border border-[#E2E6EC] bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setQueue((prev) => prev.filter((x) => x.variantId !== q.variantId))}
                          aria-label={`Remove ${v.sku}`}
                          className="p-1 text-[#6B7280] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right Live Sheet Preview (print target) */}
        <section className="print-only bg-white border border-[#E2E6EC] rounded-xl p-6">
          <div className="no-print flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#111827]">
              Print Preview — {preset === 'a4_grid' ? 'A4 3-Column Sheet' : `${preset.replace('x', '×')}mm Thermal Roll`}
            </h2>
            <span className="text-xs text-[#6B7280] font-numeric">Code-128B · Vector SVG</span>
          </div>

          {expandedLabels.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#6B7280]">
              Add shoe sizes from the left list to preview box barcode labels.
            </div>
          ) : (
            <div
              ref={sheet}
              className={`grid gap-3 ${
                preset === 'a4_grid'
                  ? 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3'
                  : 'grid-cols-1 xl:grid-cols-2'
              }`}
            >
              {expandedLabels.map((item) => {
                const v = db.variants.find((x) => x.id === item.variantId);
                const s = v ? db.styles.find((st) => st.id === v.styleId) : undefined;
                if (!v || !s) return null;
                return (
                  <div
                    key={item.key}
                    className={`label-sheet-print border border-[#111827]/20 rounded-md bg-white flex flex-col justify-between ${
                      preset === '50x30' ? 'p-3' : 'p-4'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#4B5563]">
                          {s.brand}
                        </div>
                        <div className="text-sm font-bold text-[#111827] leading-tight truncate">
                          {s.name}
                        </div>
                        <div className="text-[11px] text-[#4B5563] mt-0.5 break-words">
                          {v.colorway} · {v.width}
                        </div>
                      </div>
                      {showPrice && (
                        <div className="text-base font-bold font-numeric text-[#111827] shrink-0">
                          {formatMoney(v.priceOverrideCents ?? s.retailPriceCents, sym)}
                        </div>
                      )}
                    </div>

                    <div className="mt-2 py-1 border-y border-dashed border-[#CBD5E1] text-[10px] font-numeric font-semibold text-[#111827] text-center break-all">
                      {box(v)} · {v.sku}
                    </div>

                    <div className="mt-2">
                      <BarcodeSvg value={v.barcode} height={preset === '50x30' ? 32 : 42} className="w-full" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
