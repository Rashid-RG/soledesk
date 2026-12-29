import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="w-full min-h-[38px] px-3 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E] transition-colors whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full min-h-[38px] px-3 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#111827]"
        >
          Install on iOS
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
            <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl space-y-3">
              <h3 className="text-base font-semibold text-[#111827]">Install SoleDesk</h3>
              <p className="text-xs text-[#4B5563]">
                Tap the <strong>Share</strong> button in Safari, then choose <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[40px] rounded-lg bg-[#F6F7F9] text-xs font-semibold text-[#111827]"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
