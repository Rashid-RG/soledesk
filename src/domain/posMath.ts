import { receiptStatus, receiptTax, receiptTime } from './receipt';
import type {
  CartItem,
  CreditPayment,
  ExchangeRecord,
  POSDatabaseSnapshot,
  DiscountSpec,
  Sale,
  ShiftSession,
  ShoeWidth,
  StockMovement,
  StoreSettings,
  SyncOutboxItem,
  TenderEntry,
} from '../types/pos';
import { WIDTH_SHORT_CODES } from './sizes';

export const CURRENCY_PRESETS = [
  { code: 'LKR', symbol: 'Rs. ', label: 'Sri Lankan Rupee (Rs.)' },
  { code: 'USD', symbol: '$', label: 'US Dollar ($)' },
  { code: 'EUR', symbol: '€', label: 'Euro (€)' },
  { code: 'GBP', symbol: '£', label: 'British Pound (£)' },
  { code: 'AED', symbol: 'AED ', label: 'UAE Dirham (AED)' },
  { code: 'INR', symbol: '₹', label: 'Indian Rupee (₹)' },
  { code: 'MYR', symbol: 'RM ', label: 'Malaysian Ringgit (RM)' },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (C$)' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (A$)' },
];

export const PRODUCT_TYPE_LABELS: Record<string, string> = {
  FOOTWEAR: 'Footwear',
  BAG: 'Bags & Handbags',
  ACCESSORY: 'Accessories',
  APPAREL: 'Apparel',
  OTHER: 'General Retail',
};

export const TENDER_LABELS: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  QR: 'LankaQR',
  KOKO: 'Koko (3×)',
  MINTPAY: 'Mintpay',
  BANK_TRANSFER: 'Bank Transfer',
  CREDIT: 'Credit Account',
  STORE_CREDIT: 'Store Credit',
};

export function getTenderLabel(method: string): string {
  return TENDER_LABELS[method] ?? method;
}

export const LKR_DENOMINATIONS = [
  { key: '5000', label: 'Rs. 5,000', valueCents: 500000 },
  { key: '2000', label: 'Rs. 2,000', valueCents: 200000 },
  { key: '1000', label: 'Rs. 1,000', valueCents: 100000 },
  { key: '500', label: 'Rs. 500', valueCents: 50000 },
  { key: '100', label: 'Rs. 100', valueCents: 10000 },
  { key: '50', label: 'Rs. 50', valueCents: 5000 },
  { key: '20', label: 'Rs. 20', valueCents: 2000 },
  { key: '10', label: 'Rs. 10', valueCents: 1000 },
  { key: '5', label: 'Rs. 5 coin', valueCents: 500 },
  { key: '2', label: 'Rs. 2 coin', valueCents: 200 },
  { key: '1', label: 'Rs. 1 coin', valueCents: 100 },
];

