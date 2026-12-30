import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateStockFromMovements,
  amountInWordsLkr,
  buildCashTender,
  buildEan13,
  buildSku,
  calculateCartTotals,
  calculateExchangeSettlement,
  calculateLoyaltyPointsEarned,
  calculateTenderSummary,
  computeEffectiveSsclCents,
  computeExpectedShiftCash,
  expectedDrawer,
  refundForUnit,
  parsePaymentCents,
  formatMoney,
  formatVariantBadge,
  generateReceiptNumber,
  getTenderLabel,
  nextRetryDelayMs,
  normalizeWhatsAppPhone,
} from './posMath';
import { buildSalesCsv } from './csv';
import { computeLogoDimensions, resolveReceiptLogoUrl, validateLogoFile } from './logoUtils';
import { buildLankaQrPayload, crc16CcittFalse } from './lankaQr';
import { isLegacyUsdSeedSnapshot, normalizeSnapshot } from '../storage/idbStore';
import { DEFAULT_SETTINGS, createSeedDatabase } from '../data/seedData';
import { convertEuSize, formatMultiScaleSize } from './sizes';
import { encodeCode128B } from './code128';
import type { CartItem, POSDatabaseSnapshot, Sale, ShiftSession, StockMovement } from '../types/pos';

const sampleItem: CartItem = {
  variantId: 'v-1',
  styleId: 's-1',
  productType: 'FOOTWEAR',
  brand: 'Strider',
  styleName: 'Knit Runner',
  colorway: 'Slate',
  euSize: 42,
  width: 'Standard',
  sku: 'STR-SLA-42-D',
  barcode: '2000000000018',
  unitPriceCents: 12000, // $120.00
  taxRateBps: 1000, // 10%
  qty: 2,
  discount: null,
};

test('cash counts and payment amounts require a complete nonnegative currency amount', () => {
  assert.equal(parsePaymentCents('0'), 0);
  assert.equal(parsePaymentCents(' 2,500.50 '), 250050);
  assert.equal(parsePaymentCents('.5'), 50);
  for (const raw of ['', 'cash', '-1', '1..2', '2,50', '1e3', '20.001', '9999999999999999']) {
    assert.ok(Number.isNaN(parsePaymentCents(raw)));
  }
});

test('formatMoney handles positive, zero, and negative minor units cleanly', () => {
  assert.equal(formatMoney(12995, '$'), '$129.95');
  assert.equal(formatMoney(0, '$'), '$0.00');
  assert.equal(formatMoney(-450, '£'), '-£4.50');
  assert.equal(formatMoney(1234567, '$'), '$12,345.67');
});

test('calculateCartTotals computes exclusive tax and stacked discounts without drift', () => {
  const totals = calculateCartTotals(
    [sampleItem],
    { taxMode: 'exclusive', defaultTaxRateBps: 1000, loyaltyPointValueCents: 5 },
    { type: 'PERCENT', value: 1000 }, // 10% cart discount
    100, // 100 pts = $5.00
  );
  // 2 * $120 = $240; -10% = $216; -$5 loyalty = $211; +10% tax = $21.10; total = $232.10
  assert.equal(totals.subtotalCents, 24000);
  assert.equal(totals.cartDiscountCents, 2400);
  assert.equal(totals.loyaltyDiscountCents, 500);
  assert.equal(totals.taxCents, 2110);
  assert.equal(totals.grandTotalCents, 23210);
  assert.equal(totals.totalPairs, 2);
});

test('calculateCartTotals extracts inclusive tax properly', () => {
  const totals = calculateCartTotals(
    [{ ...sampleItem, qty: 1, unitPriceCents: 11000, taxRateBps: 1000 }],
    { taxMode: 'inclusive', defaultTaxRateBps: 1000, loyaltyPointValueCents: 5 },
  );
  assert.equal(totals.grandTotalCents, 11000);
  assert.equal(totals.taxCents, 1000);
});

