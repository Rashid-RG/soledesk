import type { Sale, ShoeVariant } from '../types/pos';
import type { indexRegister } from './registerSearch';

// Sale history is newest first. Use history only for identity, never for pricing.
export function recentPairs(sales: Sale[], branch: string, index: ReturnType<typeof indexRegister>) {
  const picked = new Map<string, ShoeVariant>();
  for (const sale of sales.slice(0, 100)) {
    if (sale.storeId !== branch || sale.status === 'VOIDED') continue;
    for (const line of sale.items) {
      if (line.qty <= line.returnedQty || picked.has(line.variantId)) continue;
      const candidates = index.codes.get(line.sku.trim().toLowerCase());
      if (candidates?.length !== 1) continue;
      const item = candidates[0];
      if (item.id !== line.variantId || item.styleId !== line.styleId ||
          item.stockQty <= 0 || !index.catalog.get(item.styleId)?.style.active) continue;
      picked.set(item.id, item);
      if (picked.size === 6) return [...picked.values()];
    }
  }
  return [...picked.values()];
}

// Suggestions are whole rupees. Keep a few smaller amounts for split payments.
export function cashSuggestions(dueCents: number) {
  const amounts = new Set<number>();
  for (const step of [100, 500, 1000, 5000]) {
    const amount = (Math.floor(dueCents / (step * 100)) + 1) * step;
    if (Number.isSafeInteger(amount * 100) && dueCents > 0) amounts.add(amount);
  }
  for (const note of [5000, 2000, 1000, 500, 100, 50]) {
    if (amounts.size === 6) break;
    amounts.add(note);
  }
  return [...amounts].sort((a,b) => a - b);
}
