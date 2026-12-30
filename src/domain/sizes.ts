import type { ShoeGroup, ShoeStyle, ShoeVariant, ShoeWidth, SizeScale } from '../types/pos';

export interface SizeConversionRow {
  eu: number;
  usM: number;
  usW: number;
  uk: number;
}

export const ADULT_SIZE_TABLE: SizeConversionRow[] = [
  { eu: 35, usM: 3.5, usW: 5, uk: 2.5 },
  { eu: 36, usM: 4.5, usW: 6, uk: 3.5 },
  { eu: 37, usM: 5, usW: 6.5, uk: 4 },
  { eu: 38, usM: 6, usW: 7.5, uk: 5 },
  { eu: 39, usM: 6.5, usW: 8, uk: 5.5 },
  { eu: 40, usM: 7.5, usW: 9, uk: 6.5 },
  { eu: 41, usM: 8, usW: 9.5, uk: 7 },
  { eu: 42, usM: 9, usW: 10.5, uk: 8 },
  { eu: 43, usM: 9.5, usW: 11, uk: 8.5 },
  { eu: 44, usM: 10.5, usW: 12, uk: 9.5 },
  { eu: 45, usM: 11, usW: 12.5, uk: 10 },
  { eu: 46, usM: 12, usW: 13.5, uk: 11 },
  { eu: 47, usM: 13, usW: 14.5, uk: 12 },
];

export const KIDS_SIZE_TABLE: SizeConversionRow[] = [
  { eu: 28, usM: 10.5, usW: 10.5, uk: 10 },
  { eu: 29, usM: 11.5, usW: 11.5, uk: 11 },
  { eu: 30, usM: 12.5, usW: 12.5, uk: 12 },
  { eu: 31, usM: 13, usW: 13, uk: 12.5 },
  { eu: 32, usM: 1, usW: 1, uk: 13 },
  { eu: 33, usM: 2, usW: 2, uk: 1 },
  { eu: 34, usM: 2.5, usW: 2.5, uk: 2 },
  { eu: 35, usM: 3.5, usW: 3.5, uk: 2.5 },
];

export const WIDTH_SHORT_CODES: Record<ShoeWidth, string> = {
  Narrow: 'B',
  Standard: 'D',
  Wide: 'EE',
  'Extra-Wide': '4E',
};

export const ALL_WIDTHS: ShoeWidth[] = ['Narrow', 'Standard', 'Wide', 'Extra-Wide'];

export const SCALE_LABELS: Record<SizeScale, string> = {
  EU: 'EU',
  US_M: 'US M',
  US_W: 'US W',
  UK: 'UK',
};

export function findSizeRow(euSize: number, group: ShoeGroup = 'Unisex'): SizeConversionRow {
  const table = group === 'Kids' ? KIDS_SIZE_TABLE : ADULT_SIZE_TABLE;
  const exact = table.find((r) => r.eu === euSize);
  if (exact) return exact;
  // Linear fallback approximation for unlisted sizes
  return {
    eu: euSize,
    usM: Math.round((euSize - 33) * 2) / 2,
    usW: Math.round((euSize - 31.5) * 2) / 2,
    uk: Math.round((euSize - 34) * 2) / 2,
  };
}

export function convertEuSize(euSize: number, scale: SizeScale, group: ShoeGroup = 'Unisex'): string {
  const row = findSizeRow(euSize, group);
  switch (scale) {
    case 'EU':
      return `${row.eu}`;
    case 'US_M':
      return `${row.usM}`;
    case 'US_W':
      return `${row.usW}`;
    case 'UK':
      return `${row.uk}`;
  }
}

export function formatSizeLabel(euSize: number, scale: SizeScale, group: ShoeGroup = 'Unisex'): string {
  return `${SCALE_LABELS[scale]} ${convertEuSize(euSize, scale, group)}`;
}

export function formatMultiScaleSize(euSize: number, group: ShoeGroup = 'Unisex'): string {
  const r = findSizeRow(euSize, group);
  return `EU ${r.eu} · US ${group === 'Women' ? r.usW : r.usM} · UK ${r.uk}`;
}


// The box label always wins. Optional guides use known table rows only.
export function sizeColumns(style: ShoeStyle, scale: SizeScale, variants: ShoeVariant[]) {
  const table = style.group === 'Kids' ? KIDS_SIZE_TABLE : ADULT_SIZE_TABLE;
  if (style.euSizes.length) {
    return Array.from(new Set(style.euSizes)).map(eu => ({
      label: style.sizeLabels?.[style.euSizes.indexOf(eu)] ?? 'EU ' + eu,
      guide: scale !== 'EU' && table.some(row => row.eu === eu)
        ? '≈ ' + formatSizeLabel(eu, scale, style.group) : '',
      matches: (v: ShoeVariant) => v.euSize === eu,
    }));
  }
  const labels = style.sizeLabels?.length ? style.sizeLabels : variants.map(v => v.sizeLabel || 'One Size');
  return Array.from(new Set(labels)).map(label => ({
    label, guide: '', matches: (v: ShoeVariant) => (v.sizeLabel || 'One Size') === label,
  }));
}

export function sizeRange(style: ShoeStyle, scale: SizeScale) {
  const cols = sizeColumns(style, scale, []);
  const first = cols[0];
  const last = cols.at(-1);
  if (!first || !last) return 'Check sizes';
  const range = first.label + (cols.length > 1 ? ' – ' + last.label : '');
  return range + (first.guide && last.guide ? ' · ' + first.guide + (cols.length > 1 ? ' – ' + last.guide : '') : '');
}