export function formatMoney(cents: number, symbol = 'Rs. '): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${symbol}${formattedWhole}.${frac}`;
}

// Payment and drawer counts must distinguish an explicit zero from a typo.
export function parsePaymentCents(raw: string): number {
  const value = raw.trim();
  if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.replaceAll(',', '').split('.');
  const cents = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

export function parseMoneyToCents(raw: string): number {
  const cleaned = raw.replace(/[^0-9.\-]/g, '');
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

// Round a nonnegative ratio once, keeping the intermediate product exact.
export function portion(amount: number, part: number, total: number) {
  if (![amount, part, total].every(n => Number.isSafeInteger(n) && n >= 0) || !total) return NaN;
  return Number((BigInt(amount) * BigInt(part) + BigInt(Math.floor(total / 2))) / BigInt(total));
}

export function taxedPrice(base: number, rate: number, mode: StoreSettings['taxMode']) {
  const taxCents = portion(base, rate, mode === 'inclusive' ? 10000 + rate : 10000);
  return { taxCents, lineTotalCents: mode === 'exclusive' ? base + taxCents : base };
}

export function computeDiscountCents(baseCents: number, discount: DiscountSpec | null): number {
  if (!discount || baseCents <= 0 || discount.value <= 0) return 0;
  if (discount.type === 'FIXED') {
    return Math.min(baseCents, Math.round(discount.value));
  }
  // basis points: 1000 = 10%
  const raw = portion(baseCents, discount.value, 10000);
  return Math.min(baseCents, raw);
}

export interface CartTotalsBreakdown {
  lines: Array<{
    variantId: string;
    grossCents: number;
    discountCents: number;
    netBeforeCartDiscountCents: number;
    allocatedCartDiscountCents: number;
    taxCents: number;
    lineTotalCents: number;
  }>;
  subtotalCents: number; // sum of qty * unitPrice
  itemDiscountCents: number;
  cartDiscountCents: number;
  loyaltyDiscountCents: number;
  taxCents: number;
  grandTotalCents: number;
  effectiveDiscountPct: number;
  totalPairs: number;
}

export function calculateCartTotals(
  items: CartItem[],
  settings: Pick<StoreSettings, 'taxMode' | 'defaultTaxRateBps' | 'loyaltyPointValueCents'>,
  cartDiscount: DiscountSpec | null = null,
  loyaltyPointsToRedeem = 0,
): CartTotalsBreakdown {
  const subtotalCents = items.reduce((sum, it) => sum + Math.round(it.unitPriceCents * it.qty), 0);
  const totalPairs = items.reduce((sum, it) => sum + it.qty, 0);

  const lineBases = items.map((it) => {
    const grossCents = Math.round(it.unitPriceCents * it.qty);
    const discountCents = computeDiscountCents(grossCents, it.discount);
    return {
      item: it,
      grossCents,
      discountCents,
      afterItemDisc: Math.max(0, grossCents - discountCents),
    };
  });

  const itemDiscountCents = lineBases.reduce((s, l) => s + l.discountCents, 0);
  const afterItemDiscountsTotal = Math.max(0, subtotalCents - itemDiscountCents);
  const cartDiscountCents = computeDiscountCents(afterItemDiscountsTotal, cartDiscount);
  const afterCartDiscountTotal = Math.max(0, afterItemDiscountsTotal - cartDiscountCents);

  const rawLoyaltyCents = Math.max(0, Math.round(loyaltyPointsToRedeem) * settings.loyaltyPointValueCents);
  const loyaltyDiscountCents = Math.min(afterCartDiscountTotal, rawLoyaltyCents);
  const totalOrderLevelDiscount = cartDiscountCents + loyaltyDiscountCents;

  let baseSoFar = 0;
  let assigned = 0;
  let taxTotalCents = 0;
  let grandTotalCents = 0;

  const lines = lineBases.map(lb => {
    // Cumulative shares conserve every cent even if the last item is free.
    baseSoFar += lb.afterItemDisc;
    const cumulative = afterItemDiscountsTotal > 0
      ? portion(totalOrderLevelDiscount, baseSoFar, afterItemDiscountsTotal) : 0;
    const allocated = cumulative - assigned;
    assigned = cumulative;
    const netAmount = lb.afterItemDisc - allocated;
    const rateBps = lb.item.taxRateBps ?? settings.defaultTaxRateBps;
    const { taxCents, lineTotalCents } = taxedPrice(netAmount, rateBps, settings.taxMode);

    taxTotalCents += taxCents;
    grandTotalCents += lineTotalCents;

    return {
      variantId: lb.item.variantId,
      grossCents: lb.grossCents,
      discountCents: lb.discountCents,
      netBeforeCartDiscountCents: lb.afterItemDisc,
      allocatedCartDiscountCents: allocated,
      taxCents,
      lineTotalCents,
    };
  });

  const combinedDiscount = itemDiscountCents + cartDiscountCents;
  const effectiveDiscountPct =
    subtotalCents > 0 ? Math.round((combinedDiscount / subtotalCents) * 1000) / 10 : 0;

  return {
    lines,
    subtotalCents,
    itemDiscountCents,
    cartDiscountCents,
    loyaltyDiscountCents,
    taxCents: taxTotalCents,
    grandTotalCents,
    effectiveDiscountPct,
    totalPairs,
  };
}

export function calculateTenderSummary(grandTotalCents: number, tenders: TenderEntry[]) {
  const paidCents = tenders.reduce((sum, t) => sum + Math.round(t.amountCents), 0);
  const balanceDueCents = Math.max(0, grandTotalCents - paidCents);
  const overpaidCents = Math.max(0, paidCents - grandTotalCents);
  const totalCashChangeCents = tenders.reduce((sum, t) => sum + (t.changeCents ?? 0), 0);
  return {
    paidCents,
    balanceDueCents,
    overpaidCents,
    totalCashChangeCents,
    isSettled: grandTotalCents > 0 ? balanceDueCents === 0 : paidCents === 0,
  };
}

export function buildCashTender(
  remainingDueCents: number,
  cashReceivedCents: number,
  id: string,
): TenderEntry {
  const received = Math.max(0, Math.round(cashReceivedCents));
  const applied = Math.min(Math.max(0, remainingDueCents), received);
  const change = Math.max(0, received - applied);
  return {
    id,
    method: 'CASH',
    amountCents: applied,
    receivedCents: received,
    changeCents: change,
  };
}

export function calculateExchangeSettlement(
  returnTotalCents: number,
  replacementTotalCents: number,
): {
  netDeltaCents: number;
  direction: 'EVEN' | 'COLLECT' | 'CREDIT_OR_REFUND';
  absCents: number;
} {
  const netDeltaCents = Math.round(replacementTotalCents - returnTotalCents);
  if (netDeltaCents === 0) {
    return { netDeltaCents: 0, direction: 'EVEN', absCents: 0 };
  }
  if (netDeltaCents > 0) {
    return { netDeltaCents, direction: 'COLLECT', absCents: netDeltaCents };
  }
  return { netDeltaCents, direction: 'CREDIT_OR_REFUND', absCents: Math.abs(netDeltaCents) };
}

export function calculateLoyaltyPointsEarned(
  grandTotalCents: number,
  pointsPerUnit: number,
): number {
  if (grandTotalCents <= 0 || pointsPerUnit <= 0) return 0;
  return Math.floor((grandTotalCents / 100) * pointsPerUnit);
}

export function aggregateStockFromMovements(
  movements: StockMovement[],
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const m of movements) {
    map[m.variantId] = (map[m.variantId] ?? 0) + m.delta;
  }
  return map;
}

export function expectedDrawer(shift: ShiftSession, db: POSDatabaseSnapshot) {
  const belongs = (row: { shiftId?: string | null }) => row.shiftId === shift.id;
  return computeExpectedShiftCash(shift, db.sales.filter(belongs),
    (db.creditPayments ?? []).filter(belongs), db.exchanges.filter(belongs));
}

// Allocate leftover cents across units so partial returns can never exceed the paid line.
export function refundForUnit(lineTotal: number, qty: number, returned: number) {
  return Math.floor(lineTotal / qty) + (returned < lineTotal % qty ? 1 : 0);
}

export function installmentEstimate(cents: number, symbol: string) {
  if (!Number.isSafeInteger(cents) || cents < 0) return '—';
  if (cents % 3 === 0) return '3 × ' + formatMoney(cents / 3, symbol);
  return [0,1,2].map(index => formatMoney(refundForUnit(cents,3,index),symbol)).join(' + ');
}

export function computeExpectedShiftCash(
  shift: ShiftSession,
  salesInShift: Sale[],
  creditPaymentsInShift: CreditPayment[] = [],
  exchangesInShift: ExchangeRecord[] = [],
): number {
  let expected = shift.openingFloatCents;
  for (const adj of shift.adjustments) {
    expected += adj.type === 'CASH_IN' ? adj.amountCents : -adj.amountCents;
  }
  for (const sale of salesInShift) {
    if (sale.status === 'VOIDED') continue;
    for (const t of sale.tenders) {
      if (t.method === 'CASH') {
        expected += t.amountCents;
      }
    }
  }
  for (const payment of creditPaymentsInShift) {
    if (payment.method === 'CASH') {
      expected += payment.amountCents;
    }
  }
  for (const exchange of exchangesInShift) {
    if (exchange.settlementMethod === 'CASH' && !exchange.issuedCreditNoteId && exchange.type !== 'RETURN_CREDIT') {
      expected += exchange.netDeltaCents + (exchange.creditOffsetCents ?? 0);
    }
  }
  return expected;
}

/**
 * Retains all unsynced (PENDING/SYNCING/FAILED) outbox entries so offline queues never lose data,
 * while capping retained SYNCED history to keep IndexedDB compact.
 */
export function pruneSyncOutbox(
  list: SyncOutboxItem[],
  maxSyncedHistory = 200,
): SyncOutboxItem[] {
  const unsynced: SyncOutboxItem[] = [];
  const synced: SyncOutboxItem[] = [];
  for (const item of list) {
    if (item.status === 'SYNCED') {
      synced.push(item);
    } else {
      unsynced.push(item);
    }
  }
  return [...unsynced, ...synced.slice(0, maxSyncedHistory)];
}

export function buildSku(
  styleCode: string,
  colorway: string,
  euSize: number,
  width: string,
  sizeLabel?: string,
  exactSizeCode?: string,
): string {
  const cleanColor = colorway
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3)
    .padEnd(3, 'X');
  const wCode = (WIDTH_SHORT_CODES as Record<string, string>)[width] ?? width.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
  const szCode = sizeLabel
    ? sizeLabel.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)
    : String(euSize);
  return `${styleCode.toUpperCase()}-${cleanColor}-${exactSizeCode ?? szCode}-${wCode}`;
}

/** Deterministic 13-digit numeric EAN-13 barcode with valid GS1 modulo-10 check digit */
export function buildEan13(seedText: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = Math.abs(hash).toString().padStart(10, '0').slice(0, 10);
  const body = `20${num}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(body[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export function generateReceiptNumber(
  sequence: number,
  date = new Date(),
  prefix = 'SD-',
): string {
  const y = String(date.getFullYear()).slice(-2);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const safePrefix = prefix.trim() ? (prefix.endsWith('-') ? prefix : `${prefix}-`) : 'SD-';
  return `${safePrefix}${y}${m}${d}-${String(sequence).padStart(4, '0')}`;
}

export function generateCreditCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let part = '';
  for (let i = 0; i < 6; i++) {
    part += chars[Math.floor(Math.random() * chars.length)];
  }
  return `CR-${part}`;
}

export function formatVariantBadge(
  euSize: number,
  width: string,
  _scale: StoreSettings['primarySizeScale'],
  sizeLabel?: string,
  productType?: string,
): string {
  // Transaction documents must show the original size, even after display preferences change.
  if (sizeLabel && productType === 'FOOTWEAR') return sizeLabel + ' · ' + width;
  if (sizeLabel || (productType && productType !== 'FOOTWEAR')) {
    const sPart = sizeLabel || (euSize > 0 ? String(euSize) : 'One Size');
    return width && width !== 'Standard' ? `${sPart} · ${width}` : sPart;
  }
  return `EU ${euSize} · ${width}`;
}

/**
 * Calculates estimated Sri Lanka Social Security Contribution Levy (SSCL).
 * For general retail/wholesale, the standard 2.5% SSCL applies on 50% of turnover (effective 1.25% = 125 bps).
 */
export function computeEffectiveSsclCents(
  netExclVatCents: number,
  ssclEnabled = false,
  ssclRateBps = 125,
): number {
  if (!ssclEnabled || netExclVatCents <= 0 || ssclRateBps <= 0) return 0;
  return portion(netExclVatCents, ssclRateBps, 10000);
}

const ONES_WORDS = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS_WORDS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function threeDigitsToWords(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES_WORDS[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    const tens = TENS_WORDS[Math.floor(n / 10)];
    const ones = ONES_WORDS[n % 10];
    parts.push(ones ? `${tens} ${ones}` : tens);
  } else if (n > 0) {
    parts.push(ONES_WORDS[n]);
  }
  return parts.join(' ');
}

function integerToWords(num: number): string {
  if (num === 0) return 'Zero';
  const scales: Array<[number, string]> = [
    [1_000_000_000, 'Billion'],
    [1_000_000, 'Million'],
    [1_000, 'Thousand'],
    [1, ''],
  ];
  const parts: string[] = [];
  let remaining = Math.floor(num);
  for (const [divisor, label] of scales) {
    if (remaining >= divisor) {
      const chunk = Math.floor(remaining / divisor);
      remaining %= divisor;
      parts.push(label ? `${threeDigitsToWords(chunk)} ${label}` : threeDigitsToWords(chunk));
    }
  }
  return parts.join(' ');
}

/** Converts minor-unit LKR cents to formal Sri Lanka IRD Tax Invoice words (e.g. "Fourteen Thousand Nine Hundred Rupees Only") */
export function amountInWordsLkr(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  const rupees = Math.floor(abs / 100);
  const sents = abs % 100;
  const prefix = cents < 0 ? 'Minus ' : '';
  const rupeeLabel = rupees === 1 ? 'Rupee' : 'Rupees';
  if (sents === 0) {
    return `${prefix}${integerToWords(rupees)} ${rupeeLabel} Only`;
  }
  const centLabel = sents === 1 ? 'Cent' : 'Cents';
  return `${prefix}${integerToWords(rupees)} ${rupeeLabel} and ${integerToWords(sents)} ${centLabel} Only`;
}

export function formatWhatsAppReceipt(sale: Sale, settings: StoreSettings): string {
  const sym = sale.receipt?.currencySymbol ?? settings.currencySymbol;
  const activeBranch = sale.receipt?.branch;
  const isTaxInvoice = sale.invoiceType === 'TAX_INVOICE';
  const lines = sale.items.map(
    (it) =>
      `• ${it.styleName} (${it.colorway}, ${formatVariantBadge(
        it.euSize,
        it.width,
        sale.receipt?.primarySizeScale ?? 'EU',
        it.sizeLabel,
        it.productType,
      )}) ×${it.qty} — ${formatMoney(it.lineTotalCents, sym)}`,
  );
  const tenders = sale.tenders
    .map((t) => `${getTenderLabel(t.method)}: ${formatMoney(t.amountCents, sym)}`)
    .join(' · ');
  const isLkr = (sale.receipt?.currencyCode ?? settings.currencyCode) === 'LKR' || sym.trim().startsWith('Rs');
  const branchTitle = sale.storeName ?? activeBranch?.name ?? 'Original invoice';
  const shopHeader = sale.receipt?.shopName?.trim();
  const showDistinctShop = Boolean(shopHeader && shopHeader.toLowerCase() !== branchTitle.toLowerCase());
  return [
    isTaxInvoice ? `*TAX INVOICE*` : null,
    showDistinctShop ? `*${shopHeader}*` : null,
    showDistinctShop ? branchTitle : `*${branchTitle}*`,
    activeBranch?.brn ? `BRN: ${activeBranch.brn}` : null,
    activeBranch?.tinNumber ? `TIN: ${activeBranch.tinNumber}` : null,
    activeBranch?.vatNumber ? `VAT Reg: ${activeBranch.vatNumber}` : null,
    `Invoice: ${sale.receiptNo}`,
    `Date: ${receiptTime(sale)}`,
    sale.buyerTin ? `Buyer TIN: ${sale.buyerTin}` : null,
    `────────────────`,
    ...lines,
    `────────────────`,
    `Subtotal: ${formatMoney(sale.subtotalCents, sym)}`,
    sale.itemDiscountCents + sale.cartDiscountCents > 0
      ? `Discount: -${formatMoney(sale.itemDiscountCents + sale.cartDiscountCents, sym)}`
      : null,
    sale.promotion ? 'Offer: ' + sale.promotion.title : null,
    sale.creditDueDay ? 'Credit due: ' + sale.creditDueDay : null,
    sale.loyaltyDiscountCents > 0
      ? `Loyalty Redeemed: -${formatMoney(sale.loyaltyDiscountCents, sym)}`
      : null,
    `${receiptTax(sale)}: ${formatMoney(sale.taxCents, sym)}`,
    `*Total: ${formatMoney(sale.grandTotalCents, sym)}*`,
    isTaxInvoice && isLkr ? amountInWordsLkr(sale.grandTotalCents) : null,
    `Payment methods: ${tenders}`,
    ...sale.tenders.filter(t => t.method === 'CASH' && t.receivedCents != null)
      .map(t => `Cash received: ${formatMoney(t.receivedCents!, sym)} · Change: ${formatMoney(t.changeCents ?? 0, sym)}`),
    'Please keep this receipt for any exchange.',
    sale.loyaltyPointsEarned > 0 ? `Points Earned: +${sale.loyaltyPointsEarned} pts` : null,
    ``,
    sale.status !== 'COMPLETED' ? receiptStatus(sale) : null,
    sale.receipt?.footer ?? 'Legacy invoice · original shop settings unavailable',
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

/** Normalizes local Sri Lankan numbers (0771234567 -> 94771234567) for wa.me */
export function normalizeWhatsAppPhone(phone: string, defaultCountryCode = '94'): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppUrl(
  phone: string,
  message: string,
  defaultCountryCode = '94',
): string {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);
  const encoded = encodeURIComponent(message);
  return normalized.length >= 9
    ? `https://wa.me/${normalized}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

export function nextRetryDelayMs(attempts: number): number {
  const schedule = [2000, 4000, 8000, 15000, 30000];
  return schedule[Math.min(Math.max(0, attempts), schedule.length - 1)];
}
