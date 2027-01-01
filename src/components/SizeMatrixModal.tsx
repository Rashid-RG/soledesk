import { useLanguage } from '../i18n/language';
import React, { useMemo, useState } from 'react';
import { X, Footprints, ShoppingBag, Package } from 'lucide-react';
import type { ShoeStyle, ShoeVariant, SizeScale } from '../types/pos';
import { SCALE_LABELS, WIDTH_SHORT_CODES, sizeColumns } from '../domain/sizes';
import { formatMoney } from '../domain/posMath';

interface SizeMatrixModalProps {
  style: ShoeStyle;
  variants: ShoeVariant[];
  currencySymbol: string;
  initialScale: SizeScale;
  initialVariant?: ShoeVariant;
  reserved?: ReadonlyMap<string, number>;
  onClose: () => void;
  onSelectVariant: (variant: ShoeVariant) => void;
  titlePrefix?: string;
  allowOutOfStock?: boolean;
}

export const SizeMatrixModal: React.FC<SizeMatrixModalProps> = ({
  style,
  variants,
  currencySymbol,
  initialScale,
  initialVariant,
  reserved,
  onClose,
  onSelectVariant,
  titlePrefix,
  allowOutOfStock = false,
}) => {
  const {tr} = useLanguage();
  const isFootwear = (style.productType ?? 'FOOTWEAR') === 'FOOTWEAR';
  const [scale, setScale] = useState<SizeScale>(initialScale);
  const [wanted, setWanted] = useState('');
  const [widthFilter, setWidthFilter] = useState('');
  const boxes = useMemo(() => variants.filter(v => v.styleId === style.id), [variants, style.id]);
  const remaining = (v: ShoeVariant) => Math.max(0, v.stockQty - (reserved?.get(v.id) ?? 0));
  const [selectedColor, setSelectedColor] = useState(() => initialVariant?.colorway ??
    boxes.find(v => remaining(v) > 0)?.colorway ?? style.colorways[0] ?? '');
  const allColumns = sizeColumns(style, scale, boxes);
  const filter = allColumns.find(col => col.label === wanted);
  const matches = (v: ShoeVariant) => (!filter || filter.matches(v)) && (!widthFilter || v.width === widthFilter);
  const stock = new Map<string, number>();
  for (const v of boxes) if (matches(v)) stock.set(v.colorway, (stock.get(v.colorway) ?? 0) + remaining(v));
  const styleVariants = boxes.filter(v => v.colorway === selectedColor && matches(v));
  const columns = filter ? [filter] : allColumns;
  const sizeLabels = columns.map(c => c.label);

  const lookupLabel = (label: string, width: ShoeVariant['width']) =>
    styleVariants.find((v) => (v.sizeLabel || 'One Size') === label && v.width === width);

  const price = styleVariants[0]?.priceOverrideCents ?? style.retailPriceCents;
  const pricesVary = styleVariants.some(v => (v.priceOverrideCents ?? style.retailPriceCents) !== price);
  const totalInColor = stock.get(selectedColor) ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${style.name} ${isFootwear ? 'size matrix' : 'variant matrix'}`}
    >
      <div className="pair-picker w-full max-w-3xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl max-h-[94dvh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 sticky top-0 z-10 bg-white px-4 py-3 border-b border-[#E2E6EC]">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-12 rounded-lg overflow-hidden bg-[#EEF1F5] shrink-0 flex items-center justify-center">
              {style.imageUrl ? (
                <img
                  src={style.imageUrl}
                  alt={style.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : style.productType === 'BAG' ? (
                <ShoppingBag className="w-6 h-6 text-[#6B7280]" />
              ) : isFootwear ? (
                <Footprints className="w-6 h-6 text-[#6B7280]" />
              ) : (
                <Package className="w-6 h-6 text-[#6B7280]" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-[#111827] truncate">
                {titlePrefix ? `${titlePrefix}: ` : ''}
                {style.name}
              </h2>
              <p className="text-xs text-[#6B7280] flex items-center gap-2 mt-0.5 flex-wrap">
                <span>{style.brand}</span>
                <span aria-hidden="true">·</span>
                <span>{style.category}</span>
                <span aria-hidden="true">·</span>
                <span>{style.group}</span>
                <span aria-hidden="true">·</span>
                <span className="font-numeric text-[#111827] font-medium">
                  {pricesVary ? 'See prices below' : formatMoney(price, currencySymbol)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close variant matrix"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5] hover:text-[#111827] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isFootwear && (
          <div className="pair-filters">
            <label>{tr('Box size')}
              <select value={wanted} onChange={e=>setWanted(e.target.value)}>
                <option value="">{tr('All sizes')}</option>
                {allColumns.map(col=><option key={col.label} value={col.label}>{col.label} {col.guide}</option>)}
              </select>
            </label>
            <label>{tr('Width')}
              <select value={widthFilter} onChange={e=>setWidthFilter(e.target.value)}>
                <option value="">{tr('All widths')}</option>
                {style.widths.map(w=><option key={w}>{w}</option>)}
              </select>
            </label>
            {(wanted || widthFilter) && <button className="stock-button" onClick={()=>{setWanted('');setWidthFilter('');}}>{tr('Clear filters')}</button>}
          </div>
        )}
        {/* Colorway & Size Scale Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[#F6F7F9] border-b border-[#E2E6EC]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-medium text-[#6B7280] mr-1">{tr("Colorway")}</span>
            {style.colorways.map((color) => (
              <button
                key={color} aria-label={color} aria-description={(stock.get(color) ?? 0) + " available"} aria-pressed={selectedColor === color}
                type="button"
                onClick={() => setSelectedColor(color)}
                className={`min-h-[44px] px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedColor === color
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#4B5563] border-[#E2E6EC] hover:border-[#9CA3AF]'
                }`}
              >
                {color} <span className="colour-qty">{stock.get(color) ?? 0}</span>
              </button>
            ))}
          </div>

          {isFootwear && style.euSizes.length > 0 && (
            <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
              {(['EU', 'US_M', 'US_W', 'UK'] as SizeScale[]).map((s) => (
                <button
                  key={s} aria-pressed={scale === s}
                  type="button"
                  onClick={() => setScale(s)}
                  className={`min-h-[44px] px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    scale === s
                      ? 'bg-[#0F766E] text-white'
                      : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F6F7F9]'
                  }`}
                >
                  {SCALE_LABELS[s]}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Matrix Grid */}
        <div className="p-4">
          <div className="flex items-center justify-between mb-3 text-xs text-[#6B7280] gap-3 flex-wrap">
            <span>
              Tap a {isFootwear ? 'pair' : 'variant'} to select ·{' '}
              <strong className="text-[#111827] font-numeric">{totalInColor}</strong>{' '}
              {isFootwear ? 'pairs' : 'units'} available in {selectedColor}
            </span>
            <span className="flex items-center gap-3">
              <span>{tr("Green: In Stock")}</span>
              <span aria-hidden="true">·</span>
              <span>{tr("Amber: Low")}</span>
              <span aria-hidden="true">·</span>
              <span>{tr("Muted: Out")}</span>
            </span>
          </div>

          {!totalInColor && !allowOutOfStock && <p className="stock-warning mb-3">No units left in this colour for the selected options. Check another colour or size.</p>}
          {isFootwear ? (
            <div className="space-y-3 ">
              {style.widths.filter(w=>!widthFilter || widthFilter === w).map((width) => (
                <div key={width} className="grid sm:grid-cols-[100px_1fr] items-center gap-2">
                  <div className="text-left">
                    <div className="text-sm font-semibold text-[#111827]">{width}</div>
                    <div className="text-xs text-[#6B7280] font-numeric">
                      Code {(WIDTH_SHORT_CODES as Record<string, string>)[width] ?? width.slice(0, 3).toUpperCase()}
                    </div>
                  </div>
                  <div
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%,88px), 1fr))` }}
                  >
                    {columns.map(col => {
                      const variant = styleVariants.find(v => v.width === width && col.matches(v));
                      if (!variant) {
                        return (
                          <div
                            key={col.label}
                            className="h-[58px] rounded-lg border border-dashed border-[#E2E6EC] bg-[#F6F7F9]"
                          />
                        );
                      }
                      const left = remaining(variant);
                      const isOut = left <= 0;
                      const isLow = left > 0 && left <= variant.reorderPoint;
                      const disabled = isOut && !allowOutOfStock;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onSelectVariant(variant)}
                          title={variant.sku}
                          aria-label={`${style.name} ${selectedColor} ${col.label} ${col.guide} ${left} left · ${width}`}
                          className={`${initialVariant?.id === variant.id ? 'ring-2 ring-teal-600 ring-offset-1' : ''} min-h-[58px] flex flex-col items-center justify-center rounded-lg border transition-all active:scale-[0.97] ${
                            disabled
                              ? 'bg-[#F6F7F9] border-[#E2E6EC] text-[#9CA3AF] cursor-not-allowed'
                              : isLow
                                ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E] hover:border-[#D97706]'
                                : 'bg-white border-[#CBD5E1] text-[#111827] hover:border-[#0F766E] hover:bg-[#ECFDF5]'
                          }`}
                        >
                          <span className="text-sm font-bold font-numeric leading-tight">
                            {col.label}
                          </span>
                          {col.guide && <span className="text-xs">{col.guide}</span>}
                          <span
                            className={`mt-1 text-[11px] font-medium font-numeric leading-none ${
                              disabled ? 'text-[#9CA3AF]' : isLow ? 'text-[#B45309]' : 'text-[#15803D]'
                            }`}
                          >
                            {isOut ? (reserved?.has(variant.id) ? 'In basket' : 'Sold out') : `${left} left`}
                          </span>
                          {pricesVary && <span className="my-1 text-[11px] break-all">
                            {formatMoney(variant.priceOverrideCents ?? style.retailPriceCents, currencySymbol)}
                          </span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {style.widths.map((finish) => (
                <div key={finish} className="grid sm:grid-cols-[120px_1fr] items-center gap-3">
                  <div className="text-left">
                    <div className="text-sm font-semibold text-[#111827]">{finish}</div>
                    <div className="text-xs text-[#6B7280]">Finish / Material</div>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {sizeLabels.map((lbl) => {
                      const variant = lookupLabel(lbl, finish);
                      if (!variant) return null;
                      const left = remaining(variant);
                      const isOut = left <= 0;
                      const isLow = left > 0 && left <= variant.reorderPoint;
                      const disabled = isOut && !allowOutOfStock;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onSelectVariant(variant)}
                          aria-label={`${style.name} ${selectedColor} ${lbl} ${finish}, ${left} in stock`}
                          className={`${initialVariant?.id === variant.id ? 'ring-2 ring-teal-600 ring-offset-1' : ''} min-h-[64px] min-w-0 break-all px-4 flex flex-col items-center justify-center rounded-lg border transition-all active:scale-[0.97] ${
                            disabled
                              ? 'bg-[#F6F7F9] border-[#E2E6EC] text-[#9CA3AF] cursor-not-allowed'
                              : isLow
                                ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E] hover:border-[#D97706]'
                                : 'bg-white border-[#CBD5E1] text-[#111827] hover:border-[#0F766E] hover:bg-[#ECFDF5]'
                          }`}
                        >
                          <span className="text-sm font-bold leading-none">{lbl}</span>
                          <span className="mt-1 text-[10px] font-numeric text-[#6B7280]">
                            {variant.sku}
                          </span>
                          <span
                            className={`mt-1 text-[11px] font-medium font-numeric leading-none ${
                              disabled ? 'text-[#9CA3AF]' : isLow ? 'text-[#B45309]' : 'text-[#15803D]'
                            }`}
                          >
                            {isOut ? 'Out of stock' : `${left} in stock`}
                          </span>
                          {pricesVary && <span className="my-1 text-[11px] break-all">
                            {formatMoney(variant.priceOverrideCents ?? style.retailPriceCents, currencySymbol)}
                          </span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