test('split tender validation and cash change calculation', () => {
  const cashTender = buildCashTender(10000, 12000, 't-1');
  assert.equal(cashTender.amountCents, 10000);
  assert.equal(cashTender.changeCents, 2000);

  const partial = calculateTenderSummary(15000, [
    { id: 't1', method: 'CARD', amountCents: 8000 },
    buildCashTender(7000, 10000, 't2'),
  ]);
  assert.equal(partial.paidCents, 15000);
  assert.equal(partial.balanceDueCents, 0);
  assert.equal(partial.totalCashChangeCents, 3000);
  assert.equal(partial.isSettled, true);

  const unpaid = calculateTenderSummary(15000, [
    { id: 't1', method: 'QR', amountCents: 5000 },
  ]);
  assert.equal(unpaid.balanceDueCents, 10000);
  assert.equal(unpaid.isSettled, false);
});

test('exchange settlement handles even swap, balance due, and credit owed', () => {
  assert.deepEqual(calculateExchangeSettlement(12000, 12000), {
    netDeltaCents: 0,
    direction: 'EVEN',
    absCents: 0,
  });
  assert.deepEqual(calculateExchangeSettlement(10000, 13500), {
    netDeltaCents: 3500,
    direction: 'COLLECT',
    absCents: 3500,
  });
  assert.deepEqual(calculateExchangeSettlement(14000, 11000), {
    netDeltaCents: -3000,
    direction: 'CREDIT_OR_REFUND',
    absCents: 3000,
  });
});

test('EU / US / UK footwear size conversions and SKU/EAN-13 generators', () => {
  assert.equal(convertEuSize(42, 'US_M', 'Men'), '9');
  assert.equal(convertEuSize(42, 'UK', 'Men'), '8');
  assert.equal(convertEuSize(38, 'US_W', 'Women'), '7.5');
  assert.equal(formatMultiScaleSize(42, 'Men'), 'EU 42 · US 9 · UK 8');

  assert.equal(buildSku('str01', 'Slate Grey', 42, 'Wide'), 'STR01-SLA-42-EE');
  const ean = buildEan13('STR01-SLA-42-EE');
  assert.equal(ean.length, 13);
  assert.match(ean, /^\d{13}$/);
  // Verify EAN-13 GS1 checksum
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(ean[i]) * (i % 2 === 0 ? 1 : 3);
  const check = (10 - (sum % 10)) % 10;
  assert.equal(Number(ean[12]), check);
});

test('ledger stock aggregation reconciles concurrent offline sales and returns', () => {
  const movements: StockMovement[] = [
    { id: '1', variantId: 'v1', styleId: 's1', delta: 5, reason: 'OPENING_STOCK', referenceId: 'init', operatorId: 'op1', note: '', createdAt: '' },
    { id: '2', variantId: 'v1', styleId: 's1', delta: -2, reason: 'SALE', referenceId: 'sale-a', operatorId: 'op1', note: '', createdAt: '' },
    { id: '3', variantId: 'v1', styleId: 's1', delta: -1, reason: 'SALE', referenceId: 'sale-b', operatorId: 'op2', note: '', createdAt: '' },
    { id: '4', variantId: 'v1', styleId: 's1', delta: 1, reason: 'RETURN_RESTOCK', referenceId: 'ex-1', operatorId: 'op1', note: '', createdAt: '' },
    { id: '5', variantId: 'v1', styleId: 's1', delta: 4, reason: 'PO_RECEIVE', referenceId: 'po-1', operatorId: 'op1', note: '', createdAt: '' },
  ];
  const agg = aggregateStockFromMovements(movements);
  assert.equal(agg.v1, 7);
});

test('shift expected cash and loyalty math', () => {
  const shift: ShiftSession = {
    id: 'sh-1',
    operatorId: 'op-1',
    operatorName: 'Dana',
    status: 'OPEN',
    openingFloatCents: 20000,
    adjustments: [
      { id: 'a1', type: 'CASH_OUT', amountCents: 5000, reason: 'Safe drop', operatorName: 'Dana', createdAt: '' },
      { id: 'a2', type: 'CASH_IN', amountCents: 1000, reason: 'Coin roll', operatorName: 'Dana', createdAt: '' },
    ],
    openedAt: '',
  };
  const expected = computeExpectedShiftCash(shift, [
    {
      id: 'sale1',
      receiptNo: 'SD-1',
      status: 'COMPLETED',
      items: [],
      subtotalCents: 10000,
      itemDiscountCents: 0,
      cartDiscountCents: 0,
      loyaltyDiscountCents: 0,
      taxCents: 0,
      grandTotalCents: 10000,
      tenders: [
        { id: 't1', method: 'CASH', amountCents: 6000, receivedCents: 10000, changeCents: 4000 },
        { id: 't2', method: 'CARD', amountCents: 4000 },
      ],
      customerId: null,
      loyaltyPointsEarned: 0,
      loyaltyPointsRedeemed: 0,
      cashierId: 'op-1',
      cashierName: 'Dana',
      shiftId: 'sh-1',
      syncStatus: 'PENDING',
      createdAt: '',
    },
  ]);
  // 200 - 50 + 10 + 60 = 220
  assert.equal(expected, 22000);
  assert.equal(calculateLoyaltyPointsEarned(12995, 1), 129);
  assert.equal(nextRetryDelayMs(0), 2000);
  assert.equal(nextRetryDelayMs(10), 30000);
});

