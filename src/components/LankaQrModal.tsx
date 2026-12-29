import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode, X } from 'lucide-react';
import { buildLankaQrPayload } from '../domain/lankaQr';
import { formatMoney } from '../domain/posMath';
import type { StoreBranch, StoreSettings } from '../types/pos';

interface LankaQrModalProps {
  amountCents: number;
  reference: string;
  settings: StoreSettings;
  branch: StoreBranch;
  onConfirmPaid: (txnRef: string) => void;
  onClose: () => void;
}

export const LankaQrModal: React.FC<LankaQrModalProps> = ({
  amountCents,
  reference,
  settings,
  branch,
  onConfirmPaid,
  onClose,
}) => {
  const [dataUrl, setDataUrl] = useState('');
  const [txnRef, setTxnRef] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(180);

  const merchantName =
    settings.lankaQrMerchantName?.trim() ||
    settings.shopName?.trim() ||
    branch.name;
  const merchantCity = settings.lankaQrCity?.trim() || branch.city || 'Colombo';
  const merchantId = settings.lankaQrMerchantId?.trim() || '10498271001';
  const bankCode = settings.lankaQrBankCode?.trim() || '7010';

  const payload = buildLankaQrPayload({
    merchantId,
    merchantName,
    merchantCity,
    bankCode,
    amountCents,
    reference,
  });

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 280,
      color: { dark: '#111827', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [payload]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const handleCopyPayload = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Dynamic LankaQR payment"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white border border-[#E2E6EC] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] bg-[#111827] text-white">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#5EEAD4]" />
            <div>
              <h2 className="text-sm font-bold leading-tight">LankaQR Dynamic Pay</h2>
              <p className="text-[11px] text-[#9CA3AF]">EMVCo · Scan with any Sri Lanka banking app</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close LankaQR"
            className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 text-center space-y-4">
          <div>
            <div className="text-xs font-medium text-[#6B7280]">{merchantName}</div>
            <div className="text-2xl font-bold font-numeric text-[#111827] mt-0.5">
              {formatMoney(amountCents, settings.currencySymbol)}
            </div>
            <div className="text-[11px] font-numeric text-[#6B7280] mt-0.5">
              Ref: {reference} · Expires {mm}:{ss}
            </div>
          </div>

          <div className="mx-auto w-[224px] h-[224px] rounded-xl border-2 border-[#E2E6EC] bg-white p-2 flex items-center justify-center">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`LankaQR for ${formatMoney(amountCents, settings.currencySymbol)}`}
                className="w-full h-full object-contain"
              />
            ) : (
              <span className="text-xs text-[#6B7280]">Generating QR…</span>
            )}
          </div>

          <div className="text-left space-y-2">
            <label htmlFor="lankaqr-ref-input" className="block text-[11px] font-medium text-[#4B5563]">
              Customer Bank / LankaQR Confirmation Ref (optional)
            </label>
            <input
              id="lankaqr-ref-input"
              value={txnRef}
              onChange={(e) => setTxnRef(e.target.value)}
              placeholder="e.g. LQR-884129"
              className="w-full min-h-[38px] px-3 text-xs font-numeric rounded-lg border border-[#E2E6EC]"
            />
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => setShowRaw((v) => !v)}
              className="text-[#0F766E] font-medium hover:underline"
            >
              {showRaw ? 'Hide EMVCo payload' : 'View EMVCo payload'}
            </button>
            <button
              type="button"
              onClick={handleCopyPayload}
              className="inline-flex items-center gap-1 text-[#4B5563] hover:text-[#111827]"
            >
              {copied ? <Check className="w-3 h-3 text-[#15803D]" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          {showRaw && (
            <div className="p-2.5 rounded-lg bg-[#F6F7F9] border border-[#E2E6EC] text-[10px] font-numeric text-left break-all text-[#374151]">
              {payload}
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirmPaid(txnRef.trim() || reference)}
              className="flex-1 min-h-[42px] rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
            >
              Payment Received
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
