import React from 'react';
import {BarcodeSvg} from './BarcodeSvg';
import {formatMoney} from '../domain/posMath';
import {box} from '../domain/stockPlan';
import type {ShoeStyle,ShoeVariant,StoreSettings} from '../types/pos';

export function BoxLabel({v,s,preset,sym,showPrice}:{
  v:Pick<ShoeVariant,'colorway'|'width'|'priceOverrideCents'|'sizeLabel'|'euSize'|'sku'|'barcode'>;
  s:Pick<ShoeStyle,'name'|'brand'|'retailPriceCents'>;
  preset:StoreSettings['labelPreset'];sym:string;showPrice:boolean;
}) {
  return (
    <div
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
          <div className="box-price text-base font-bold font-numeric text-[#111827] shrink-0">
            {formatMoney(v.priceOverrideCents ?? s.retailPriceCents, sym)}
          </div>
        )}
      </div>

      <div className="mt-2 py-1 border-y border-dashed border-[#CBD5E1] text-[10px] font-numeric font-semibold text-[#111827] text-center break-all">
        <strong className="box-size">{box(v)}</strong> · {v.sku}
      </div>

      <div className="mt-2">
        <BarcodeSvg value={v.barcode} height={preset === '50x30' ? 32 : 42} className="w-full" />
      </div>
    </div>
  );
}
