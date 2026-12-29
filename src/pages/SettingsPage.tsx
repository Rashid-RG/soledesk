import React, { useRef, useState } from 'react';
import {
  Building2,
  Check,
  Cloud,
  CloudOff,
  Download,
  Image as ImageIcon,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { CURRENCY_PRESETS } from '../domain/posMath';
import { processLogoFileToDataUrl } from '../domain/logoUtils';
import type {
  InvoiceMode,
  OperatorAccount,
  OperatorRole,
  Sale,
  ShoeCategory,
  SizeScale,
  StoreBranch,
  TaxMode,
} from '../types/pos';
import { ALL_RETAIL_CATEGORIES } from '../data/shop';
import { exportSnapshotJson, parseImportedSnapshot } from '../storage/idbStore';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ManagerPinModal } from '../components/ManagerPinModal';
import { hasMerchant } from '../domain/lankaQr';
import { newPinError } from '../domain/pinCrypto';
import { isStarter } from '../domain/staff';
import { ReceiptModal } from '../components/ReceiptModal';

type SettingsTab = 'branches' | 'tax' | 'categories' | 'sync' | 'app';

export const SettingsPage: React.FC = () => {
  const {
    db,
    isOnline,
    activeOperator,
    activeStore,
    pendingSyncCount,
    failedSyncCount,
    cloudUser,
    isSyncing,
    lastSyncedAt,
    signInCloud,
    signOutCloud,
    drainSyncOutbox,
    retryFailedSync,
    pushFullBackupToCloud,
    pullFromCloud,
    lockCounter,
    upsertOperator,
    deleteOperator,
    updateSettings,
    switchStore,
    upsertStore,
    deleteStore,
    applySriLankaPreset,
    importBackupSnapshot,
    pushToast,
  } = usePOS();

  const { isInstallable, isInstalled, install } = usePWAInstall();
  const fileRef = useRef<HTMLInputElement>(null);
  const companyLogoInputRef = useRef<HTMLInputElement>(null);
  const branchLogoInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<SettingsTab>('branches');
  const [previewReceipt, setPreviewReceipt] = useState<Sale | null>(null);

  // Branch editor modal state
  const [editingBranch, setEditingBranch] = useState<StoreBranch | null>(null);
  const [approval, setApproval] = useState<{
    title: string; description: string; run: (pin: string) => Promise<void>;
  } | null>(null);

  // Operator editor modal state
  const [editingOperator, setEditingOperator] = useState<OperatorAccount | null>(null);
  const [confirmStaffPin, setConfirmStaffPin] = useState('');
  const [operatorPinDraft, setOperatorPinDraft] = useState('');

  // Tax & Receipts form state
  const [shopNameInput, setShopNameInput] = useState(db.settings.shopName ?? '');
  const [companyName, setCompanyName] = useState(db.settings.companyName);
  const [currencyCode, setCurrencyCode] = useState(db.settings.currencyCode);
  const [taxLabel, setTaxLabel] = useState(db.settings.taxLabel);
  const [taxMode, setTaxMode] = useState<TaxMode>(db.settings.taxMode);
  const [invoiceMode, setInvoiceMode] = useState<InvoiceMode>(db.settings.invoiceMode ?? 'TAX_INVOICE');
  const [taxPct, setTaxPct] = useState((db.settings.defaultTaxRateBps / 100).toFixed(2));
  const [ssclEnabled, setSsclEnabled] = useState(Boolean(db.settings.ssclEnabled));
  const [ssclPct, setSsclPct] = useState(((db.settings.ssclRateBps ?? 125) / 100).toFixed(2));
  const [timezone, setTimezone] = useState(db.settings.timezone);
  const [whatsappCode, setWhatsappCode] = useState(db.settings.whatsappCountryCode);
  const [loyaltyPtsPer100, setLoyaltyPtsPer100] = useState(
    String(Math.round((db.settings.loyaltyPointsPerUnit || 0.01) * 100)),
  );
  const [loyaltyValUnits, setLoyaltyValUnits] = useState(
    ((db.settings.loyaltyPointValueCents || 100) / 100).toFixed(2),
  );
  const [scale, setScale] = useState<SizeScale>(db.settings.primarySizeScale);
  const [receiptWidth, setReceiptWidth] = useState<'80mm' | '58mm' | 'a4'>(db.settings.receiptWidth);
  const [receiptFooter, setReceiptFooter] = useState(db.settings.receiptFooter);
  const [lankaQrMerchantName, setLankaQrMerchantName] = useState(
    db.settings.lankaQrMerchantName ?? activeStore.name,
  );
  const [lankaQrMerchantId, setLankaQrMerchantId] = useState(
    db.settings.lankaQrMerchantId ?? '',
  );
  const [lankaQrBankCode, setLankaQrBankCode] = useState(
    db.settings.lankaQrBankCode ?? '',
  );
  const [lankaQrCity, setLankaQrCity] = useState(
    db.settings.lankaQrCity ?? activeStore.city ?? 'Colombo',
  );

  const handleSaveTaxAndReceipts = (e: React.FormEvent) => {
    e.preventDefault();
    const preset = CURRENCY_PRESETS.find((c) => c.code === currencyCode) ?? CURRENCY_PRESETS[0];
    const ptsPer100 = Math.max(0, Number.parseFloat(loyaltyPtsPer100) || 1);
    const valCents = Math.max(1, Math.round((Number.parseFloat(loyaltyValUnits) || 1) * 100));
    updateSettings({
      companyName: companyName.trim() || 'RS Nextward',
      currencyCode: preset.code,
      currencySymbol: preset.symbol,
      taxLabel: taxLabel.trim() || 'VAT',
      taxMode,
      invoiceMode,
      defaultTaxRateBps: Math.max(0, Math.round((Number.parseFloat(taxPct) || 0) * 100)),
      ssclEnabled,
      ssclRateBps: Math.max(0, Math.round((Number.parseFloat(ssclPct) || 0) * 100)),
      timezone: timezone.trim() || 'Asia/Colombo',
      whatsappCountryCode: whatsappCode.replace(/[^\d]/g, '') || '94',
      loyaltyPointsPerUnit: ptsPer100 / 100,
      loyaltyPointValueCents: valCents,
      primarySizeScale: scale,
      receiptWidth,
      receiptFooter: receiptFooter.trim(),
      lankaQrMerchantName: lankaQrMerchantName.trim() || activeStore.name,
      lankaQrMerchantId: lankaQrMerchantId.trim(),
      lankaQrBankCode: lankaQrBankCode.trim(),
      lankaQrCity: lankaQrCity.trim() || activeStore.city || 'Colombo',
    });
  };

  const handleApplySriLanka = () => {
    applySriLankaPreset();
    setCurrencyCode('LKR');
    setTaxLabel('VAT');
    setTaxMode('inclusive');
    setInvoiceMode('TAX_INVOICE');
    setTaxPct('18.00');
    setSsclPct('1.25');
    setTimezone('Asia/Colombo');
    setWhatsappCode('94');
    setLoyaltyPtsPer100('1');
    setLoyaltyValUnits('1.00');
  };

  const toggleCategory = (cat: ShoeCategory) => {
    const current = db.settings.enabledCategories ?? ALL_RETAIL_CATEGORIES;
    const exists = current.includes(cat);
    if (exists && current.length <= 1) {
      pushToast('Keep at least one category enabled.', 'warn');
      return;
    }
    const next = exists ? current.filter((c) => c !== cat) : [...current, cat];
    updateSettings({ enabledCategories: next });
  };

  const openNewBranch = () => {
    setEditingBranch({
      id: `store-${Date.now().toString(36)}`,
      code: '',
      name: '',
      address: '',
      city: 'Colombo',
      phone: '+94 ',
      brn: activeStore.brn,
      tinNumber: activeStore.tinNumber ?? '',
      vatNumber: activeStore.vatNumber,
      receiptPrefix: '',
      registerId: `POS-0${db.settings.stores.length + 1}`,
      managerName: '',
      receiptFooter: activeStore.receiptFooter,
      active: true,
    });
  };

  const handleSaveBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !editingBranch.name.trim()) return;
    const code = (editingBranch.code.trim() || editingBranch.name.slice(0, 3))
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const prefix = editingBranch.receiptPrefix.trim() || `${code}-`;
    upsertStore({
      ...editingBranch,
      code,
      name: editingBranch.name.trim(),
      receiptPrefix: prefix.endsWith('-') ? prefix : `${prefix}-`,
    });
    setEditingBranch(null);
  };

  const handleDownloadBackup = () => {
    const json = exportSnapshotJson(db);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `soledesk-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported local JSON backup', 'ok');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snap = parseImportedSnapshot(text, db.settings);
      setApproval({
        title: 'Replace local records?',
        description: `Restore ${snap.settings.storeName} with ${snap.sales.length} invoices. This replaces local business records and keeps this register’s staff. Sign in again after restoring.`,
        run: pin => importBackupSnapshot(snap, pin),
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Invalid backup file.', 'error');
    }
    e.target.value = '';
  };

  const handleCompanyLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      updateSettings({
        companyLogoDataUrl: dataUrl,
        showLogoOnReceipt: db.settings.showLogoOnReceipt ?? true,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to upload logo.', 'error');
    }
  };

  const handleSaveShopName = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({ shopName: shopNameInput.trim() });
  };

  const handleBranchLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingBranch) return;
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      setEditingBranch({ ...editingBranch, logoDataUrl: dataUrl });
      pushToast('Branch logo ready — click Save Branch to apply.', 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to upload branch logo.', 'error');
    }
  };

  const handleOpenSampleReceipt = () => {
    const latest = db.sales.find((s) => s.status !== 'VOIDED');
    if (latest) {
      setPreviewReceipt(latest);
      return;
    }
    const sampleSale: Sale = {
      id: 'sample-preview',
      storeId: activeStore.id,
      storeName: activeStore.name,
      receiptNo: `${activeStore.receiptPrefix || 'CMB-'}PREVIEW-0001`,
      invoiceType: db.settings.invoiceMode ?? 'TAX_INVOICE',
      status: 'COMPLETED',
      items: [
        {
          variantId: 'sample-v1',
          styleId: 'sample-s1',
          productType: 'FOOTWEAR',
          brand: 'Northline',
          styleName: 'Strider Knit Runner',
          colorway: 'Slate Grey',
          euSize: 42,
          width: 'Standard',
          sku: 'STR-SLA-42-D',
          qty: 1,
          returnedQty: 0,
          unitPriceCents: 1890000,
          discountCents: 0,
          taxCents: 288305,
          lineTotalCents: 1890000,
          taxRateBps: db.settings.defaultTaxRateBps,
        },
      ],
      subtotalCents: 1890000,
      itemDiscountCents: 0,
      cartDiscountCents: 0,
      loyaltyDiscountCents: 0,
      taxCents: 288305,
      grandTotalCents: 1890000,
      tenders: [{ id: 't-sample', method: 'CARD', amountCents: 1890000 }],
      customerId: null,
      loyaltyPointsEarned: 189,
      loyaltyPointsRedeemed: 0,
      cashierId: activeOperator.id,
      cashierName: activeOperator.name,
      shiftId: null,
      syncStatus: 'SYNCED',
      createdAt: new Date().toISOString(),
    };
    setPreviewReceipt(sampleSale);
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Multi-Store & System Settings
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Configure store branches, Sri Lanka tax & receipts, product categories, operators, cloud sync, and Windows installation.
          </p>
        </div>

        <span className="text-xs text-[#6B7280] font-medium pt-1">
          {db.settings.companyName} · {db.settings.stores.length} branch
          {db.settings.stores.length === 1 ? '' : 'es'}
        </span>
      </div>

      {/* Dedicated Settings Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-xl overflow-x-auto">
        {(
          [
            { id: 'branches', label: 'Branches & Stores' },
            { id: 'tax', label: 'Sri Lanka Tax & Receipts' },
            { id: 'categories', label: 'Products & Categories' },
            { id: 'sync', label: 'Sync & Operators' },
            { id: 'app', label: 'Windows App & Backups' },
          ] as Array<{ id: SettingsTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              tab === t.id
                ? 'bg-[#0F766E] text-white'
                : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F6F7F9]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: BRANCHES & STORES */}
      {tab === 'branches' && (
        <div className="space-y-6">
          {/* Shop Profile & Company Logo Card */}
          <section className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-28 h-20 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F6F7F9] flex items-center justify-center overflow-hidden shrink-0 p-2">
                  {db.settings.companyLogoDataUrl ? (
                    <img
                      src={db.settings.companyLogoDataUrl}
                      alt="Company logo"
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <div className="text-center text-[#9CA3AF]">
                      <ImageIcon className="w-5 h-5 mx-auto mb-1" />
                      <span className="text-[10px] font-medium block">No Logo</span>
                    </div>
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-base font-semibold text-[#111827]">
                    Shop Profile & Company Logo
                  </h2>
                  <p className="text-xs text-[#6B7280] max-w-md">
                    Set your shop name and logo (PNG, JPG, or WebP) once to display in the sidebar and print crisply on 80mm, 58mm, and A4 Tax Invoices. Stored offline inside your local database.
                  </p>
                  <label className="inline-flex items-center gap-2 pt-1 text-xs font-medium text-[#111827] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={db.settings.showLogoOnReceipt !== false}
                      onChange={(e) => updateSettings({ showLogoOnReceipt: e.target.checked })}
                      className="w-4 h-4 accent-[#0F766E]"
                    />
                    Show logo on printed receipts & Tax Invoices
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  ref={companyLogoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleCompanyLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => companyLogoInputRef.current?.click()}
                  className="min-h-[40px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {db.settings.companyLogoDataUrl ? 'Change Logo' : 'Upload Logo'}
                </button>
                {db.settings.companyLogoDataUrl && (
                  <button
                    type="button"
                    onClick={() => updateSettings({ companyLogoDataUrl: '' })}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] text-[#DC2626] text-xs font-medium hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenSampleReceipt}
                  className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-[#111827] text-xs font-medium hover:bg-[#F6F7F9]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Test Receipt
                </button>
              </div>
            </div>

            <form
              onSubmit={handleSaveShopName}
              className="pt-4 border-t border-[#F1F3F5] flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1 max-w-md">
                <label
                  htmlFor="shop-name-input"
                  className="block text-xs font-medium text-[#4B5563] mb-1"
                >
                  Shop / Business Name (printed on receipts & sidebar)
                </label>
                <input
                  id="shop-name-input"
                  type="text"
                  value={shopNameInput}
                  onChange={(e) => setShopNameInput(e.target.value)}
                  placeholder="e.g. Ceylon Step Footwear"
                  className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white text-[#111827]"
                />
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] shrink-0"
              >
                Save Shop Name
              </button>
            </form>
          </section>

          <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Store Branches</h2>
              <p className="text-xs text-[#6B7280]">
                Sell one SoleDesk deployment across multiple stores with unique receipt prefixes, BRN/VAT details, and register IDs.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewBranch}
              className="min-h-[40px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
            >
              <Plus className="w-4 h-4" />
              Add Branch
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {db.settings.stores.map((branch) => {
              const isCurrent = branch.id === activeStore.id;
              return (
                <div
                  key={branch.id}
                  className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                    isCurrent ? 'border-[#0F766E]' : 'border-[#E2E6EC]'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {branch.logoDataUrl ? (
                          <img
                            src={branch.logoDataUrl}
                            alt={branch.name}
                            className="w-7 h-7 rounded object-contain border border-[#E2E6EC] bg-white shrink-0"
                          />
                        ) : (
                          <Building2 className={`w-4 h-4 shrink-0 ${isCurrent ? 'text-[#0F766E]' : 'text-[#6B7280]'}`} />
                        )}
                        <h3 className="text-sm font-bold text-[#111827] truncate">{branch.name}</h3>
                      </div>
                      <span className="text-[11px] font-numeric font-semibold text-[#4B5563] shrink-0">
                        {branch.code}
                      </span>
                    </div>
                    <p className="text-xs text-[#4B5563]">{branch.address}</p>
                    <p className="text-xs font-numeric text-[#6B7280]">
                      {branch.phone} · {branch.registerId} · Prefix {branch.receiptPrefix}
                    </p>
                    {(branch.brn || branch.vatNumber) && (
                      <div className="text-[11px] font-numeric text-[#6B7280] pt-1 border-t border-[#F1F3F5]">
                        {branch.brn ? `BRN: ${branch.brn}` : ''}
                        {branch.brn && branch.vatNumber ? ' · ' : ''}
                        {branch.vatNumber ? `VAT: ${branch.vatNumber}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F1F3F5]">
                    {isCurrent ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E]">
                        <Check className="w-3.5 h-3.5" />
                        Active Register
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => switchStore(branch.id)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937]"
                      >
                        Switch Here
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingBranch(branch)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
                      >
                        Edit
                      </button>
                      {db.settings.stores.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deleteStore(branch.id)}
                          aria-label={`Remove branch ${branch.name}`}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      )}

      {/* TAB 2: SRI LANKA TAX & RECEIPTS */}
      {tab === 'tax' && (
        <form
          onSubmit={handleSaveTaxAndReceipts}
          className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#F1F3F5]">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                Regional Tax, Currency & Receipt Defaults
              </h2>
              <p className="text-xs text-[#6B7280]">
                Pre-configured for Sri Lanka retail (LKR Rs., 18% VAT inclusive, Asia/Colombo, +94 WhatsApp).
              </p>
            </div>
            <button
              type="button"
              onClick={handleApplySriLanka}
              className="min-h-[38px] px-4 rounded-lg border border-[#0F766E] text-[#0F766E] text-xs font-semibold hover:bg-[#ECFDF5]"
            >
              Apply Sri Lanka Profile
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Software / License Owner</label>
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Currency</label>
              <select
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
              >
                {CURRENCY_PRESETS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Timezone</label>
              <input
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Tax Label (e.g. VAT / GST)</label>
              <input
                value={taxLabel}
                onChange={(e) => setTaxLabel(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Tax Mode & Rate (%)</label>
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <select
                  value={taxMode}
                  onChange={(e) => setTaxMode(e.target.value as TaxMode)}
                  className="min-h-[40px] px-2 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="inclusive">Inclusive</option>
                  <option value="exclusive">Exclusive</option>
                </select>
                <input
                  value={taxPct}
                  onChange={(e) => setTaxPct(e.target.value)}
                  className="min-h-[40px] px-2.5 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">WhatsApp Country Code</label>
              <input
                value={whatsappCode}
                onChange={(e) => setWhatsappCode(e.target.value)}
                placeholder="94"
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#4B5563] mb-1">
                Loyalty Earn (pts per 100 {currencyCode})
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={loyaltyPtsPer100}
                onChange={(e) => setLoyaltyPtsPer100(e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">
                Point Value ({currencyCode} per 1 pt)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={loyaltyValUnits}
                onChange={(e) => setLoyaltyValUnits(e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">
                Footwear Scale & Thermal Width
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={scale}
                  onChange={(e) => setScale(e.target.value as SizeScale)}
                  className="min-h-[40px] px-2 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="EU">EU</option>
                  <option value="US_M">US Men</option>
                  <option value="US_W">US Women</option>
                  <option value="UK">UK</option>
                </select>
                <select
                  value={receiptWidth}
                  onChange={(e) => setReceiptWidth(e.target.value as '80mm' | '58mm' | 'a4')}
                  className="min-h-[40px] px-2 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="80mm">80mm</option>
                  <option value="58mm">58mm</option>
                  <option value="a4">A4 Invoice</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Invoice Format (IRD)</label>
              <select
                value={invoiceMode}
                onChange={(e) => setInvoiceMode(e.target.value as InvoiceMode)}
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
              >
                <option value="TAX_INVOICE">Tax Invoice (VAT + TIN + Words)</option>
                <option value="SIMPLIFIED">Simplified Retail Receipt</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block font-medium text-[#4B5563] mb-1">
                Sri Lanka SSCL Turnover Levy Tracking (internal reports & CSV)
              </label>
              <div className="flex flex-wrap items-center gap-3 min-h-[40px]">
                <label className="inline-flex items-center gap-2 text-xs text-[#111827] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ssclEnabled}
                    onChange={(e) => setSsclEnabled(e.target.checked)}
                    className="w-4 h-4 accent-[#0F766E]"
                  />
                  Track estimated SSCL separately
                </label>
                {ssclEnabled && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#6B7280]">Effective %:</span>
                    <input
                      value={ssclPct}
                      onChange={(e) => setSsclPct(e.target.value)}
                      className="w-20 min-h-[34px] px-2 font-numeric rounded-lg border border-[#E2E6EC]"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block font-medium text-[#4B5563] mb-1">Default Receipt Footer</label>
              <input
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>

            <div className="md:col-span-3 pt-4 border-t border-[#F1F3F5] space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#111827]">Dynamic LankaQR & Security</h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  {hasMerchant(lankaQrMerchantId.trim(), lankaQrBankCode.trim())
                    ? 'Check both numbers with your bank before accepting a QR payment.'
                    : 'LankaQR is off. Enter your bank-issued merchant ID and bank code to enable it.'}
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">LankaQR Merchant Name</label>
                  <input
                    value={lankaQrMerchantName}
                    onChange={(e) => setLankaQrMerchantName(e.target.value)}
                    placeholder="SoleDesk Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Merchant ID</label>
                  <input
                    value={lankaQrMerchantId}
                    onChange={(e) => setLankaQrMerchantId(e.target.value)}
                    placeholder="Bank-issued merchant ID"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Bank Code</label>
                  <input
                    value={lankaQrBankCode}
                    onChange={(e) => setLankaQrBankCode(e.target.value)}
                    placeholder="Bank code"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Merchant City</label>
                  <input
                    value={lankaQrCity}
                    onChange={(e) => setLankaQrCity(e.target.value)}
                    placeholder="Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-600">Staff sign in with a PIN whenever the register opens.</p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-[#F1F3F5]">
            <span className="text-xs text-[#6B7280]">SoleDesk POS · Engineered by RS Nextward</span>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
            >
              Save Tax & Receipt Defaults
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PRODUCTS & CATEGORIES */}
      {tab === 'categories' && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">
              Enabled Store Categories
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Choose which footwear, handbag, backpack, wallet, and accessory categories appear as filter tabs on the Register screen.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-2">
            {ALL_RETAIL_CATEGORIES.map((cat) => {
              const enabled = (db.settings.enabledCategories ?? ALL_RETAIL_CATEGORIES).includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className={`min-h-[46px] px-4 rounded-xl border flex items-center justify-between gap-2 text-xs font-semibold transition-colors ${
                    enabled
                      ? 'bg-[#ECFDF5] border-[#0F766E] text-[#0F766E]'
                      : 'bg-[#F6F7F9] border-[#E2E6EC] text-[#6B7280]'
                  }`}
                >
                  <span>{cat}</span>
                  {enabled && <Check className="w-4 h-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: SYNC & OPERATORS */}
      {tab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <section className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {isOnline && cloudUser ? (
                  <Cloud className="w-5 h-5 text-[#0F766E]" />
                ) : (
                  <CloudOff className="w-5 h-5 text-[#6B7280]" />
                )}
                <div>
                  <h2 className="text-base font-semibold text-[#111827]">Background Cloud Sync</h2>
                  <p className="text-xs text-[#6B7280]">
                    {cloudUser
                      ? `Signed in as ${cloudUser.email}`
                      : 'Running offline-first on local IndexedDB storage'}
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-semibold ${isOnline ? 'text-[#15803D]' : 'text-[#B45309]'}`}
              >
                {isOnline ? 'Online' : 'Offline'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3 bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg p-3.5 text-xs">
              <div>
                <div className="text-[#6B7280]">Pending Queue</div>
                <div className="text-lg font-bold font-numeric text-[#111827] mt-0.5">
                  {pendingSyncCount}
                </div>
              </div>
              <div>
                <div className="text-[#6B7280]">Failed Retries</div>
                <div
                  className={`text-lg font-bold font-numeric mt-0.5 ${
                    failedSyncCount > 0 ? 'text-[#DC2626]' : 'text-[#111827]'
                  }`}
                >
                  {failedSyncCount}
                </div>
              </div>
              <div>
                <div className="text-[#6B7280]">Last Sync</div>
                <div className="text-xs font-numeric font-semibold text-[#111827] mt-2">
                  {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : 'Local only'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!cloudUser ? (
                <button
                  type="button"
                  onClick={signInCloud}
                  className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
                >
                  Connect Google Cloud Sync
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!isOnline || isSyncing}
                    onClick={drainSyncOutbox}
                    className="min-h-[40px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E] disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    {isSyncing ? 'Syncing…' : 'Sync Queue'}
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline || isSyncing}
                    onClick={pushFullBackupToCloud}
                    className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9] disabled:opacity-40"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Push Full Store
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline || isSyncing}
                    onClick={pullFromCloud}
                    className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9] disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Pull & Merge
                  </button>
                  {failedSyncCount > 0 && (
                    <button
                      type="button"
                      onClick={retryFailedSync}
                      className="min-h-[40px] px-3.5 rounded-lg border border-[#FECACA] text-xs font-semibold text-[#DC2626]"
                    >
                      Retry Failed
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={signOutCloud}
                    className="min-h-[40px] px-3.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563]"
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </section>

          <section className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">Counter Operators</h2>
                <p className="text-xs text-[#6B7280]">
                  Add cashiers and managers here. Lock the counter to switch staff.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOperatorPinDraft(''); setConfirmStaffPin('');
                  setEditingOperator({
                    id: 'op-' + crypto.randomUUID(),
                    name: '',
                    role: 'cashier',
                    pin: '',
                    assignedStoreId: activeStore.id,
                  });
                }}
                className="min-h-[34px] px-3 inline-flex items-center gap-1 rounded-lg bg-[#0F766E] text-white text-xs font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Staff
              </button>
            </div>
            <div className="space-y-2 pt-1">
              {db.settings.operators.map((op) => {
                const branch = db.settings.stores.find((b) => b.id === op.assignedStoreId);
                const isActive = activeOperator.id === op.id;
                return (
                  <div
                    key={op.id}
                    className={`w-full px-4 py-3 rounded-lg border flex items-center justify-between gap-2 ${
                      isActive ? 'bg-[#ECFDF5] border-[#0F766E]' : 'bg-white border-[#E2E6EC]'
                    }`}
                  >
                    <div className="text-left flex-1 min-w-0">
                      <div className="text-sm font-semibold text-[#111827] truncate">{op.name}</div>
                      <div className="text-xs text-[#6B7280]">
                        {op.id === db.settings.ownerOperatorId ? 'Owner' : op.role}
                        {isStarter(op) && ' · Disabled until you set a new PIN'}
                        {branch ? ` · Assigned: ${branch.code}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isActive && (
                        <span className="text-xs font-semibold text-[#0F766E] mr-1">Active</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setOperatorPinDraft(''); setConfirmStaffPin('');
                          setEditingOperator(op);
                        }}
                        aria-label={`Edit ${op.name}`}
                        className="p-1.5 rounded-lg border border-[#E2E6EC] bg-white text-[#6B7280] hover:text-[#0F766E]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => setApproval({
                            title: 'Remove staff account?',
                            description: `Remove ${op.name} from this register? Past invoices will stay unchanged.`,
                            run: pin => deleteOperator(op.id, pin),
                          })}
                          aria-label={`Remove ${op.name}`}
                          className="p-1.5 rounded-lg border border-[#E2E6EC] bg-white text-[#6B7280] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-[#6B7280] pt-1">
              Staff PINs stay on this device. Cashier discount limit is {db.settings.managerApprovalDiscountPct}%.
              <button type="button" onClick={lockCounter} className="block mt-2 font-semibold text-teal-700">Lock and switch staff</button>
            </p>
          </section>
        </div>
      )}

      {/* TAB 5: WINDOWS APP & BACKUPS */}
      {tab === 'app' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">Windows Counter Installation</h2>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Install SoleDesk as a standalone offline Windows desktop app via Microsoft Edge or Chrome.
              For silent USB ESC/POS receipt printing and OPOS cash drawer kicks, the architecture wraps cleanly inside Tauri 2 (WebView2).
            </p>
            {isInstalled ? (
              <p className="text-xs font-semibold text-[#15803D]">
                Running in standalone installed app mode.
              </p>
            ) : isInstallable ? (
              <button
                type="button"
                onClick={install}
                className="min-h-[42px] px-4 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937]"
              >
                Install Desktop App
              </button>
            ) : (
              <p className="text-xs text-[#4B5563] bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg px-3 py-2.5">
                On Windows Edge/Chrome, click the install icon in the address bar (or Menu → Apps → Install SoleDesk).
              </p>
            )}
          </div>

          <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#111827]">Local Database Backup</h2>
            <p className="text-xs text-[#6B7280]">
              Export or restore business records as JSON. Staff accounts and PINs stay on this register.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON Backup
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
              >
                <Upload className="w-3.5 h-3.5" />
                Restore Backup
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                onChange={handleRestoreFile}
                className="hidden"
              />
            </div>
            <div className="pt-3 border-t border-[#F1F3F5] text-xs text-[#6B7280]">
              Built and maintained by <strong className="text-[#111827]">RS Nextward</strong>.
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Branch Modal */}
      {editingBranch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit store branch"
        >
          <form
            onSubmit={handleSaveBranch}
            className="w-full max-w-lg bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">
                {db.settings.stores.some((s) => s.id === editingBranch.id)
                  ? 'Edit Store Branch'
                  : 'Add Store Branch'}
              </h2>
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                aria-label="Close branch modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-2 gap-4 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Branch / Store Name</label>
                <input
                  required
                  value={editingBranch.name}
                  onChange={(e) => setEditingBranch({ ...editingBranch, name: e.target.value })}
                  placeholder="e.g. Negombo Beach Outlet"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Branch Code</label>
                <input
                  value={editingBranch.code}
                  onChange={(e) => setEditingBranch({ ...editingBranch, code: e.target.value })}
                  placeholder="NEG"
                  className="w-full min-h-[40px] px-3 font-numeric uppercase rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">City</label>
                <input
                  value={editingBranch.city}
                  onChange={(e) => setEditingBranch({ ...editingBranch, city: e.target.value })}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Address</label>
                <input
                  value={editingBranch.address}
                  onChange={(e) => setEditingBranch({ ...editingBranch, address: e.target.value })}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Phone</label>
                <input
                  value={editingBranch.phone}
                  onChange={(e) => setEditingBranch({ ...editingBranch, phone: e.target.value })}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Receipt Prefix</label>
                <input
                  value={editingBranch.receiptPrefix}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, receiptPrefix: e.target.value })
                  }
                  placeholder="NEG-"
                  className="w-full min-h-[40px] px-3 font-numeric uppercase rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Register ID</label>
                <input
                  value={editingBranch.registerId}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, registerId: e.target.value })
                  }
                  placeholder="POS-04"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Branch Manager</label>
                <input
                  value={editingBranch.managerName}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, managerName: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">BRN (Sri Lanka)</label>
                <input
                  value={editingBranch.brn}
                  onChange={(e) => setEditingBranch({ ...editingBranch, brn: e.target.value })}
                  placeholder="PV 00214890"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">IRD TIN (9-digit)</label>
                <input
                  value={editingBranch.tinNumber ?? ''}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, tinNumber: e.target.value })
                  }
                  placeholder="114567890"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">VAT Reg Number</label>
                <input
                  value={editingBranch.vatNumber}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, vatNumber: e.target.value })
                  }
                  placeholder="114567890-7000"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Branch Receipt Footer</label>
                <input
                  value={editingBranch.receiptFooter}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, receiptFooter: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2 pt-2 border-t border-[#F1F3F5]">
                <label className="block font-medium text-[#4B5563] mb-2">
                  Branch Logo Override (optional)
                </label>
                <div className="flex items-center gap-3">
                  <div className="w-20 h-14 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F6F7F9] flex items-center justify-center overflow-hidden shrink-0 p-1">
                    {editingBranch.logoDataUrl ? (
                      <img
                        src={editingBranch.logoDataUrl}
                        alt="Branch logo preview"
                        className="max-w-full max-h-full object-contain"
                      />
                    ) : (
                      <span className="text-[10px] text-[#9CA3AF] text-center leading-tight">
                        Uses shop logo
                      </span>
                    )}
                  </div>
                  <input
                    ref={branchLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleBranchLogoUpload}
                    className="hidden"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => branchLogoInputRef.current?.click()}
                      className="min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {editingBranch.logoDataUrl ? 'Replace' : 'Upload Override'}
                    </button>
                    {editingBranch.logoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setEditingBranch({ ...editingBranch, logoDataUrl: '' })}
                        className="min-h-[34px] px-3 rounded-lg border border-[#FECACA] text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        Use Global Logo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
              >
                Save Branch
              </button>
            </div>
          </form>
        </div>
      )}

      {approval && (
        <ManagerPinModal title={approval.title} description={approval.description}
          pinLabel="Owner PIN" verifyPin={approval.run}
          onApproved={() => setApproval(null)} onClose={() => setApproval(null)} />
      )}

      {/* Add / Edit Operator Modal */}
      {editingOperator && !approval && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit counter operator"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!editingOperator.name.trim()) return;
              const existing = db.settings.operators.find(o => o.id === editingOperator.id);
              if (operatorPinDraft || !existing || isStarter(existing)) {
                const message = newPinError(operatorPinDraft) ??
                  (operatorPinDraft !== confirmStaffPin ? 'The PINs do not match.' : '');
                if (message) {
                  pushToast(message, 'warn');
                  return;
                }
              }
              setApproval({
                title: 'Confirm staff changes',
                description: `Save changes for ${editingOperator.name.trim()} on this register.`,
                run: async pin => {
                  await upsertOperator(editingOperator, operatorPinDraft, pin);
                  setOperatorPinDraft(''); setConfirmStaffPin('');
                  setEditingOperator(null);
                },
              });
            }}
            className="w-full max-w-sm bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {db.settings.operators.some((o) => o.id === editingOperator.id)
                  ? 'Edit Operator'
                  : 'Add Counter Staff'}
              </h2>
              <button
                type="button"
                onClick={() => { setOperatorPinDraft(''); setConfirmStaffPin(''); setEditingOperator(null); }}
                aria-label="Close operator modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Full Name</label>
              <input
                required
                aria-label="Staff name"
                maxLength={80}
                value={editingOperator.name}
                onChange={(e) => setEditingOperator({ ...editingOperator, name: e.target.value })}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Role</label>
                <select
                  aria-label="Staff role"
                  disabled={editingOperator.id === db.settings.ownerOperatorId}
                  value={editingOperator.role}
                  onChange={(e) =>
                    setEditingOperator({ ...editingOperator, role: e.target.value as OperatorRole })
                  }
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="cashier">Cashier</option>
                  <option value="manager">Manager</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  {db.settings.operators.some((o) => o.id === editingOperator.id)
                    ? 'New PIN (optional)'
                    : 'PIN (6–8 digits)'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  required={!db.settings.operators.some((o) => o.id === editingOperator.id)}
                  placeholder={
                    db.settings.operators.some((o) => o.id === editingOperator.id)
                      ? 'Leave blank to keep'
                      : '••••'
                  }
                  aria-label="Staff PIN"
                  autoComplete="new-password"
                  value={operatorPinDraft}
                  onChange={(e) => setOperatorPinDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            {operatorPinDraft && (
              <label className="block font-medium text-[#4B5563]">Confirm staff PIN
                <input type="password" inputMode="numeric" autoComplete="new-password" required
                  maxLength={8} value={confirmStaffPin}
                  onChange={e => setConfirmStaffPin(e.target.value.replace(/\D/g, ''))}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
              </label>
            )}
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Assigned Branch</label>
              <select
                aria-label="Assigned branch"
                value={editingOperator.assignedStoreId ?? ''}
                onChange={(e) =>
                  setEditingOperator({ ...editingOperator, assignedStoreId: e.target.value })
                }
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
              >
                <option value="" disabled>Select a branch</option>
                {db.settings.stores.filter(b => b.active).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => { setOperatorPinDraft(''); setConfirmStaffPin(''); setEditingOperator(null); }}
                className="min-h-[38px] px-4 rounded-lg border border-[#E2E6EC]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold"
              >
                Save Operator
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Test Receipt & Logo Print Preview Modal */}
      {previewReceipt && (
        <ReceiptModal
          sale={previewReceipt}
          settings={db.settings}
          onClose={() => setPreviewReceipt(null)}
        />
      )}
    </div>
  );
};
