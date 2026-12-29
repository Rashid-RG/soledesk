import React, { useMemo, useState } from 'react';
import { X, Footprints, ShoppingBag, Package } from 'lucide-react';
import type { ShoeStyle, ShoeVariant, SizeScale } from '../types/pos';
import { SCALE_LABELS, WIDTH_SHORT_CODES, convertEuSize } from '../domain/sizes';
import { formatMoney } from '../domain/posMath';

interface SizeMatrixModalProps {
  style: ShoeStyle;
  variants: ShoeVariant[];
  currencySymbol: string;
  initialScale: SizeScale;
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
  onClose,
  onSelectVariant,
  titlePrefix,
  allowOutOfStock = false,
}) => {
  const isFootwear = (style.productType ?? 'FOOTWEAR') === 'FOOTWEAR';
  const [selectedColor, setSelectedColor] = useState(style.colorways[0] ?? '');
  const [scale, setScale] = useState<SizeScale>(initialScale);

  const styleVariants = useMemo(
    () => variants.filter((v) => v.styleId === style.id && v.colorway === selectedColor),
    [variants, style.id, selectedColor],
  );

  const sizeLabels = useMemo(() => {
    if (isFootwear) return [];
    if (style.sizeLabels && style.sizeLabels.length > 0) return style.sizeLabels;
    const found = Array.from(new Set(styleVariants.map((v) => v.sizeLabel || 'One Size')));
    return found.length > 0 ? found : ['One Size'];
  }, [isFootwear, style.sizeLabels, styleVariants]);

  const lookupFootwear = (euSize: number, width: ShoeVariant['width']) =>
    styleVariants.find((v) => v.euSize === euSize && v.width === width);

  const lookupLabel = (label: string, width: ShoeVariant['width']) =>
    styleVariants.find((v) => (v.sizeLabel || 'One Size') === label && v.width === width);

  const totalInColor = styleVariants.reduce((sum, v) => sum + v.stockQty, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${style.name} ${isFootwear ? 'size matrix' : 'variant matrix'}`}
    >
      <div className="w-full max-w-3xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E2E6EC]">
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
                  {formatMoney(style.retailPriceCents, currencySymbol)}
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

        {/* Colorway & Size Scale Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-3 bg-[#F6F7F9] border-b border-[#E2E6EC]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-medium text-[#6B7280] mr-1">Colorway</span>
            {style.colorways.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setSelectedColor(color)}
                className={`min-h-[36px] px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedColor === color
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#4B5563] border-[#E2E6EC] hover:border-[#9CA3AF]'
                }`}
              >
                {color}
              </button>
            ))}
          </div>

          {isFootwear && (
            <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
              {(['EU', 'US_M', 'US_W', 'UK'] as SizeScale[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setScale(s)}
                  className={`min-h-[32px] px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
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
        <div className="p-6 overflow-x-auto">
          <div className="flex items-center justify-between mb-3 text-xs text-[#6B7280] gap-3 flex-wrap">
            <span>
              Tap a {isFootwear ? 'pair' : 'variant'} to select ·{' '}
              <strong className="text-[#111827] font-numeric">{totalInColor}</strong>{' '}
              {isFootwear ? 'pairs' : 'units'} available in {selectedColor}
            </span>
            <span className="flex items-center gap-3">
              <span>Green: In Stock</span>
              <span aria-hidden="true">·</span>
              <span>Amber: Low</span>
              <span aria-hidden="true">·</span>
              <span>Muted: Out</span>
            </span>
          </div>

          {isFootwear ? (
            <div className="space-y-3 min-w-[540px]">
              {style.widths.map((width) => (
                <div key={width} className="grid grid-cols-[110px_1fr] items-center gap-3">
                  <div className="text-left">
                    <div className="text-sm font-semibold text-[#111827]">{width}</div>
                    <div className="text-xs text-[#6B7280] font-numeric">
                      Code {(WIDTH_SHORT_CODES as Record<string, string>)[width] ?? width.slice(0, 3).toUpperCase()}
                    </div>
                  </div>
                  <div
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(${style.euSizes.length}, minmax(60px, 1fr))` }}
                  >
                    {style.euSizes.map((eu) => {
                      const variant = lookupFootwear(eu, width);
                      if (!variant) {
                        return (
                          <div
                            key={eu}
                            className="h-[58px] rounded-lg border border-dashed border-[#E2E6EC] bg-[#F6F7F9]"
                          />
                        );
                      }
                      const isOut = variant.stockQty <= 0;
                      const isLow = variant.stockQty > 0 && variant.stockQty <= variant.reorderPoint;
                      const disabled = isOut && !allowOutOfStock;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onSelectVariant(variant)}
                          aria-label={`${style.name} ${selectedColor} ${SCALE_LABELS[scale]} ${convertEuSize(eu, scale, style.group)} ${width}, ${variant.stockQty} in stock`}
                          className={`min-h-[58px] flex flex-col items-center justify-center rounded-lg border transition-all active:scale-[0.97] ${
                            disabled
                              ? 'bg-[#F6F7F9] border-[#E2E6EC] text-[#9CA3AF] cursor-not-allowed'
                              : isLow
                                ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E] hover:border-[#D97706]'
                                : 'bg-white border-[#CBD5E1] text-[#111827] hover:border-[#0F766E] hover:bg-[#ECFDF5]'
                          }`}
                        >
                          <span className="text-base font-bold font-numeric leading-none">
                            {convertEuSize(eu, scale, style.group)}
                          </span>
                          <span
                            className={`mt-1 text-[11px] font-medium font-numeric leading-none ${
                              disabled ? 'text-[#9CA3AF]' : isLow ? 'text-[#B45309]' : 'text-[#15803D]'
                            }`}
                          >
                            {isOut ? '0' : `${variant.stockQty} left`}
                          </span>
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
                <div key={finish} className="grid grid-cols-[120px_1fr] items-center gap-3">
                  <div className="text-left">
                    <div className="text-sm font-semibold text-[#111827]">{finish}</div>
                    <div className="text-xs text-[#6B7280]">Finish / Material</div>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {sizeLabels.map((lbl) => {
                      const variant = lookupLabel(lbl, finish);
                      if (!variant) return null;
                      const isOut = variant.stockQty <= 0;
                      const isLow = variant.stockQty > 0 && variant.stockQty <= variant.reorderPoint;
                      const disabled = isOut && !allowOutOfStock;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onSelectVariant(variant)}
                          aria-label={`${style.name} ${selectedColor} ${lbl} ${finish}, ${variant.stockQty} in stock`}
                          className={`min-h-[64px] min-w-[140px] px-4 flex flex-col items-center justify-center rounded-lg border transition-all active:scale-[0.97] ${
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
                            {isOut ? 'Out of stock' : `${variant.stockQty} in stock`}
                          </span>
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
