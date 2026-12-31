import { calendar } from './journal';
import type { AuditLogEntry, Customer, Sale, ShoeStyle, ShoeVariant, StoreSettings } from '../types/pos';
import { financialReport, methods, paidBy, settlementAmount } from './finance';
import { rateText } from './receipt';
import { formatMoney, getTenderLabel } from './posMath';

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(cells: unknown[]): string {
  return cells.map(escapeCsvCell).join(',');
}

export function exportDay(timezone: string, now = new Date()) {
  return calendar(timezone)(now.toISOString());
}

// Only export visible activity fields. Nested approvals and customer records stay on the device.
export function buildAuditCsv(logs: AuditLogEntry[]): string {
  const rows = [toCsvRow(['Time UTC', 'Operator', 'Role', 'Action', 'Details'])];
  for (const log of logs) {
    const fields = [log.createdAt, log.operatorName, log.role, log.action, log.detail];
    rows.push(toCsvRow(fields.map(value => /^\s*[=+@-]/.test(value) ? "'" + value : value)));
  }
  return rows.join('\r\n');
}

// One row per event. Grand Total is the signed contribution to net sales.
// Keep provider receipts separate from account and voucher movements.
export function buildSalesCsv(sales: Sale[], settings: StoreSettings, report?: ReturnType<typeof financialReport>, withCosts = false): string {
  const amount = (n: number | null | undefined) => Number.isSafeInteger(n) ? formatMoney(n!, '').replaceAll(',', '') : '';
  const costFields = (id:string, revenue:number|null, skip = false) => {
    if (!withCosts) return [];
    const cost = skip ? 0 : report?.eventCosts.get(id);
    return [amount(cost),amount(cost == null || revenue === null ? null : revenue-cost)];
  };
  const field = (text?: string) => text && /^\s*[=+@-]/.test(text) ? "'" + text : text;
  const rows = [toCsvRow([
    'Date UTC','Invoice No','Invoice Type','Branch','Status','Customer','Customer Phone','Buyer TIN',
    'Items Qty','Subtotal','Discounts','Net Excl VAT','VAT amount','Est. SSCL','Grand Total',
    'Payment Methods','Cashier','Tax rates','Tax mode','Event ID','Original invoice total',
    'Returns','Replacements','Credit offset','Account repayment','Reference','Shift','Review',
    ...methods.map(getTenderLabel), ...(withCosts ? ['Cost of goods sold','Gross profit'] : []),
  ])];
  for (const s of sales) {
    const voided = s.status === 'VOIDED';
    const discounts = s.itemDiscountCents + s.cartDiscountCents + s.loyaltyDiscountCents;
    const tenders = s.tenders.map(t => getTenderLabel(t.method) + ' ' +
      formatMoney(t.amountCents, s.receipt?.currencySymbol ?? settings.currencySymbol)).join(' | ');
    rows.push(toCsvRow([
      s.createdAt,field(s.receiptNo),s.invoiceType ?? '',field(s.storeName ?? s.storeId),s.status,
      field(s.customerName ?? 'Walk-in'),field(s.customerPhone),field(s.buyerTin),
      voided ? 0 : s.items.reduce((n,i) => n + i.qty,0),
      amount(voided ? 0 : s.subtotalCents),amount(voided ? 0 : discounts),
      amount(voided ? 0 : s.grandTotalCents - s.taxCents),amount(voided ? 0 : s.taxCents),
      amount(voided ? 0 : s.ssclCents),amount(voided ? 0 : s.grandTotalCents),
      tenders,field(s.cashierName),rateText(s.items),s.receipt?.taxMode,s.id,amount(s.grandTotalCents),
      '','','','',field(s.tenders.map(t => t.reference).filter(Boolean).join(' | ')),s.shiftId,
      field(report?.issues.filter(i => i.startsWith(s.receiptNo + ' ·')).join(' | ')),
      ...methods.map(m => amount(voided ? 0 : s.tenders.reduce((n,t) => n + (t.method === m ? t.amountCents : 0),0))),
      ...costFields(s.id,voided ? 0 : s.grandTotalCents-s.taxCents,voided),
    ]));
  }
  for (const e of report?.exchanges ?? []) {
    const part = report?.parts.get(e.id);
    const tax = part?.replacementTax == null ? null : part.replacementTax - part.returnedTax;
    const method = paidBy(e);
    const settlement = settlementAmount(e);
    const offset = e.creditOffsetCents ?? 0;
    const qty = e.replacementLines.reduce((n,i) => n+i.qty,0) - e.returnedLines.reduce((n,i) => n+i.qty,0);
    rows.push(toCsvRow([
      e.createdAt,field(e.originalReceiptNo),e.type,field(e.storeId),e.exchangeNo,'','','',qty,'','',
      amount(tax === null ? null : e.netDeltaCents - tax),amount(tax),amount(part?.sscl),amount(e.netDeltaCents),
      settlement && method ? getTenderLabel(method) : '',field(e.operatorName),
      e.replacementLines.length ? rateText(e.replacementLines) : '',e.taxMode,e.id,'',
      amount(e.returnTotalCents),amount(e.replacementTotalCents),amount(offset),'',field(e.issuedCreditCode ?? e.settlementReference),e.shiftId,
      report?.issues.filter(i => i.startsWith(e.exchangeNo + ' ·')).join(' | '),
      ...methods.map(m => amount((m === method ? settlement : 0) - (m === 'CREDIT' ? offset : 0))),
      ...costFields(e.id,tax === null ? null : e.netDeltaCents-tax),
    ]));
  }
  for (const p of report?.payments ?? []) {
    rows.push(toCsvRow([
      p.createdAt,'','REPAYMENT',field(p.storeId),'',field(p.customerName),'','',0,'','','0.00','0.00','0.00','0.00',
      getTenderLabel(p.method),field(p.operatorName),'','',p.id,'','','','',amount(p.amountCents),
      field(p.reference),p.shiftId,report?.issues.filter(i => i.startsWith(p.id + ' ·')).join(' | '),
      ...methods.map(() => '0.00'), ...costFields(p.id,0,true),
    ]));
  }
  return rows.join('\r\n');
}

