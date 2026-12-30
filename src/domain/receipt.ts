import type { ReceiptSnapshot, Sale, StoreBranch, StoreSettings } from '../types/pos';
import { resolveReceiptLogoUrl } from './logoUtils';

// Display only the same artwork, without copying large images into each invoice.
function logoTag(url?: string) {
  if (!url) return;
  let tag = 0;
  for (let i = 0; i < url.length; i++) tag = Math.imul(tag, 31) + url.charCodeAt(i) | 0;
  return url.length + '-' + tag;
}

export function snapshotReceipt(settings: StoreSettings, store: StoreBranch, createdAt: string): ReceiptSnapshot {
  const { name, code, address, phone, registerId, tinNumber, vatNumber, brn } = store;
  const { shopName, currencyCode, currencySymbol, taxLabel, taxMode, primarySizeScale } = settings;
  const logo = resolveReceiptLogoUrl(settings.companyLogoDataUrl, store.logoDataUrl, settings.showLogoOnReceipt);
  let issuedLocal: string;
  try {
    issuedLocal = new Date(createdAt).toLocaleString('en-LK', { timeZone: settings.timezone || 'Asia/Colombo' });
  } catch { issuedLocal = createdAt; }
  return {
    branch: { name, code, address, phone, registerId, tinNumber, vatNumber, brn },
    shopName, currencyCode, currencySymbol, taxLabel, taxMode, primarySizeScale,
    issuedLocal, footer: store.receiptFooter || settings.receiptFooter, logoTag: logoTag(logo),
  };
}

export function receiptLogo(sale: Sale, settings: StoreSettings) {
  if (!sale.receipt?.logoTag) return;
  const branch = settings.stores?.find(s => s.id === sale.storeId);
  const url = resolveReceiptLogoUrl(settings.companyLogoDataUrl, branch?.logoDataUrl);
  return logoTag(url) === sale.receipt.logoTag ? url : undefined;
}

export function rateText(items: { taxRateBps?: number }[]) {
  const rates = [...new Set(items.map(i => i.taxRateBps))];
  if (!rates.length || rates.some(r => !Number.isSafeInteger(r) || r! < 0)) return 'rate unavailable';
  return rates.map(r => r! / 100 + '%').join(' / ');
}

export function receiptTax(sale: Sale) {
  const mode = sale.receipt?.taxMode;
  const suffix = mode === 'inclusive' ? ' incl.' : mode === 'exclusive' ? ' excl.' : '';
  return (sale.receipt?.taxLabel || 'VAT') + ' (' + rateText(sale.items) + suffix + ')';
}

export function receiptTime(sale: Sale) {
  return sale.receipt?.issuedLocal || new Date(sale.createdAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' });
}

export function receiptStatus(sale: Sale) {
  if (sale.status === 'PARTIALLY_RETURNED' && sale.items.every(i => i.returnedQty === i.qty)) return 'FULLY RETURNED';
  return sale.status.replaceAll('_', ' ');
}
