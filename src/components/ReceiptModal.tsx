import React, { useState } from 'react';
import { Check, Copy, MessageCircle, Printer, X } from 'lucide-react';
import type { Sale, StoreSettings } from '../types/pos';
import {
  amountInWordsLkr,
  buildWhatsAppUrl,
  formatMoney,
  formatVariantBadge,
  formatWhatsAppReceipt,
  getTenderLabel,
} from '../domain/posMath';
import { resolveReceiptLogoUrl } from '../domain/logoUtils';
import { BarcodeSvg } from './BarcodeSvg';

interface ReceiptModalProps {
  sale: Sale;
  settings: StoreSettings;
  onClose: () => void;
  onNewSale?: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  settings,
  onClose,
  onNewSale,
}) => {
  const [copied, setCopied] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState(sale.customerPhone ?? '');
  const [paperMode, setPaperMode] = useState<'80mm' | '58mm' | 'a4'>(settings.receiptWidth || '80mm');
  const sym = settings.currencySymbol;
  const branch = settings.stores?.find((b) => b.id === (sale.storeId ?? settings.activeStoreId));
  const waText = formatWhatsAppReceipt(sale, settings);
  const isTaxInvoice = (sale.invoiceType ?? settings.invoiceMode) === 'TAX_INVOICE';
  const isLkr = settings.currencyCode === 'LKR' || sym.trim().startsWith('Rs');
  const netExclVatCents = Math.max(0, sale.grandTotalCents - sale.taxCents);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(waText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const logoUrl = resolveReceiptLogoUrl(
    settings.companyLogoDataUrl,
    branch?.logoDataUrl,
    settings.showLogoOnReceipt !== false,
  );

  const handlePrint = () => {
    const pageStyle = document.createElement('style');
    pageStyle.setAttribute('data-soledesk-page', 'true');
    pageStyle.textContent =
      paperMode === '58mm'
        ? '@page { size: 58mm auto; margin: 2mm; }'
        : paperMode === 'a4'
          ? '@page { size: A4 portrait; margin: 10mm; }'
          : '@page { size: 80mm auto; margin: 2mm; }';
    document.head.appendChild(pageStyle);
    document.body.classList.add('printing-receipt');

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('printing-receipt');
      pageStyle.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1200);
  };

  const waHref = buildWhatsAppUrl(whatsappPhone, waText, settings.whatsappCountryCode || '94');
  const taxLabel = settings.taxLabel || 'VAT';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Receipt ${sale.receiptNo}`}
    >
      <div className="w-full max-w-xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="no-print flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">
              {isTaxInvoice ? 'Tax Invoice Ready' : 'Sale Completed'}
            </h2>
            <p className="text-xs text-[#6B7280] font-numeric">
              {sale.receiptNo}
              {branch ? ` · ${branch.code}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-[#E2E6EC] overflow-hidden text-[11px] font-medium">
              {(['80mm', '58mm', 'a4'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaperMode(m)}
                  className={`px-2.5 py-1.5 uppercase transition-colors ${
                    paperMode === m ? 'bg-[#0F766E] text-white' : 'bg-white text-[#4B5563] hover:bg-[#F6F7F9]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Thermal / A4 Receipt Preview (also print target) */}
        <div className="overflow-y-auto px-6 py-5 bg-[#F6F7F9]">
          <div
            className={`receipt-print-target print-only mx-auto bg-white border border-[#E2E6EC] rounded-lg p-5 font-numeric text-xs text-[#111827] ${
              paperMode === '58mm'
                ? 'receipt-print-58 max-w-[260px]'
                : paperMode === 'a4'
                  ? 'receipt-print-a4 max-w-[500px] p-7'
                  : 'receipt-print-80 max-w-[340px]'
            }`}
          >
            <div className="text-center pb-3 border-b border-dashed border-[#CBD5E1]">
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt={sale.storeName ?? branch?.name ?? settings.storeName}
                  className={`mx-auto mb-2 object-contain ${
                    paperMode === '58mm'
                      ? 'max-h-10 max-w-[140px] receipt-logo-thermal'
                      : paperMode === 'a4'
                        ? 'max-h-16 max-w-[220px]'
                        : 'max-h-14 max-w-[180px] receipt-logo-thermal'
                  }`}
                />
              )}
              {isTaxInvoice && (
                <div className="text-[11px] font-bold font-sans tracking-[0.18em] uppercase text-[#0F766E] mb-1">
                  TAX INVOICE
                </div>
              )}
              {(() => {
                const branchTitle = sale.storeName ?? branch?.name ?? settings.storeName;
                const shopTitle = settings.shopName?.trim();
                const showDistinct = Boolean(
                  shopTitle && shopTitle.toLowerCase() !== branchTitle.toLowerCase(),
                );
                return showDistinct ? (
                  <>
                    <div className="text-base font-bold font-sans tracking-tight">{shopTitle}</div>
                    <div className="text-xs font-medium font-sans text-[#374151]">{branchTitle}</div>
                  </>
                ) : (
                  <div className="text-base font-bold font-sans tracking-tight">{branchTitle}</div>
                );
              })()}
              <div className="text-[11px] text-[#4B5563] mt-0.5">
                {branch?.address ?? settings.storeAddress}
              </div>
              <div className="text-[11px] text-[#4B5563]">
                {branch?.phone ?? settings.storePhone}
              </div>
              {(branch?.brn || branch?.tinNumber || branch?.vatNumber) && (
                <div className="text-[10px] text-[#6B7280] mt-1.5 flex flex-wrap justify-center gap-x-2.5 gap-y-0.5">
                  {branch.brn && <span>BRN: {branch.brn}</span>}
                  {branch.tinNumber && <span>TIN: {branch.tinNumber}</span>}
                  {branch.vatNumber && <span>VAT Reg: {branch.vatNumber}</span>}
                </div>
              )}
            </div>

            <div className="py-2.5 border-b border-dashed border-[#CBD5E1] space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Invoice No</span>
                <span>{sale.receiptNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Date of Supply</span>
                <span>{new Date(sale.createdAt).toLocaleString('en-LK')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Cashier</span>
                <span>{sale.cashierName}</span>
              </div>
              {branch?.registerId && (
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Register</span>
                  <span>{branch.registerId}</span>
                </div>
              )}
              {sale.customerName && (
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Customer</span>
                  <span>{sale.customerName}</span>
                </div>
              )}
              {sale.buyerTin && (
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Buyer TIN</span>
                  <span>{sale.buyerTin}</span>
                </div>
              )}
              {sale.buyerAddress && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#6B7280] shrink-0">Buyer Addr.</span>
                  <span className="text-right">{sale.buyerAddress}</span>
                </div>
              )}
            </div>

            <div className="py-2.5 border-b border-dashed border-[#CBD5E1] space-y-2">
              {sale.items.map((item) => (
                <div key={item.variantId} className="space-y-0.5">
                  <div className="flex justify-between font-medium">
                    <span className="truncate pr-2">{item.styleName}</span>
                    <span className="shrink-0">{formatMoney(item.lineTotalCents, sym)}</span>
                  </div>
                  <div className="text-[10px] text-[#6B7280] flex justify-between">
                    <span>
                      {item.colorway} ·{' '}
                      {formatVariantBadge(
                        item.euSize,
                        item.width,
                        settings.primarySizeScale,
                        item.sizeLabel,
                        item.productType,
                      )}{' '}
                      ×{item.qty}
                    </span>
                    {item.discountCents > 0 && <span>-{formatMoney(item.discountCents, sym)}</span>}
                  </div>
                </div>
              ))}
            </div>

            <div className="py-2.5 border-b border-dashed border-[#CBD5E1] space-y-1">
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Subtotal</span>
                <span>{formatMoney(sale.subtotalCents, sym)}</span>
              </div>
              {sale.itemDiscountCents + sale.cartDiscountCents > 0 && (
                <div className="flex justify-between text-[#15803D]">
                  <span>Discount</span>
                  <span>-{formatMoney(sale.itemDiscountCents + sale.cartDiscountCents, sym)}</span>
                </div>
              )}
              {sale.loyaltyDiscountCents > 0 && (
                <div className="flex justify-between text-[#15803D]">
                  <span>Loyalty ({sale.loyaltyPointsRedeemed} pts)</span>
                  <span>-{formatMoney(sale.loyaltyDiscountCents, sym)}</span>
                </div>
              )}
              {isTaxInvoice && (
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Total excl. {taxLabel}</span>
                  <span>{formatMoney(netExclVatCents, sym)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#6B7280]">
                  {taxLabel} ({(settings.defaultTaxRateBps / 100).toFixed(0)}%{' '}
                  {settings.taxMode === 'inclusive' ? 'incl.' : 'excl.'})
                </span>
                <span>{formatMoney(sale.taxCents, sym)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold pt-1 border-t border-[#E2E6EC]">
                <span>Total ({settings.currencyCode})</span>
                <span>{formatMoney(sale.grandTotalCents, sym)}</span>
              </div>
              {isTaxInvoice && isLkr && (
                <div className="text-[10px] text-[#4B5563] font-sans italic pt-1 leading-snug">
                  {amountInWordsLkr(sale.grandTotalCents)}
                </div>
              )}
            </div>

            <div className="py-2.5 border-b border-dashed border-[#CBD5E1] space-y-1 text-[11px]">
              {sale.tenders.map((t) => (
                <div key={t.id} className="space-y-0.5">
                  <div className="flex justify-between">
                    <span>
                      {getTenderLabel(t.method)}
                      {t.reference ? ` (${t.reference})` : ''}
                    </span>
                    <span>{formatMoney(t.amountCents, sym)}</span>
                  </div>
                  {(t.method === 'KOKO' || t.method === 'MINTPAY') && (
                    <div className="text-[10px] text-[#6B7280]">
                      3 × {formatMoney(Math.round(t.amountCents / 3), sym)} interest-free
                    </div>
                  )}
                  {(t.changeCents ?? 0) > 0 && (
                    <div className="flex justify-between text-[#6B7280]">
                      <span>Change Returned</span>
                      <span>{formatMoney(t.changeCents ?? 0, sym)}</span>
                    </div>
                  )}
                </div>
              ))}
              {sale.loyaltyPointsEarned > 0 && (
                <div className="flex justify-between pt-1 text-[#0F766E]">
                  <span>Points Earned</span>
                  <span>+{sale.loyaltyPointsEarned} pts</span>
                </div>
              )}
            </div>

            <div className="pt-3 text-center">
              <BarcodeSvg value={sale.receiptNo} height={36} className="w-48 mx-auto" />
              <p className="text-[10px] text-[#6B7280] mt-2 font-sans">
                {branch?.receiptFooter || settings.receiptFooter}
              </p>
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="no-print px-6 py-4 border-t border-[#E2E6EC] bg-white space-y-3">
          <div className="flex items-center gap-2">
            <label htmlFor="wa-phone-input" className="sr-only">
              WhatsApp phone number
            </label>
            <input
              id="wa-phone-input"
              type="tel"
              value={whatsappPhone}
              onChange={(e) => setWhatsappPhone(e.target.value)}
              placeholder="Sri Lanka mobile e.g. 077-312-7741"
              className="flex-1 min-h-[40px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white text-[#111827] placeholder:text-[#9CA3AF]"
            />
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] text-white text-xs font-medium hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp
            </a>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg border border-[#E2E6EC] bg-white text-sm font-medium text-[#111827] hover:bg-[#F6F7F9] transition-colors whitespace-nowrap shrink-0"
              >
                <Printer className="w-4 h-4" />
                Print {paperMode.toUpperCase()}
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-sm font-medium text-[#4B5563] hover:bg-[#F6F7F9] transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-4 h-4 text-[#15803D]" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy Text'}
              </button>
            </div>
            <button
              type="button"
              onClick={onNewSale ?? onClose}
              className="min-h-[44px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] transition-colors whitespace-nowrap shrink-0"
            >
              {onNewSale ? 'New Sale' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
