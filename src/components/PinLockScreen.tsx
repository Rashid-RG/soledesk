import { useLanguage, LanguagePicker } from '../i18n/language';
import React, { useEffect, useRef, useState } from 'react';
import { appVersion } from '../updates/runtime';
import { Delete, Lock, ShieldCheck, User } from 'lucide-react';
import type { OperatorAccount, StoreBranch, StoreSettings } from '../types/pos';

interface PinLockScreenProps {
  settings: StoreSettings;
  activeStore: StoreBranch;
  operators: OperatorAccount[];
  onReset?: () => void;
  onUnlock: (id: string, pin: string) => Promise<void>;
}

export const PinLockScreen: React.FC<PinLockScreenProps> = ({
  settings,
  activeStore,
  operators,
  onReset,
  onUnlock,
}) => {
  const {tr} = useLanguage();
  const [selectedOpId, setSelectedOpId] = useState<string>(
    settings.activeOperatorId || operators[0]?.id || '',
  );
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const pending = useRef(false);
  const selectedOp = operators.find(o => o.id === selectedOpId) ?? operators[0];
  const logoUrl = activeStore.logoDataUrl || settings.companyLogoDataUrl;

  const submitPin = async (candidate: string) => {
    if (!selectedOp || pending.current) return;
    pending.current = true;
    setChecking(true);
    try {
      await onUnlock(selectedOp.id, candidate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in. Try again.');
      setPin('');
      pending.current = false;
      setChecking(false);
    }
  };

  const appendDigit = (digit: string) => {
    if (checking) return;
    setError('');
    setPin((prev) => {
      if (prev.length >= 8) return prev;
      return `${prev}${digit}`;
    });
  };

  const handleBackspace = () => {
    if (checking) return;
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (checking || e.repeat) return;
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key >= '0' && e.key <= '9') {
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void submitPin(pin);
      } else if (e.key === 'Escape') {
        setPin('');
        setError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!operators.length) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-16 p-6 bg-white rounded-xl">
        <h1 className="font-bold text-xl">Existing register found</h1>
        <p className="mt-2">No eligible staff PIN is available. Starter accounts are disabled. Keep this profile intact and contact the shop owner for help.</p>
        <p className="mt-2">To start a separate shop, use a new browser profile.</p>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#F6F7F9] flex items-start justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Staff PIN login"
    >
      <div className="my-auto w-full max-w-3xl bg-white border border-[#E2E6EC] rounded-2xl shadow-lg overflow-hidden grid grid-cols-1 md:grid-cols-[1fr_320px]">
        {/* Left: Shop Brand & Operator Selector */}
        <div className="p-7 flex flex-col justify-between gap-6 border-b md:border-b-0 md:border-r border-[#E2E6EC]">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={settings.shopName || activeStore.name}
                  className="max-h-11 max-w-[190px] object-contain"
                />
              ) : (
                <div className="text-xl font-bold font-display tracking-tight text-[#111827]">
                  {settings.shopName?.trim() || 'SoleDesk'}
                </div>
              )}
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280]">
                <Lock className="w-3.5 h-3.5 text-[#0F766E]" />
                {tr("Counter Locked")}
              </span>
            </div>

            <div>
              <LanguagePicker />
              <h1 className="text-lg font-bold text-[#111827]">{tr("Sign in to open register")}</h1>
              <p className="text-xs text-slate-500"><span>SoleDesk {appVersion}</span> · RS Nextward</p>
              {new URLSearchParams(window.location.search).get('update') === 'interrupted' &&
                <p role="alert" className="text-amber-800 text-sm">The update did not finish. Your working version is still active.</p>}
              <p className="text-xs text-[#6B7280] mt-0.5">
                {activeStore.name} · {activeStore.code} ({activeStore.registerId})
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">
                {tr("Select Staff Member")}
              </div>
              <div className="grid grid-cols-1 gap-2">
                {operators.map((op) => {
                  const active = op.id === selectedOp?.id;
                  const branch = settings.stores.find((s) => s.id === op.assignedStoreId);
                  return (
                    <button
                      key={op.id}
                      disabled={checking}
                      type="button"
                      onClick={() => {
                        setSelectedOpId(op.id);
                        setPin('');
                        setError('');
                      }}
                      className={`w-full px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                        active
                          ? 'bg-[#ECFDF5] border-[#0F766E]'
                          : 'bg-white border-[#E2E6EC] hover:bg-[#F6F7F9]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                            active ? 'bg-[#0F766E] text-white' : 'bg-[#EEF1F5] text-[#4B5563]'
                          }`}
                        >
                          {op.role === 'manager' ? (
                            <ShieldCheck className="w-4 h-4" />
                          ) : (
                            <User className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#111827] truncate">
                            {op.name}
                          </div>
                          <div className="text-xs text-[#6B7280] capitalize">
                            {op.id === settings.ownerOperatorId ? tr('Owner') : tr(op.role === 'manager' ? 'Manager' : 'Cashier')}
                            {branch ? ` · ${branch.code}` : ''}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          op.role === 'manager' ? 'text-[#0F766E]' : 'text-[#6B7280]'
                        }`}
                      >
                        {tr(op.id === settings.ownerOperatorId ? 'Owner' : op.role === 'manager' ? 'Manager' : 'Cashier')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-[#9CA3AF] flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F3F5]">
            <div className="flex items-center gap-3">
              {onReset && <button type="button" disabled={checking} className="text-teal-800 font-semibold text-sm" onClick={onReset}>{tr("Forgot owner PIN?")}</button>}
              <span>Powered by {settings.companyName || 'RS Nextward'}</span>
            </div>
          </div>
        </div>

        {/* Right: Touch PIN Keypad */}
        <div className="p-6 bg-[#F9FAFB] flex flex-col justify-center gap-4">
          <div className="text-center">
            <div className="text-xs font-medium text-[#6B7280]">
              {tr("Enter PIN for")} <span className="text-[#111827] font-semibold">{selectedOp?.name}</span>
            </div>
            <div
              className="mt-3 h-12 rounded-xl bg-white border border-[#E2E6EC] flex items-center justify-center gap-2.5"
              aria-live="polite"
            >
              {pin.length === 0 ? (
                <span className="text-xs text-[#9CA3AF]">{tr("Enter 4+ digit PIN")}</span>
              ) : (
                Array.from({ length: pin.length }).map((_, i) => (
                  <span key={i} className="w-3 h-3 rounded-full bg-[#111827]" />
                ))
              )}
            </div>
            {error && (
              <div role="alert" className="text-xs font-medium text-[#DC2626] mt-2">
                {error}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={checking}
                onClick={() => appendDigit(digit)}
                className="h-14 rounded-xl bg-white border border-[#E2E6EC] text-lg font-bold font-numeric text-[#111827] hover:bg-[#ECFDF5] hover:border-[#0F766E] active:scale-[0.97] transition-all disabled:opacity-40"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              disabled={checking}
              onClick={() => {
                setPin('');
                setError('');
              }}
              className="h-14 rounded-xl bg-white border border-[#E2E6EC] text-xs font-semibold text-[#6B7280] hover:bg-[#EEF1F5] disabled:opacity-40"
            >
              {tr("Clear")}
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={() => appendDigit('0')}
              className="h-14 rounded-xl bg-white border border-[#E2E6EC] text-lg font-bold font-numeric text-[#111827] hover:bg-[#ECFDF5] hover:border-[#0F766E] active:scale-[0.97] transition-all disabled:opacity-40"
            >
              0
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={handleBackspace}
              aria-label="Backspace"
              className="h-14 rounded-xl bg-white border border-[#E2E6EC] flex items-center justify-center text-[#4B5563] hover:bg-[#EEF1F5] disabled:opacity-40"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>

          <button
            type="button"
            disabled={pin.length < 4 || checking}
            onClick={() => submitPin(pin)}
            className="min-h-[48px] w-full rounded-xl bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40 transition-colors"
          >
            {checking ? tr('Checking…') : tr('Unlock Counter')}
          </button>
        </div>
      </div>
    </div>
  );
};
