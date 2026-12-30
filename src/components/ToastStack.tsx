import React from 'react';
import { X } from 'lucide-react';
import { usePOS } from '../context/POSContext';

export const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = usePOS();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="no-print fixed top-2 left-1/2 -translate-x-1/2 z-[60] flex flex-col gap-2 w-[min(92vw,420px)] pointer-events-none"
    >
      {toasts.slice(-1).map((t) => {
        const toneCls =
          t.tone === 'ok'
            ? 'bg-[#111827] text-white border-[#111827]'
            : t.tone === 'warn'
              ? 'bg-[#FFFBEB] text-[#92400E] border-[#FCD34D]'
              : t.tone === 'error'
                ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FCA5A5]'
                : 'bg-white text-[#111827] border-[#CBD5E1]';
        return (
          <div
            key={t.id}
            className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border shadow-md text-xs font-medium ${toneCls}`}
          >
            <span>{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="pointer-events-auto min-h-[32px] min-w-[32px] grid place-items-center opacity-80 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