test('cash drawer isolates the open shift, refunds, account repayments and credit notes', () => {
  const db = createSeedDatabase();
  const shift = { ...db.shifts[0], openingFloatCents: 500000, adjustments: [] };
  db.sales = [];
  const payment = { shiftId: shift.id, method: 'CASH', amountCents: 30000 } as NonNullable<typeof db.creditPayments>[number];
  db.creditPayments = [payment, { ...payment, method: 'CARD' }, { ...payment, shiftId: 'previous' }];
  const refund = { shiftId: shift.id, settlementMethod: 'CASH', netDeltaCents: -100000 } as typeof db.exchanges[number];
  db.exchanges = [refund, { ...refund, settlementMethod: 'CARD' }, { ...refund, issuedCreditNoteId: 'voucher' },
    { ...refund, shiftId: 'previous' }, { ...refund, netDeltaCents: 10000 }];
  assert.equal(expectedDrawer(shift, db), 440000);
  assert.deepEqual([0, 1, 2].map(i => refundForUnit(1000, 3, i)), [334, 333, 333]);
});

test('Code-128B encoder yields deterministic bar array with quiet zones', () => {
  const encoded = encodeCode128B('2000123456789');
  assert.ok(encoded.bars.length > 30);
  assert.ok(encoded.totalModules > 100);
  assert.equal(encoded.bars[0].x, 10);
  assert.ok(encoded.checksum >= 0 && encoded.checksum < 103);
});

test('Sri Lanka LKR formatting, +94 WhatsApp normalization, and 18% VAT inclusive math', () => {
  assert.equal(formatMoney(1490000, 'Rs. '), 'Rs. 14,900.00');
  assert.equal(normalizeWhatsAppPhone('077-312-7741', '94'), '94773127741');
  assert.equal(normalizeWhatsAppPhone('+94 71 849 2013', '94'), '94718492013');
  assert.equal(calculateLoyaltyPointsEarned(1490000, 0.01), 149);

  const totals = calculateCartTotals(
    [{ ...sampleItem, qty: 1, unitPriceCents: 1180000, taxRateBps: 1800 }],
    { taxMode: 'inclusive', defaultTaxRateBps: 1800, loyaltyPointValueCents: 100 },
  );
  assert.equal(totals.grandTotalCents, 1180000);
  assert.equal(totals.taxCents, 180000);
});

test('multi-store receipt prefix and non-footwear SKU/badge formatting', () => {
  const fixedDate = new Date('2026-12-27T10:00:00Z');
  assert.equal(generateReceiptNumber(7, fixedDate, 'CMB-'), 'CMB-261227-0007');
  assert.equal(generateReceiptNumber(12, fixedDate, 'KDY'), 'KDY-261227-0012');

  assert.equal(buildSku('tot', 'Tan', 0, 'Leather', 'Medium'), 'TOT-TAN-MED-LEA');
  assert.equal(formatVariantBadge(0, 'Leather', 'EU', 'Medium', 'BAG'), 'Medium · Leather');
  assert.equal(formatVariantBadge(42, 'Wide', 'EU', undefined, 'FOOTWEAR'), 'EU 42 · Wide');
});

test('formatMoney defaults to Sri Lankan Rs. without dollar sign', () => {
  assert.equal(formatMoney(1490000), 'Rs. 14,900.00');
  assert.equal(formatMoney(0), 'Rs. 0.00');
  assert.ok(!formatMoney(50000).includes('$'));
});

