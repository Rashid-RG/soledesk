import { useLanguage } from '../i18n/language';
import React from 'react';
import { WifiOff } from 'lucide-react';
import { usePOS } from '../context/POSContext';

export const OfflineBanner: React.FC = () => {
  const {tr} = useLanguage();
  const { isOnline } = usePOS();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print flex items-center justify-center gap-2 bg-slate-800 px-3 py-1 text-xs font-medium text-white shrink-0"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        {tr('Offline · Saving on this counter')}
      </span>
    </div>
  );
};
