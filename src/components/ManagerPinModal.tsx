import { useLanguage } from '../i18n/language';
import React, { useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';

interface ManagerPinModalProps {
  title: string;
  description: string;
  verifyPin: (pin: string) => Promise<void>;
  pinLabel?: string;
  onApproved: () => void;
  onClose: () => void;
}

export const ManagerPinModal: React.FC<ManagerPinModalProps> = ({
  title,
  description,
  verifyPin,
  pinLabel = 'Manager PIN',
  onApproved,
  onClose,
}) => {
  const {tr} = useLanguage();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const pending = useRef(false);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    setError('');
    try {
      await verifyPin(pin);
      setPin('');
      await onApproved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify the PIN.');
      setPin('');
    } finally {
      pending.current = false;
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl bg-white border border-[#E2E6EC] shadow-xl p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#ECFDF5] text-[#0F766E] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111827]">{title}</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">{description}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={checking} onClick={onClose}
            aria-label="Cancel manager approval"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label htmlFor="mgr-pin-input" className="block text-xs font-medium text-[#4B5563] mb-1">
            {tr(pinLabel)}
          </label>
          <input
            id="mgr-pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            disabled={checking}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
              setError('');
            }}
            placeholder="••••"
            className="w-full min-h-[46px] px-4 text-center text-xl tracking-[0.4em] font-numeric rounded-lg border border-[#E2E6EC] disabled:opacity-50"
          />
          {error && (
            <p className="text-xs font-medium text-[#DC2626] mt-1.5">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={checking} onClick={onClose}
            className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563]"
          >
            {tr("Cancel")}
          </button>
          <button
            type="submit"
            disabled={pin.length < 4 || checking}
            className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E] disabled:opacity-40"
          >
            {tr(checking ? 'Checking…' : 'Approve')}
          </button>
        </div>
      </form>
    </div>
  );
};
