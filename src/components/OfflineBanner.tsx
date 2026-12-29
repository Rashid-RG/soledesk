import React from 'react';
import { WifiOff } from 'lucide-react';
import { usePOS } from '../context/POSContext';

export const OfflineBanner: React.FC = () => {
  const { isOnline, pendingSyncCount } = usePOS();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-[#B45309] px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        Offline Mode — Saving locally
        {pendingSyncCount > 0 ? ` (${pendingSyncCount} pending sync)` : ''}
      </span>
    </div>
  );
};