export function buildInventoryCsv(
  styles: ShoeStyle[],
  variants: ShoeVariant[],
): string {
  const styleMap = new Map(styles.map((s) => [s.id, s]));
  const header = toCsvRow([
    'SKU',
    'Barcode',
    'Product Type',
    'Brand',
    'Product Name',
    'Category',
    'Colorway',
    'Size',
    'Width / Material',
    'Stock Qty',
    'Reorder Point',
    'Cost Price',
    'Retail Price',
    'Stock Value (Cost)',
    'Stock Value (Retail)',
    'Active',
  ]);

  const rows = variants.map((v) => {
    const st = styleMap.get(v.styleId);
    const cost = st?.costPriceCents ?? 0;
    const retail = v.priceOverrideCents ?? st?.retailPriceCents ?? 0;
    const sizeText = v.sizeLabel || (v.euSize > 0 ? `EU ${v.euSize}` : 'One Size');
    return toCsvRow([
      v.sku,
      v.barcode,
      st?.productType ?? 'FOOTWEAR',
      st?.brand ?? '',
      st?.name ?? '',
      st?.category ?? '',
      v.colorway,
      sizeText,
      v.width,
      v.stockQty,
      v.reorderPoint,
      formatMoney(cost, ''),
      formatMoney(retail, ''),
      formatMoney(cost * v.stockQty, ''),
      formatMoney(retail * v.stockQty, ''),
      st?.active === false ? 'No' : 'Yes',
    ]);
  });

  return [header, ...rows].join('\r\n');
}

export function buildCustomersCsv(customers: Customer[]): string {
  const header = toCsvRow([
    'Name',
    'Phone',
    'Email',
    'Address',
    'TIN Number',
    'Preferred EU Size',
    'Preferred Width',
    'Loyalty Points',
    'Visits',
    'Lifetime Spend',
    'Notes',
  ]);

  const rows = customers.map((c) =>
    toCsvRow([
      c.name,
      c.phone,
      c.email,
      c.address ?? '',
      c.tinNumber ?? '',
      c.preferredEuSize ?? '',
      c.preferredWidth,
      c.loyaltyPoints,
      c.visitCount,
      formatMoney(c.lifetimeSpendCents, ''),
      c.notes,
    ]),
  );

  return [header, ...rows].join('\r\n');
}

export function downloadCsv(filename: string, csvContent: string): void {
  const bom = '\uFEFF';
  const blob = new Blob([bom, csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
