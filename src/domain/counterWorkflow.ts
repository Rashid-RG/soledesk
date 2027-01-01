import { matchesStock } from './catalog';
import { box, codeKey, whole } from './stockPlan';
import type { PurchaseOrder, ShoeVariant, StoreSettings } from '../types/pos';

// Resolve against the entire catalogue before narrowing to a supplier, order or branch.
// An archived SKU can still be printed on a box.
export function scanIndex(variants: ShoeVariant[]) {
  const items = new Map<string, ShoeVariant | null>();
  for (const variant of variants) {
    for (const code of [variant.sku, variant.barcode]) {
      const key = codeKey(code);
      if (key) items.set(key, items.has(key) ? null : variant);
    }
  }
  return (value: string) => items.get(codeKey(value)) ?? undefined;
}

export function receiveScan(variant: ShoeVariant | undefined, lines: PurchaseOrder['lines'], draft: Record<string,string>) {
  const line = lines.find(l => l.variantId === variant?.id);
  if (!variant || !line || !matchesStock(variant, line) || box(line) !== box(variant)) {
    return {error:'Scan a unique box from this order. Nothing added.'} as const;
  }
  const entered = draft[line.variantId] || '0';
  const next = Number(entered) + 1;
  if (!/^\d+$/.test(entered) || !whole(next) || next > line.orderedQty - line.receivedQty) {
    return {error:'Check the quantity for ' + line.sku + '. Nothing added.'} as const;
  }
  return {line, next} as const;
}

export type LabelEntry = {variantId:string; copies:number};
export const labelsPerSheet = 18;

// Keep the DOM bounded even for a full delivery. Ranges are zero-based, end exclusive.
export function labelBatch(queue: LabelEntry[], preset: StoreSettings['labelPreset'], requested: number) {
  const capacity = preset === 'a4_grid' ? 3 * labelsPerSheet : 50;
  const total = queue.reduce((n, q) => n + q.copies, 0);
  const valid = whole(total) && total > 0 && queue.every(q => whole(q.copies) && q.copies > 0);
  const batches = valid ? Math.ceil(total / capacity) : 0;
  const page = batches && whole(requested) ? Math.min(requested, batches - 1) : 0;
  const start = page * capacity;
  const end = valid ? Math.min(start + capacity, total) : 0;
  const labels: {key:string; variantId:string}[] = [];
  let offset = 0;
  for (const row of queue) {
    if (offset >= end) break;
    const stop = offset + row.copies;
    for (let i = Math.max(offset, start); i < Math.min(stop, end); i++)
      labels.push({key:String(i), variantId:row.variantId});
    offset = stop;
  }
  return {total, batches, page, start, end, labels, valid};
}
