import React, { useState } from 'react';
import { Building2, Check, Cloud, ShieldCheck, X } from 'lucide-react';
import type { OperatorAccount, StoreBranch, StoreSettings } from '../types/pos';

interface ShopSetupWizardModalProps {
  settings: StoreSettings;
  activeStore: StoreBranch;
  cloudUserEmail?: string | null;
  onConnectCloud: () => Promise<void>;
  onComplete: (payload: {
    shopName: string;
    branch: StoreBranch;
    lankaQrMerchantId: string;
    lankaQrBankCode: string;
    manager: OperatorAccount;
    cashierPin?: string;
  }) => void;
  onClose: () => void;
}

export const ShopSetupWizardModal: React.FC<ShopSetupWizardModalProps> = ({
  settings,
  activeStore,
  cloudUserEmail,
  onConnectCloud,
  onComplete,
  onClose,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState('');

  // Step 1: Shop & Primary Branch
  const [shopName, setShopName] = useState(settings.shopName ?? '');
  const [branchName, setBranchName] = useState(activeStore.name);
  const [branchCode, setBranchCode] = useState(activeStore.code);
  const [city, setCity] = useState(activeStore.city || 'Colombo');
  const [phone, setPhone] = useState(activeStore.phone || '+94 ');
  const [address, setAddress] = useState(activeStore.address);
  const [brn, setBrn] = useState(activeStore.brn || '');
  const [vatNumber, setVatNumber] = useState(activeStore.vatNumber || '');
  const [tinNumber, setTinNumber] = useState(activeStore.tinNumber || '');
  const [lankaQrMerchantId, setLankaQrMerchantId] = useState(
    settings.lankaQrMerchantId || '',
  );
  const [lankaQrBankCode, setLankaQrBankCode] = useState(
    settings.lankaQrBankCode || '7010',
  );

  // Step 2: Owner / Manager PIN Account
  const existingManager =
    settings.operators.find((o) => o.role === 'manager') ?? settings.operators[0];
  const [managerName, setManagerName] = useState(existingManager?.name || 'Store Owner');
  const [managerPin, setManagerPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [cashierPin, setCashierPin] = useState('');

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) {
      setError('Enter your shop / business name.');
      return;
    }
    if (!branchName.trim()) {
      setError('Enter your main branch name.');
      return;
    }
    setError('');
    setStep(2);
  };

  const handleFinish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerName.trim()) {
      setError('Enter the owner or manager name.');
      return;
    }
    if (!/^\d{4,8}$/.test(managerPin)) {
      setError('Manager PIN must be 4 to 8 digits.');
      return;
    }
    if (managerPin !== confirmPin) {
      setError('Manager PINs do not match.');
      return;
    }
    if (cashierPin && !/^\d{4,8}$/.test(cashierPin)) {
      setError('Cashier PIN must be 4 to 8 digits (or leave blank to keep current).');
      return;
    }

    const cleanCode = (branchCode.trim() || branchName.slice(0, 3))
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');

    const updatedBranch: StoreBranch = {
      ...activeStore,
      code: cleanCode || 'MAIN',
      name: branchName.trim(),
      city: city.trim() || 'Colombo',
      phone: phone.trim(),
      address: address.trim(),
      brn: brn.trim(),
      vatNumber: vatNumber.trim(),
      tinNumber: tinNumber.trim(),
      receiptPrefix: `${cleanCode || 'MAIN'}-`,
    };

    const manager: OperatorAccount = {
      id: existingManager?.id ?? 'op-mgr',
      name: managerName.trim(),
      role: 'manager',
      pin: managerPin,
      assignedStoreId: updatedBranch.id,
    };

    setError('');
    onComplete({
      shopName: shopName.trim(),
      branch: updatedBranch,
      lankaQrMerchantId: lankaQrMerchantId.trim() || settings.lankaQrMerchantId || '10498271001',
      lankaQrBankCode: lankaQrBankCode.trim() || settings.lankaQrBankCode || '7010',
      manager,
      cashierPin: cashierPin || undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Register and set up shop"
    >
      <div className="w-full max-w-xl bg-white border border-[#E2E6EC] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-start justify-between px-6 py-4 border-b border-[#E2E6EC]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#ECFDF5] text-[#0F766E] flex items-center justify-center shrink-0">
              {step === 1 ? <Building2 className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111827]">
                {step === 1 ? 'Register Shop & Main Branch' : 'Owner Manager Account & Cloud Sync'}
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Step {step} of 2 · Configure this counter PC for commercial use
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup wizard"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 1 ? (
          <form onSubmit={handleNext} className="flex flex-col flex-1 min-h-0">
            <div className="p-6 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">
                  Shop / Business Name
                </label>
                <input
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Ceylon Step Footwear & Bags"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Main Branch Name</label>
                <input
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="e.g. Colombo Flagship"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Branch Code</label>
                <input
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value.toUpperCase())}
                  placeholder="CMB"
                  maxLength={5}
                  className="w-full min-h-[40px] px-3 font-numeric uppercase rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">City</label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Colombo"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Phone Number</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+94 11 234 5678"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Branch Address</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="No. 142 Galle Road, Colombo 03"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">BRN (optional)</label>
                <input
                  value={brn}
                  onChange={(e) => setBrn(e.target.value)}
                  placeholder="PV 00248192"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">VAT / TIN (optional)</label>
                <input
                  value={vatNumber}
                  onChange={(e) => {
                    setVatNumber(e.target.value);
                    if (!tinNumber) setTinNumber(e.target.value.split('-')[0] || '');
                  }}
                  placeholder="114567890-7000"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  LankaQR Merchant ID (optional)
                </label>
                <input
                  value={lankaQrMerchantId}
                  onChange={(e) => setLankaQrMerchantId(e.target.value)}
                  placeholder="10498271001"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Bank Code</label>
                <input
                  value={lankaQrBankCode}
                  onChange={(e) => setLankaQrBankCode(e.target.value)}
                  placeholder="7010"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              {error && <p className="sm:col-span-2 text-xs text-[#DC2626] font-medium">{error}</p>}
            </div>
            <div className="flex items-center justify-between px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
              >
                Continue to Owner PIN
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleFinish} className="flex flex-col flex-1 min-h-0">
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="rounded-xl border border-[#E2E6EC] bg-[#F6F7F9] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Cloud className="w-4 h-4 text-[#0F766E] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#111827]">
                      {cloudUserEmail ? 'Cloud Sync Connected' : 'Connect Shop Owner Google Account (Recommended)'}
                    </div>
                    <div className="text-[11px] text-[#6B7280] truncate">
                      {cloudUserEmail
                        ? `Linked to ${cloudUserEmail}`
                        : 'Backs up sales summaries, customers, and audit activity to Firestore.'}
                    </div>
                  </div>
                </div>
                {cloudUserEmail ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                    <Check className="w-3.5 h-3.5" />
                    Linked
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={onConnectCloud}
                    className="min-h-[34px] px-3 rounded-lg bg-[#111827] text-white text-[11px] font-semibold shrink-0 hover:bg-[#1F2937]"
                  >
                    Sign in with Google
                  </button>
                )}
              </div>

              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Owner / Manager Name</label>
                <input
                  required
                  value={managerName}
                  onChange={(e) => setManagerName(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">
                    New Manager PIN (4–8 digits)
                  </label>
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    value={managerPin}
                    onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••"
                    className="w-full min-h-[40px] px-3 font-numeric tracking-widest rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Confirm Manager PIN</label>
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••"
                    className="w-full min-h-[40px] px-3 font-numeric tracking-widest rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Reset Cashier PIN (optional, 4–8 digits)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  value={cashierPin}
                  onChange={(e) => setCashierPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="Leave blank to keep existing cashier PIN"
                  className="w-full min-h-[40px] px-3 font-numeric tracking-widest rounded-lg border border-[#E2E6EC]"
                />
              </div>

              {error && <p className="text-xs text-[#DC2626] font-medium">{error}</p>}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep(1);
                }}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563]"
              >
                Back
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
              >
                Complete Shop Setup & Open
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