test('amountInWordsLkr formats whole rupees, cents, zero, singular, and large amounts', () => {
  assert.equal(amountInWordsLkr(0), 'Zero Rupees Only');
  assert.equal(amountInWordsLkr(100), 'One Rupee Only');
  assert.equal(amountInWordsLkr(1490000), 'Fourteen Thousand Nine Hundred Rupees Only');
  assert.equal(amountInWordsLkr(1490050), 'Fourteen Thousand Nine Hundred Rupees and Fifty Cents Only');
  assert.equal(amountInWordsLkr(100000001), 'One Million Rupees and One Cent Only');
});

test('computeEffectiveSsclCents applies effective retail SSCL rate when enabled', () => {
  assert.equal(computeEffectiveSsclCents(1000000, false, 125), 0);
  // Rs. 10,000 net excl VAT * 1.25% = Rs. 125.00
  assert.equal(computeEffectiveSsclCents(1000000, true, 125), 12500);
  assert.equal(computeEffectiveSsclCents(0, true, 125), 0);
});

test('getTenderLabel returns Sri Lanka payment names', () => {
  assert.equal(getTenderLabel('QR'), 'LankaQR');
  assert.equal(getTenderLabel('KOKO'), 'Koko (3×)');
  assert.equal(getTenderLabel('MINTPAY'), 'Mintpay');
  assert.equal(getTenderLabel('BANK_TRANSFER'), 'Bank Transfer');
  assert.equal(getTenderLabel('CASH'), 'Cash');
  assert.equal(getTenderLabel('CARD'), 'Card');
  assert.equal(getTenderLabel('CREDIT'), 'Credit Account');
  assert.equal(getTenderLabel('STORE_CREDIT'), 'Store Credit');
});

test('buildSalesCsv escapes commas/quotes and outputs IRD VAT & SSCL columns', () => {
  const sampleSale: Sale = {
    id: 'sale-csv-1',
    receiptNo: 'CMB-261227-0009',
    invoiceType: 'TAX_INVOICE',
    storeName: 'Colombo "Flagship", Galle Rd',
    status: 'COMPLETED',
    items: [{ ...sampleItem, taxRateBps: 1800, unitPriceCents: 1180000, lineTotalCents: 1180000, taxCents: 180000, discountCents: 0, qty: 1, returnedQty: 0 }],
    subtotalCents: 1180000,
    itemDiscountCents: 0,
    cartDiscountCents: 0,
    loyaltyDiscountCents: 0,
    taxCents: 180000,
    ssclCents: 12500,
    grandTotalCents: 1180000,
    tenders: [{ id: 't-koko', method: 'KOKO', amountCents: 1180000 }],
    customerId: 'c1',
    customerName: 'Nimal Perera',
    customerPhone: '0771234567',
    buyerTin: '123456789',
    loyaltyPointsEarned: 118,
    loyaltyPointsRedeemed: 0,
    cashierId: 'op-1',
    cashierName: 'Kasun',
    shiftId: 'sh-1',
    syncStatus: 'SYNCED',
    createdAt: '2026-12-27T08:00:00.000Z',
  };

  const csv = buildSalesCsv([sampleSale], { ...DEFAULT_SETTINGS, defaultTaxRateBps: 1200 });
  const [header, row] = csv.split('\r\n');
  assert.ok(header.includes('Invoice No'));
  assert.ok(header.includes('Buyer TIN'));
  assert.ok(header.includes('VAT amount'));
  assert.ok(row.includes('18%') && !csv.includes('12%'));
  assert.ok(header.includes('Est. SSCL'));
  assert.ok(row.includes('CMB-261227-0009'));
  assert.ok(row.includes('"Colombo ""Flagship"", Galle Rd"'));
  assert.ok(row.includes('Koko (3×) Rs. 11,800.00'));
  assert.ok(row.includes('125.00'));
  assert.ok(!csv.includes('$'));
});

