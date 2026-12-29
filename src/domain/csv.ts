import type { Customer, Sale, ShoeStyle, ShoeVariant, StoreSettings } from '../types/pos';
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

/**
 * Generates an IRD-friendly sales & VAT/SSCL schedule CSV for accounting and RAMIS filing.
 */
export function buildSalesCsv(sales: Sale[], settings: StoreSettings): string {
  const sym = settings.currencySymbol;
  const header = toCsvRow([
    'Date',
    'Invoice No',
    'Invoice Type',
    'Branch',
    'Status',
    'Customer',
    'Customer Phone',
    'Buyer TIN',
    'Items Qty',
    'Subtotal',
    'Discounts',
    'Net Excl VAT',
    `${settings.taxLabel || 'VAT'} (${(settings.defaultTaxRateBps / 100).toFixed(2)}%)`,
    'Est. SSCL',
    'Grand Total',
    'Payment Methods',
    'Cashier',
  ]);

  const rows = sales.map((s) => {
    const qty = s.items.reduce((sum, it) => sum + it.qty, 0);
    const discounts = s.itemDiscountCents + s.cartDiscountCents + s.loyaltyDiscountCents;
    const netExclVat = Math.max(0, s.grandTotalCents - s.taxCents);
    const tenders = s.tenders
      .map((t) => `${getTenderLabel(t.method)} ${formatMoney(t.amountCents, sym)}`)
      .join(' | ');

    return toCsvRow([
      new Date(s.createdAt).toLocaleString('en-LK'),
      s.receiptNo,
      s.invoiceType ?? settings.invoiceMode ?? 'TAX_INVOICE',
      s.storeName ?? settings.storeName,
      s.status,
      s.customerName ?? 'Walk-in',
      s.customerPhone ?? '',
      s.buyerTin ?? '',
      qty,
      formatMoney(s.subtotalCents, ''),
      formatMoney(discounts, ''),
      formatMoney(netExclVat, ''),
      formatMoney(s.taxCents, ''),
      formatMoney(s.ssclCents ?? 0, ''),
      formatMoney(s.grandTotalCents, ''),
      tenders,
      s.cashierName,
    ]);
  });

  return [header, ...rows].join('\r\n');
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
