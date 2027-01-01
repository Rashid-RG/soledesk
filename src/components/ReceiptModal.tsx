import { useLanguage } from '../i18n/language';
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
  normalizeWhatsAppPhone,
} from '../domain/posMath';
import { receiptLogo, receiptStatus, receiptTax, receiptTime } from '../domain/receipt';
import { printDocument } from '../domain/print';
import { BarcodeSvg } from './BarcodeSvg';

interface ReceiptModalProps {
  sale: Sale;
  settings: StoreSettings;
  onClose: () => void;
  sample?: boolean;
  onPaperTest?: (paper:StoreSettings['receiptWidth'])=>void;
  onNewSale?: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  settings,
  onClose,
  onNewSale,
  onPaperTest,
  sample=false,
}) => {
  const {tr} = useLanguage();
  const [copyError, setCopyError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState(sale.customerPhone ?? '');
  const [paperMode, setPaperMode] = useState<'80mm' | '58mm' | 'a4'>(settings.receiptWidth || '80mm');
  const info = sale.receipt;
  const sym = info?.currencySymbol ?? settings.currencySymbol;
  const currency = info?.currencyCode ?? settings.currencyCode;
  const branch = info?.branch;
  // Use the name saved at checkout. A renamed shop must not change a reprint.
  const branchName = sale.storeName?.trim() || branch?.name?.trim();
  const shopName = info?.shopName?.trim() || branchName || 'Original invoice';
  const showBranch = branchName && branchName.toLowerCase() !== shopName.toLowerCase();
  const waText = formatWhatsAppReceipt(sale, settings);
  const isTaxInvoice = sale.invoiceType === 'TAX_INVOICE';
  const isLkr = currency === 'LKR' || sym.trim().startsWith('Rs');
  const netExclVatCents = Math.max(0, sale.grandTotalCents - sale.taxCents);

  const change = sale.tenders.reduce((sum, t) => sum + (t.changeCents ?? 0), 0);
  const onAccount = sale.tenders.reduce((sum, t) => sum + (t.method === 'CREDIT' ? t.amountCents : 0), 0);
  const units = sale.items.reduce((sum, item) => sum + item.qty, 0);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(waText);
      setCopied(true);
      setCopyError(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  const logoUrl = receiptLogo(sale, settings);
  const paper = React.useRef<HTMLDivElement>(null);
  const handlePrint = () => {
    if (paper.current) {
      printDocument(paper.current, paperMode);
      onPaperTest?.(paperMode);
    }
  };

  const waHref = buildWhatsAppUrl(whatsappPhone, waText, settings.whatsappCountryCode || '94');
  const phone = normalizeWhatsAppPhone(whatsappPhone, settings.whatsappCountryCode || '94');
  const invalidPhone = !!whatsappPhone.trim() && (!/^[+() 0-9-]+$/.test(whatsappPhone.trim()) ||
    !(phone.startsWith('94') ? /^94[0-9]{9}$/.test(phone) : /^[1-9][0-9]{8,14}$/.test(phone)));
  const taxLabel = info?.taxLabel || 'VAT';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Receipt ${sale.receiptNo}`}
    >
      <div className="w-full max-w-xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden flex flex-col max-h-[96dvh] receipt-sheet">
        {/* Header */}
        <div className="no-print flex flex-wrap gap-1 items-center justify-between px-3 sm:px-5 py-2 border-b border-[#E2E6EC]">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">
              {sample ? 'Receipt preview' : !onNewSale ? 'Receipt copy' : isTaxInvoice ? 'Tax Invoice Ready' : tr('Sale Completed')}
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
                  key={m} aria-pressed={paperMode === m}
                  type="button"
                  onClick={() => setPaperMode(m)}
                  className={`px-2.5 min-h-[40px] uppercase transition-colors ${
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

        {sample && <p className="no-print px-4 py-2 text-xs text-teal-950 bg-teal-50">Choose matching paper and actual size in the print dialog. This test saves no invoice or settings.</p>}
        {/* Thermal / A4 Receipt Preview (also print target) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-teal-50 text-teal-950 px-4 py-2 text-sm">
          <span>{units} {units === 1 ? 'item' : 'items'} · <strong>{formatMoney(sale.grandTotalCents, sym)}</strong></span>
          {sale.status !== 'COMPLETED' ? <strong>{receiptStatus(sale)}</strong> :
            <>{onAccount > 0 && <span>On account · {formatMoney(onAccount, sym)}</span>}
              {change > 0 && <strong>{onNewSale ? tr('Give change') : 'Change returned'} · {formatMoney(change, sym)}</strong>}</>}
        </div>
        <div className="overflow-y-auto px-2 py-3 sm:px-6 bg-[#F6F7F9]">
          <div
            ref={paper}
            className={`receipt-print-target print-only mx-auto bg-white border border-[#E2E6EC] rounded-lg p-5 font-numeric text-xs text-[#111827] ${
              paperMode === '58mm'
                ? 'receipt-print-58 max-w-[260px]'
                : paperMode === 'a4'
                  ? 'receipt-print-a4 max-w-[500px] p-7'
                  : 'receipt-print-80 max-w-[340px]'
            }`}
          >
            <div className="text-center pb-3 border-b border-dashed border-[#CBD5E1]">
              {sample && <div className="mb-2 font-bold border-y py-1">SAMPLE · NOT A SALE</div>}
              <div className="font-sans font-bold text-lg leading-tight [overflow-wrap:anywhere]">
                {shopName}
              </div>
              {showBranch && (
                <div className="text-xs font-medium font-sans [overflow-wrap:anywhere]">{branchName}</div>
              )}
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt=""
                  className={`mx-auto my-2 object-contain ${
                    paperMode === '58mm'
                      ? 'max-h-10 max-w-[140px] receipt-logo-thermal'
                      : paperMode === 'a4'
                        ? 'max-h-16 max-w-[220px]'
                        : 'max-h-14 max-w-[180px] receipt-logo-thermal'
                  }`}
                />
              )}
              {isTaxInvoice && (
                <div className="text-[11px] font-bold font-sans tracking-[0.18em] uppercase text-[#0F766E] my-1">
                  TAX INVOICE
                </div>
              )}
              <div className="text-[11px] text-[#4B5563] mt-0.5">
                {branch?.address}
              </div>
              <div className="text-[11px] text-[#4B5563]">
                {branch?.phone}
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
              {sale.status !== 'COMPLETED' && <div className="font-bold text-center">{receiptStatus(sale)}</div>}
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Invoice No</span>
                <span>{sale.receiptNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Date of Supply</span>
                <span>{receiptTime(sale)}</span>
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
                <div key={item.variantId} className="receipt-line space-y-0.5">
                  <div className="flex justify-between font-medium">
                    <span className="break-words min-w-0 pr-2">{item.styleName}</span>
                    <span className="shrink-0">{formatMoney(item.lineTotalCents, sym)}</span>
                  </div>
                  <div className="text-[10px] text-[#6B7280] flex justify-between">
                    <span>
                      {item.colorway} ·{' '}
                      {formatVariantBadge(
                        item.euSize,
                        item.width,
                        info?.primarySizeScale ?? 'EU',
                        item.sizeLabel,
                        item.productType,
                      )}{' '}
                      ×{item.qty} at {formatMoney(item.unitPriceCents, sym)}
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
                  <span>{sale.promotion?.title || 'Discount'}</span>
                  <span>-{formatMoney(sale.itemDiscountCents + sale.cartDiscountCents, sym)}</span>
                </div>
              )}
              {sale.creditDueDay && <div>Credit due {sale.creditDueDay}</div>}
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
                  {receiptTax(sale)}
                </span>
                <span>{formatMoney(sale.taxCents, sym)}</span>
              </div>
              <div className="receipt-total flex justify-between text-sm font-bold">
                <span>Total ({currency})</span>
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
                      See provider for installment dates and amounts
                    </div>
                  )}
                  {t.method === 'CASH' && t.receivedCents != null && (
                    <div className="flex justify-between"><span>Cash Received</span><span>{formatMoney(t.receivedCents, sym)}</span></div>
                  )}
                  {(t.changeCents ?? 0) > 0 && (
                    <div className="flex justify-between font-bold text-black">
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

            <div className="receipt-end pt-3 text-center">
              <p className="text-[10px] font-sans mb-1">Please keep this receipt for any exchange.</p>
              <BarcodeSvg value={sale.receiptNo} height={36} className="w-48 mx-auto" />
              <p className="text-[10px] text-[#6B7280] mt-2 font-sans">
                {info?.footer ?? 'Legacy invoice · original shop settings unavailable'}
              </p>
              <p className="mt-2 font-sans text-[10px] text-black">
                Powered by <strong className="text-xs font-extrabold tracking-tight">RS Nextward</strong>
              </p>
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="no-print px-3 py-3 sm:px-5 border-t border-[#E2E6EC] bg-white space-y-2">
          {!sample && !onPaperTest && <div className="flex items-center gap-2">
            <label htmlFor="wa-phone-input" className="sr-only">
              WhatsApp phone number
            </label>
            <input
              id="wa-phone-input"
              type="tel"
              value={whatsappPhone}
              onChange={(e) => setWhatsappPhone(e.target.value)}
              placeholder="077 123 4567 or +94…"
              aria-invalid={invalidPhone}
              className="flex-1 min-w-0 min-h-[44px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white text-[#111827] placeholder:text-[#9CA3AF]"
            />
            <a
              href={invalidPhone ? undefined : waHref} aria-disabled={invalidPhone}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] aria-disabled:opacity-50 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] text-white text-xs font-medium hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0"
            >
              <MessageCircle className="hidden sm:inline w-4 h-4" />
              WhatsApp
            </a>
          </div>}

          {invalidPhone && <p role="alert" className="text-xs text-red-800">Check the phone number or clear it to choose a contact in WhatsApp.</p>}
          {copyError && <p role="alert" className="text-xs text-red-800">Copy failed. Allow clipboard access or use Print.</p>}
          <div className="flex items-center flex-wrap justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="min-h-[44px] px-2 sm:px-4 inline-flex items-center gap-2 rounded-lg border border-[#E2E6EC] bg-white text-sm font-medium text-[#111827] hover:bg-[#F6F7F9] transition-colors whitespace-nowrap shrink-0"
              >
                <Printer className="hidden sm:inline w-4 h-4" />
                {tr('Print')} {paperMode.toUpperCase()}
              </button>
              {!sample && <button
                type="button"
                onClick={handleCopy}
                className="min-h-[44px] px-2 sm:px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-sm font-medium text-[#4B5563] hover:bg-[#F6F7F9] transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-4 h-4 text-[#15803D]" /> : <Copy className="hidden sm:inline w-4 h-4" />}
                {copied ? 'Copied' : tr('Copy Text')}
              </button>}
            </div>
            <button
              type="button"
              onClick={onNewSale ?? onClose}
              className="min-h-[44px] px-2 sm:px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] transition-colors whitespace-nowrap shrink-0"
            >
              {onNewSale ? tr('New Sale') : tr('Done')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