test('isLegacyUsdSeedSnapshot flags legacy v1 USD seed snapshots and spares fresh LKR stores', () => {
  const seed = createSeedDatabase();
  assert.equal(isLegacyUsdSeedSnapshot(seed), false);

  const legacyUsd: POSDatabaseSnapshot = {
    ...seed,
    settings: {
      ...seed.settings,
      currencyCode: 'USD',
      currencySymbol: '$',
    },
    sales: [
      {
        ...seed.sales[0],
        id: 'sale-seed-1',
        receiptNo: 'SD-261226-0001',
      },
    ],
  };
  assert.equal(isLegacyUsdSeedSnapshot(legacyUsd), true);

  const intentionalUsdStore: POSDatabaseSnapshot = {
    ...seed,
    settings: {
      ...seed.settings,
      currencyCode: 'USD',
      currencySymbol: '$',
    },
    sales: [
      {
        ...seed.sales[0],
        id: 'sale-real-1',
        receiptNo: 'NYC-261227-0001',
      },
    ],
  };
  assert.equal(isLegacyUsdSeedSnapshot(intentionalUsdStore), false);
});

test('logoUtils validates types/size, scales proportionally, and resolves branch override', () => {
  assert.equal(validateLogoFile({ type: 'image/png', size: 1024 }), null);
  assert.equal(validateLogoFile({ type: 'image/jpeg', size: 500_000 }), null);
  assert.ok(validateLogoFile({ type: 'image/svg+xml', size: 1000 }) !== null);
  assert.ok(validateLogoFile({ type: 'application/pdf', size: 1000 }) !== null);
  assert.ok(validateLogoFile({ type: 'image/png', size: 6 * 1024 * 1024 }) !== null);

  assert.deepEqual(computeLogoDimensions(840, 360, 420, 180), { width: 420, height: 180 });
  assert.deepEqual(computeLogoDimensions(200, 100, 420, 180), { width: 200, height: 100 });
  assert.deepEqual(computeLogoDimensions(1000, 1000, 420, 180), { width: 180, height: 180 });

  assert.equal(resolveReceiptLogoUrl('data:global', undefined, true), 'data:global');
  assert.equal(resolveReceiptLogoUrl('data:global', 'data:branch', true), 'data:branch');
  assert.equal(resolveReceiptLogoUrl('data:global', 'data:branch', false), undefined);
  assert.equal(resolveReceiptLogoUrl('', '', true), undefined);
});

test('LankaQR EMVCo payload contains required tags and valid CRC-16/CCITT-FALSE checksum', () => {
  // Known standard CRC-16/CCITT-FALSE check vector: "123456789" -> 0x29B1
  assert.equal(crc16CcittFalse('123456789'), '29B1');

  const payload = buildLankaQrPayload({
    merchantId: 'TEST0123',
    merchantName: 'SoleDesk Colombo',
    merchantCity: 'Colombo',
    bankCode: '7010',
    amountCents: 1490000,
    reference: 'CMB-100234',
  });
  assert.ok(payload.startsWith('000201010212'));
  assert.ok(payload.includes('lk.lankapay.qr'));
  assert.ok(payload.includes('5303144'));
  assert.ok(payload.includes('540814900.00'));
  assert.ok(payload.includes('5802LK'));
  assert.ok(payload.includes('CMB-100234'));

  const withoutCrc = payload.slice(0, -4);
  const trailingCrc = payload.slice(-4);
  assert.equal(trailingCrc, crc16CcittFalse(withoutCrc));
});

test('normalizeSnapshot backfills branchStock per store branch and leaves an unconfigured merchant blank', () => {
  const seed = createSeedDatabase();
  const stripped: POSDatabaseSnapshot = {
    ...seed,
    settings: {
      ...seed.settings,
      requirePinLogin: undefined,
      lankaQrMerchantId: undefined,
    },
    variants: seed.variants.map((v) => ({ ...v, branchStock: undefined })),
    stockTransfers: undefined,
    creditPayments: undefined,
  };
  const normalized = normalizeSnapshot(stripped);
  assert.equal(normalized.settings.requirePinLogin, true);
  assert.equal(normalized.settings.lankaQrMerchantId, '');
  assert.ok(Array.isArray(normalized.stockTransfers));
  assert.ok(Array.isArray(normalized.creditPayments));

  const firstVar = normalized.variants[0];
  assert.ok(firstVar.branchStock && typeof firstVar.branchStock === 'object');
  for (const store of normalized.settings.stores) {
    assert.equal(typeof firstVar.branchStock[store.id], 'number');
  }
});

