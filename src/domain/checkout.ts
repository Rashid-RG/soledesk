import { matchesStock } from './catalog';
import { hasMerchant } from './lankaQr';
import type { CartItem, POSDatabaseSnapshot, TenderEntry } from '../types/pos';

export function validateCheckout(
  db: POSDatabaseSnapshot,
  cart: CartItem[],
  tenders: TenderEntry[],
  total: number,
  customerId: string | null,
  points: number,
  loyaltyDiscount: number,
) {
  if (db.settings.network && db.settings.network.main!==db.settings.activeStoreId &&
      (points || tenders.some(t=>t.method==='CREDIT'))) throw Error('Use the main register for credit and point redemption.');
  const seen = new Set<string>();
  for (const line of cart) {
    const variant = db.variants.find(v => v.id === line.variantId);
    const style = db.styles.find(s => s.id === line.styleId);
    const rate = line.taxRateBps ?? db.settings.defaultTaxRateBps;
    const available = variant?.branchStock?.[db.settings.activeStoreId] ?? variant?.stockQty;
    if (!variant || !style?.active || !matchesStock(variant, line) || variant.barcode !== line.barcode || seen.has(line.variantId) ||
        !Number.isSafeInteger(rate) || rate < 0 || rate > 10000 || !Number.isSafeInteger(line.qty * line.unitPriceCents) ||
        !Number.isSafeInteger(line.qty) || line.qty <= 0 || available === undefined ||
        !Number.isSafeInteger(available) || line.qty > available ||
        !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
      throw new Error('Check the item and available stock for ' + line.sku + '.');
    }
    seen.add(line.variantId);
  }

  const customer = db.customers.find(c => c.id === customerId);
  if ((customerId && !customer) || !Number.isSafeInteger(points) || points < 0 ||
      points > (customer?.loyaltyPoints ?? 0) || points * db.settings.loyaltyPointValueCents !== loyaltyDiscount) {
    throw new Error('Check the selected customer and loyalty points.');
  }
  const paymentIds = new Set<string>();
  const credits = new Map<string, number>();
  let paid = 0;
  let onAccount = 0;
  for (const tender of tenders) {
    if (!['CASH', 'CARD', 'QR', 'KOKO', 'MINTPAY', 'BANK_TRANSFER', 'CREDIT', 'STORE_CREDIT'].includes(tender.method)) {
      throw new Error('Check the payment method.');
    }
    if (tender.method === 'QR' && !hasMerchant(db.settings.lankaQrMerchantId, db.settings.lankaQrBankCode)) {
      throw new Error('Configure LankaQR in Settings first.');
    }
    const amount = tender.amountCents;
    if (!Number.isSafeInteger(amount) || amount <= 0 || !tender.id || paymentIds.has(tender.id)) {
      throw new Error('Check the payment amounts and duplicate lines.');
    }
    paymentIds.add(tender.id);
    paid += amount;
    if (tender.method === 'CASH') {
      const received = tender.receivedCents ?? amount;
      const change = tender.changeCents ?? 0;
      if (!Number.isSafeInteger(received) || !Number.isSafeInteger(change) ||
          change < 0 || received - change !== amount) throw new Error('Check cash received and change.');
    }
    if (tender.method === 'CREDIT') onAccount += amount;
    if (tender.method === 'STORE_CREDIT') {
      const note = db.storeCredits.find(n => n.id === tender.creditNoteId);
      if (!note || note.status !== 'ACTIVE') throw new Error('Check the store credit code.');
      const applied = (credits.get(note.id) ?? 0) + amount;
      if (applied > note.remainingCents) throw new Error('Insufficient store credit.');
      if (note.customerId && note.customerId !== customerId) throw new Error('Attach the customer named on this credit.');
      credits.set(note.id, applied);
    }
  }
  if (!cart.length || !Number.isSafeInteger(total) || total < 0 || paid !== total) {
    throw new Error('Payments must match the basket total exactly.');
  }
  if (onAccount && (!customer || (customer.creditLimitCents != null &&
      (customer.creditBalanceCents ?? 0) + onAccount > customer.creditLimitCents))) {
    throw new Error('Check the customer account and credit limit.');
  }
}
