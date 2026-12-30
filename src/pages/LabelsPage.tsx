import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Trash2 } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { printDocument } from '../domain/print';
import { BarcodeSvg } from '../components/BarcodeSvg';
import { formatMoney, formatVariantBadge } from '../domain/posMath';
import { formatMultiScaleSize } from '../domain/sizes';

interface LabelsPageProps {
  initialStyleId?: string | null;
}

export const LabelsPage: React.FC<LabelsPageProps> = ({ initialStyleId }) => {
  const { db, activeOperator, updateSettings } = usePOS();
  const sheet = React.useRef<HTMLDivElement>(null);
  const sym = db.settings.currencySymbol;
  const [styleId, setStyleId] = useState(initialStyleId ?? db.styles[0]?.id ?? '');
  const [preset, setPreset] = useState<'50x30' | '60x40' | 'a4_grid'>(db.settings.labelPreset);
  const [showPrice, setShowPrice] = useState(true);
  const [queue, setQueue] = useState<Array<{ variantId: string; copies: number }>>([]);

  useEffect(() => {
    if (initialStyleId) {
      setStyleId(initialStyleId);
    }
  }, [initialStyleId]);

  const activeStyle = db.styles.find((s) => s.id === styleId) ?? db.styles[0];
  const styleVariants = useMemo(
    () => (activeStyle ? db.variants.filter((v) => v.styleId === activeStyle.id) : []),
    [db.variants, activeStyle],
  );

  const addVariantToQueue = (variantId: string) => {
    setQueue((prev) => {
      const hit = prev.find((q) => q.variantId === variantId);
      if (hit) {
        return prev.map((q) => (q.variantId === variantId ? { ...q, copies: q.copies + 1 } : q));
      }
      return [...prev, { variantId, copies: 1 }];
    });
  };

  const addAllInStock = () => {
    const items = styleVariants
      .filter((v) => v.stockQty > 0)
      .map((v) => ({ variantId: v.id, copies: Math.min(v.stockQty, 3) }));
    setQueue(items);
  };

  const expandedLabels = useMemo(() => {
    const out: Array<{ key: string; variantId: string }> = [];
    queue.forEach((q) => {
      for (let i = 0; i < q.copies; i++) {
        out.push({ key: `${q.variantId}-${i}`, variantId: q.variantId });
      }
    });
    return out;
  }, [queue]);

  const handlePrint = () => {
    if (activeOperator.id === db.settings.ownerOperatorId && preset !== db.settings.labelPreset) {
      updateSettings({ labelPreset: preset });
    }
    if (sheet.current) printDocument(sheet.current, preset);
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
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

      <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-6 items-start">
        {/* Left Controls */}
        <section className="no-print bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-5">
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
                {db.styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.brand} — {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg">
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
                    onClick={() => setPreset(p.id)}
                    className={`min-h-[32px] px-2.5 text-xs font-medium rounded-md whitespace-nowrap ${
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
                onClick={addAllInStock}
                className="flex-1 min-h-[36px] rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
              >
                Load In-Stock Sizes
              </button>
              <button
                type="button"
                onClick={() => setQueue([])}
                className="min-h-[36px] px-3 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                Clear
              </button>
            </div>
          </div>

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
                Print Queue ({expandedLabels.length} total)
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
                          max={50}
                          value={q.copies}
                          aria-label={`Copies for ${v.sku}`}
                          onChange={(e) => {
                            const next = Math.min(50, Math.max(1, Number.parseInt(e.target.value, 10) || 1));
                            setQueue((prev) =>
                              prev.map((x) => (x.variantId === q.variantId ? { ...x, copies: next } : x)),
                            );
                          }}
                          className="w-12 h-7 text-center font-numeric rounded border border-[#E2E6EC] bg-white"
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
                  ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
                  : 'grid-cols-1 sm:grid-cols-2'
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
                        <div className="text-[11px] text-[#4B5563] mt-0.5">
                          {v.colorway} · {v.width}
                        </div>
                      </div>
                      {showPrice && (
                        <div className="text-base font-bold font-numeric text-[#111827] shrink-0">
                          {formatMoney(v.priceOverrideCents ?? s.retailPriceCents, sym)}
                        </div>
                      )}
                    </div>

                    <div className="mt-2 py-1 border-y border-dashed border-[#CBD5E1] text-[10px] font-numeric font-semibold text-[#111827] text-center">
                      {(s.productType ?? 'FOOTWEAR') === 'FOOTWEAR' && v.euSize > 0
                        ? v.sizeLabel || formatMultiScaleSize(v.euSize, s.group)
                        : `${v.sizeLabel || 'One Size'} · ${v.width} · ${s.category}`}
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
