import React, { useEffect, useState } from 'react';
import { Lock, X } from 'lucide-react';

const MAX_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 30;

interface PinPromptModalProps {
  title: string;
  description: string;
  onVerify: (pin: string) => boolean;
  onApproved: () => void;
  onClose: () => void;
}

export const PinPromptModal: React.FC<PinPromptModalProps> = ({
  title,
  description,
  onVerify,
  onApproved,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSec = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - nowMs) / 1000)) : 0;
  const isLocked = remainingSec > 0;

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= lockedUntil) {
        setLockedUntil(null);
        setAttempts(0);
        setError('');
      }
    }, 500);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    if (onVerify(pin.trim())) {
      onApproved();
      onClose();
    } else {
      const next = attempts + 1;
      setAttempts(next);
      setPin('');
      if (next >= MAX_ATTEMPTS) {
        setLockedUntil(Date.now() + LOCKOUT_SECONDS * 1000);
        setNowMs(Date.now());
        setError(`Too many incorrect attempts. Locked for ${LOCKOUT_SECONDS}s.`);
      } else {
        setError(`Incorrect manager PIN (${MAX_ATTEMPTS - next} tries left).`);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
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
            <div className="w-9 h-9 rounded-lg bg-[#EEF1F5] flex items-center justify-center text-[#111827]">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">{title}</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel manager approval"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label htmlFor="manager-pin-input" className="block text-xs font-medium text-[#4B5563] mb-1.5">
            Manager PIN
          </label>
          <input
            id="manager-pin-input"
            type="password"
            inputMode="numeric"
            autoFocus
            disabled={isLocked}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setError('');
            }}
            placeholder="Enter 4+ digit PIN"
            className="w-full min-h-[44px] px-3 text-center text-lg font-numeric tracking-[0.4em] rounded-lg border border-[#E2E6EC] bg-white disabled:opacity-50"
          />
          {error && (
            <p className="mt-1.5 text-xs text-[#DC2626]">
              {isLocked ? `Too many attempts. Try again in ${remainingSec}s.` : error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-lg border border-[#E2E6EC] text-sm font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={pin.length < 4 || isLocked}
            className="min-h-[42px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40"
          >
            {isLocked ? `Locked (${remainingSec}s)` : 'Approve'}
          </button>
        </div>
      </form>
    </div>
  );
};
