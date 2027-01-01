import { useLanguage } from '../i18n/language';
import { SettingsGuide,type SettingsTab } from '../components/SettingsGuide';
import { branchDraft, settingsFields, settingsPatch, type SettingsFields } from '../domain/shopSettings';
import { checkBranches } from '../domain/transfers';
import { TrialPanel } from '../components/TrialPanel';
import { BranchPanel } from '../components/BranchPanel';
import { satellite } from '../domain/branches';
import React, { useRef, useState } from 'react';
import {
  Building2,
  Check,
  Image as ImageIcon,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { formatSizeLabel } from '../domain/sizes';
import { snapshotReceipt } from '../domain/receipt';
import { calculateLoyaltyPointsEarned, CURRENCY_PRESETS, taxedPrice } from '../domain/posMath';
import { processLogoFileToDataUrl } from '../domain/logoUtils';
import type {
  InvoiceMode,
  OperatorAccount,
  OperatorRole,
  Sale,
  ShoeCategory,
  SizeScale,
  StoreBranch,
  StoreSettings,
  TaxMode,
} from '../types/pos';
import { ALL_RETAIL_CATEGORIES } from '../data/shop';
import { BackupPanel } from '../components/BackupPanel';
import { LicensePanel } from '../components/LicensePanel';
import { ReleasePanel } from '../components/ReleasePanel';
import { ManagerPinModal } from '../components/ManagerPinModal';
import { hasMerchant } from '../domain/lankaQr';
import { newPinError } from '../domain/pinCrypto';
import { isStarter } from '../domain/staff';
import { ReceiptModal } from '../components/ReceiptModal';

export const SettingsPage: React.FC<{ initialTab?: SettingsTab }> = ({ initialTab = 'branches' }) => {
  const {tr} = useLanguage();
  const {
    db,
    branchSync,
    activeOperator,
    activeStore,
    lockCounter,
    upsertOperator,
    deleteOperator,
    updateSettings,
    switchStore,
    upsertStore,
    deleteStore,
    pushToast,
  } = usePOS();

  const companyLogoInputRef = useRef<HTMLInputElement>(null);
  const branchLogoInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [previewReceipt,setPreviewReceipt]=useState<{sale:Sale;settings:StoreSettings}|null>(null);
  const [storeFilter,setStoreFilter]=useState('');
  const [staffFilter,setStaffFilter]=useState('');
  const [roleFilter,setRoleFilter]=useState('');
  const [staffBranch,setStaffBranch]=useState('');
  const branches=db.settings.stores.filter(b=>[b.name,b.code,b.city,b.address,b.phone,b.registerId].join(' ').toLowerCase().includes(storeFilter.trim().toLowerCase()));
  const operators=db.settings.operators.filter(op=>
    op.name.toLowerCase().includes(staffFilter.trim().toLowerCase()) &&
    (!staffBranch || op.assignedStoreId===staffBranch) && (!roleFilter || op.role===roleFilter));
  const [saving,setSaving]=useState(false);
  const [draftError,setDraftError]=useState('');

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
  const [shopDraft,setShopNameInput]=useState<string>();
  const shopNameInput=shopDraft ?? db.settings.shopName ?? '';
  const nameDirty=shopNameInput!==(db.settings.shopName ?? '');
  const [changes,setChanges]=useState<Partial<SettingsFields>>({});
  const [profilePreview,setProfilePreview]=useState(false);
  const [regionalDraft,setRegionalDraft]=useState(false);
  const savedFields=settingsFields(db.settings,activeStore);
  const fields={...savedFields,...changes};
  const {companyName,currencyCode,taxLabel,taxMode,invoiceMode,taxPct,ssclEnabled,ssclPct,timezone,
    whatsappCode,loyaltyPtsPer100,loyaltyValUnits,scale,receiptWidth,receiptFooter,lankaQrMerchantName,
    lankaQrMerchantId,lankaQrBankCode,lankaQrCity}=fields;
  const defaultsDirty=regionalDraft || (Object.keys(changes) as (keyof SettingsFields)[]).some(k=>fields[k]!==savedFields[k]);
  function change<K extends keyof SettingsFields>(key:K,value:SettingsFields[K]) {
    setDraftError('');
    setChanges(old=>({...old,[key]:value}));
  }
  function resetDefaults() {
    setChanges({});setProfilePreview(false);setRegionalDraft(false);setDraftError('');
  }
  const handleSaveTaxAndReceipts = async (e: React.FormEvent) => {
    e.preventDefault();
    if(saving) return;
    setSaving(true);
    try {
      const patch=settingsPatch(fields,activeStore,regionalDraft,satellite(db.settings));
      if(await updateSettings(patch)) resetDefaults();
    } catch(err) {setDraftError((err as Error).message);}
    finally {setSaving(false);}
  };
  const stageSriLanka=()=>{
    setChanges(old=>({...old,currencyCode:'LKR',timezone:'Asia/Colombo',whatsappCode:'94'}));
    setRegionalDraft(true);setProfilePreview(false);setDraftError('');
  };

  const toggleCategory = async (cat: ShoeCategory) => {
    const current = db.settings.enabledCategories ?? ALL_RETAIL_CATEGORIES;
    const exists = current.includes(cat);
    if (exists && current.length <= 1) {
      pushToast('Keep at least one category enabled.', 'warn');
      return;
    }
    const next = exists ? current.filter((c) => c !== cat) : [...current, cat];
    setSaving(true);
    try { await updateSettings({ enabledCategories: next }); }
    finally { setSaving(false); }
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
      receiptFooter: '',
      active: true,
    });
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !editingBranch.name.trim()) return;
    if(saving) return;
    setSaving(true);
    try {
      const branch=branchDraft(editingBranch);
      checkBranches([...db.settings.stores.filter(b=>b.id!==branch.id),branch]);
      if(await upsertStore(branch)) {setEditingBranch(null);setStoreFilter('');}
    } catch(err) {pushToast((err as Error).message,'warn');}
    finally {setSaving(false);}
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

  const handleSaveShopName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopNameInput.trim()) {
      pushToast('Enter the registered shop name to print on receipts.', 'error');
      return;
    }
    if(saving) return;
    setSaving(true);
    try { if(await updateSettings({ shopName: shopNameInput.trim() })) setShopNameInput(undefined); }
    finally { setSaving(false); }
  };

  const handleBranchLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingBranch) return;
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      setEditingBranch(b=>b?.id===editingBranch.id?{...b,logoDataUrl:dataUrl}:b);
      pushToast('Branch logo ready — click Save Branch to apply.', 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to upload branch logo.', 'error');
    }
  };

  const handleOpenSampleReceipt = (candidate=activeStore) => {
    const branch=branchDraft(candidate);
    if(!branch.name || !shopNameInput.trim()) {pushToast('Enter shop and branch names for this preview.','warn');return;}
    let settings:StoreSettings;
    try {
      settings={...db.settings,...(defaultsDirty?settingsPatch(fields,activeStore,regionalDraft,satellite(db.settings)):{}),
        shopName:shopNameInput.trim(),stores:[...db.settings.stores.filter(b=>b.id!==branch.id),branch]};
    } catch(err) {pushToast((err as Error).message,'warn');return;}
    const now = new Date().toISOString();
    const { taxCents, lineTotalCents } = taxedPrice(1890000, settings.defaultTaxRateBps, settings.taxMode);
    const sampleSale: Sale = {
      id: 'sample-preview',
      receipt: snapshotReceipt(settings, branch, now),
      storeId: branch.id,
      storeName: branch.name,
      receiptNo: `${branch.receiptPrefix || 'CMB-'}TEST`,
      invoiceType: settings.invoiceMode ?? 'TAX_INVOICE',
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
          sizeLabel:formatSizeLabel(42,settings.primarySizeScale),
          width: 'Standard',
          sku: 'STR-SLA-42-D',
          qty: 1,
          returnedQty: 0,
          unitPriceCents: 1890000,
          discountCents: 0,
          taxCents,
          lineTotalCents,
          taxRateBps: settings.defaultTaxRateBps,
        },
      ],
      subtotalCents: 1890000,
      itemDiscountCents: 0,
      cartDiscountCents: 0,
      loyaltyDiscountCents: 0,
      taxCents,
      grandTotalCents: lineTotalCents,
      tenders: [{ id: 't-sample', method: 'CARD', amountCents: lineTotalCents }],
      customerId: null,
      loyaltyPointsEarned: calculateLoyaltyPointsEarned(lineTotalCents, settings.loyaltyPointsPerUnit),
      loyaltyPointsRedeemed: 0,
      cashierId: activeOperator.id,
      cashierName: activeOperator.name,
      shiftId: null,
      syncStatus: 'SYNCED',
      createdAt: now,
    };
    setPreviewReceipt({sale:sampleSale,settings});
  };

  return (
    <div className="workspace-page settings-page p-4 max-w-6xl mx-auto space-y-4">
      <SettingsGuide tab={tab} go={setTab} dirty={defaultsDirty || nameDirty}/>
      {tab==='trial' && <TrialPanel go={setTab}/>}
      {/* TAB 1: BRANCHES & STORES */}
      {tab === 'branches' && (
        <div className="space-y-6">

          {/* Shop Profile & Company Logo Card */}
          <section className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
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
                    The shop name and logo appear in the top bar. Upload a PNG, JPG or WebP and check a sample receipt before printing.
                  </p>
                  <label className="inline-flex items-center gap-2 pt-1 text-xs font-medium text-[#111827] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={satellite(db.settings)} checked={db.settings.showLogoOnReceipt !== false}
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
                  disabled={satellite(db.settings)} onClick={() => companyLogoInputRef.current?.click()}
                  className="min-h-[40px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {db.settings.companyLogoDataUrl ? 'Change Logo' : 'Upload Logo'}
                </button>
                {db.settings.companyLogoDataUrl && (
                  <button
                    type="button"
                    disabled={satellite(db.settings)} onClick={() => updateSettings({ companyLogoDataUrl: '' })}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] text-[#DC2626] text-xs font-medium hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
                <button
                  type="button"
                  onClick={()=>handleOpenSampleReceipt()}
                  className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-[#111827] text-xs font-medium hover:bg-[#F6F7F9]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Test Receipt
                </button>
              </div>
            </div>

            {satellite(db.settings) && <p className="text-sm">Edit shared shop and branch details at the main register.</p>}
            <form
              inert={saving} onSubmit={handleSaveShopName}
              className="pt-4 border-t border-[#F1F3F5] flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1 max-w-md">
                <label
                  htmlFor="shop-name-input"
                  className="block text-xs font-medium text-[#4B5563] mb-1"
                >
                  Registered shop name (receipt heading and top bar)
                </label>
                <input
                  id="shop-name-input" maxLength={100} disabled={satellite(db.settings)}
                  required
                  type="text"
                  value={shopNameInput}
                  onChange={(e) => setShopNameInput(e.target.value)}
                  placeholder="e.g. Ceylon Step Footwear"
                  className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white text-[#111827]"
                />
                <p className="text-xs text-slate-600 mt-1">Test receipts include unsaved edits. Reprints keep the original shop details.</p>
              </div>
              <button
                disabled={satellite(db.settings) || saving} type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] shrink-0"
              >
                Save Shop Name
              </button>
              {nameDirty && <button type="button" className="stock-button" onClick={()=>setShopNameInput(undefined)}>Reset name</button>}
            </form>
          </section>

          <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Store Branches</h2>
              <p className="text-xs text-[#6B7280]">
                Edit a branch to set the receipt address, phone, footer and register details.
              </p>
            </div>
            <button
              type="button"
              disabled={!!branchSync.cloud || satellite(db.settings)} onClick={openNewBranch}
              className="min-h-[40px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
            >
              <Plus className="w-4 h-4" />
              Add Branch
            </button>
          </div>

          <div className="settings-filters">
            <input id="store-list" className="stock-input" type="search" placeholder="Name, code, city, address or phone" aria-label="Find a branch"
              value={storeFilter} onChange={e=>setStoreFilter(e.target.value)}/>
            <span>{branches.length} of {db.settings.stores.length} {db.settings.stores.length===1?'branch':'branches'}</span>
            {storeFilter && <button className="stock-button" onClick={()=>setStoreFilter('')}>Show all branches</button>}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {branches.map((branch) => {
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

                  <div className="settings-caption">{db.settings.operators.filter(o=>o.assignedStoreId===branch.id).length} assigned staff · {branch.receiptFooter?'Branch footer':'Shop footer'}
                    <button type="button" className="settings-link" onClick={()=>handleOpenSampleReceipt(branch)}>Preview receipt</button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F3F5]">
                    {isCurrent ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E]">
                        <Check className="w-3.5 h-3.5" />
                        Active Register
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!!db.settings.network} onClick={() => switchStore(branch.id)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937]"
                      >
                        {db.settings.network ? 'Remote' : 'Switch Here'}
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={satellite(db.settings)} onClick={() => setEditingBranch(branch)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
                      >
                        {tr("Edit")}
                      </button>
                      {!isCurrent && !db.settings.network && db.settings.stores.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {if(window.confirm('Remove '+branch.name+' ('+branch.code+')? Only unused branches can be removed.')) deleteStore(branch.id);}}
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
          <div id="connections" tabIndex={-1}><BranchPanel/></div>
        </div>
      )}

      {/* TAB 2: SRI LANKA TAX & RECEIPTS */}
      {tab === 'tax' && (
        <form
          inert={saving} id="regional" tabIndex={-1} onSubmit={handleSaveTaxAndReceipts}
          className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-6"
        >
          {satellite(db.settings) && <p className="text-sm">Set up this register’s LankaQR account below. Change shared tax and receipt defaults at the main register.</p>}
          <div className="settings-toolbar">
            <span><strong>{activeStore.code} · {receiptWidth.toUpperCase()}</strong> · {defaultsDirty?'Draft':'Saved defaults'}</span>
            <button className="stock-button" type="button" onClick={()=>handleOpenSampleReceipt()}>Preview draft receipt</button>
            {defaultsDirty && <button type="button" className="stock-button" onClick={resetDefaults}>Discard edits</button>}
            <button type="submit" className="stock-primary" disabled={saving}>Save changes</button>
          </div>
          {draftError && <p className="stock-warning" role="alert">{draftError}</p>}
          <fieldset disabled={saving || satellite(db.settings)} className="space-y-6 disabled:opacity-60">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#F1F3F5]">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                Pricing and receipt defaults
              </h2>
              <p className="text-xs text-[#6B7280]">
                Saved · {db.settings.currencyCode} · {db.settings.timezone} · {db.settings.taxLabel}{' '}
                {(db.settings.defaultTaxRateBps / 100).toFixed(2)}% {db.settings.taxMode} ·{' '}
                {db.settings.invoiceMode === 'TAX_INVOICE' ? 'Tax Invoice' : 'Simplified Retail Receipt'}
              </p>
            </div>
            <button
              type="button"
              aria-expanded={profilePreview} onClick={() => setProfilePreview(!profilePreview)}
              className="min-h-[38px] px-4 rounded-lg border border-[#0F766E] text-[#0F766E] text-xs font-semibold hover:bg-[#ECFDF5]"
            >
              Preview Sri Lanka Profile
            </button>
          </div>
          {profilePreview && <section className="p-4 rounded-lg bg-teal-50 space-y-2 text-sm">
            <h3 className="font-semibold">Sri Lanka regional settings</h3>
            <p>Currency {currencyCode} → LKR (Rs.) · Time zone {timezone} → Asia/Colombo · WhatsApp +{whatsappCode} → +94</p>
            <p>Tax rates, invoice format, levy and loyalty stay as entered. Review the form and save to confirm.</p>
            <button type="button" className="p-3 rounded-lg bg-teal-700 text-white" onClick={stageSriLanka}>Use these values in form</button>
            <button type="button" className="p-3" onClick={() => setProfilePreview(false)}>Cancel preview</button>
          </section>}
          {regionalDraft && <p role="status" className="p-3 rounded-lg text-sm bg-amber-50">Regional changes pending. Review the fields and save below, or leave Settings to discard.</p>}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Software / License Owner</label>
              <input
                aria-label="Software owner" value={companyName}
                onChange={(e) => change('companyName',e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Currency</label>
              <select
                aria-label="Currency" value={currencyCode}
                onChange={(e) => change('currencyCode',e.target.value)}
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
                aria-label="Time zone" value={timezone}
                onChange={(e) => change('timezone',e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Tax Label (e.g. VAT / GST)</label>
              <input
                aria-label="Tax label" value={taxLabel}
                onChange={(e) => change('taxLabel',e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">Tax Mode & Rate (%)</label>
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <select
                  aria-label="Tax mode" value={taxMode}
                  onChange={(e) => change('taxMode',e.target.value as TaxMode)}
                  className="min-h-[40px] px-2 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="inclusive">Inclusive</option>
                  <option value="exclusive">Exclusive</option>
                </select>
                <input
                  aria-label="Tax rate (%)" value={taxPct}
                  onChange={(e) => change('taxPct',e.target.value)}
                  className="min-h-[40px] px-2.5 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">WhatsApp Country Code</label>
              <input
                aria-label="WhatsApp country code" value={whatsappCode}
                onChange={(e) => change('whatsappCode',e.target.value)}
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
                step="0.01" required id="loyalty-default" aria-label="Loyalty earn per 100"
                min="0"
                value={loyaltyPtsPer100}
                onChange={(e) => change('loyaltyPtsPer100',e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
              <p className="mt-1 text-slate-600">Zero stops new earnings. Existing points stay available.</p>
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">
                Point Value ({currencyCode} per 1 pt)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01" required aria-label="Point value"
                value={loyaltyValUnits}
                onChange={(e) => change('loyaltyValUnits',e.target.value)}
                className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#4B5563] mb-1">
                Shoe sizes and receipt paper
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Shoe size scale" value={scale}
                  onChange={(e) => change('scale',e.target.value as SizeScale)}
                  className="min-h-[40px] px-2 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="EU">EU</option>
                  <option value="US_M">US Men</option>
                  <option value="US_W">US Women</option>
                  <option value="UK">UK</option>
                </select>
                <select
                  id="paper-default" aria-label="Receipt paper" value={receiptWidth}
                  onChange={(e) => change('receiptWidth',e.target.value as '80mm' | '58mm' | 'a4')}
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
                aria-label="Invoice format" value={invoiceMode}
                onChange={(e) => change('invoiceMode',e.target.value as InvoiceMode)}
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
                    onChange={(e) => change('ssclEnabled',e.target.checked)}
                    className="w-4 h-4 accent-[#0F766E]"
                  />
                  Track estimated SSCL separately
                </label>
                {ssclEnabled && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#6B7280]">Effective %:</span>
                    <input
                      aria-label="SSCL rate (%)" value={ssclPct}
                      onChange={(e) => change('ssclPct',e.target.value)}
                      className="w-20 min-h-[34px] px-2 font-numeric rounded-lg border border-[#E2E6EC]"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block font-medium text-[#4B5563] mb-1">Default Receipt Footer</label>
              <input
                aria-label="Default Receipt Footer" value={receiptFooter}
                onChange={(e) => change('receiptFooter',e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
              <p className="mt-2 text-sm wrap-anywhere">
                {activeStore.code} · {activeStore.receiptFooter ? 'Branch override' : receiptFooter!==db.settings.receiptFooter?'Shop draft':'Shop default'} ·{' '}
                {activeStore.receiptFooter || receiptFooter.trim() || 'No footer'}
              </p>
              {activeStore.receiptFooter && <p className="mt-1 text-amber-900">
                To use the default here, open Branches &amp; Stores → Edit → Use shop footer, then save the branch.
              </p>}
            </div>

          </div>
          </fieldset>
          <div className="text-xs">
            <div className="md:col-span-3 pt-4 border-t border-[#F1F3F5] space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#111827]">LankaQR payments</h3>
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
                    id="qr-setup" aria-label="Merchant name" value={lankaQrMerchantName}
                    onChange={(e) => change('lankaQrMerchantName',e.target.value)}
                    placeholder="SoleDesk Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Merchant ID</label>
                  <input
                    aria-label="Merchant ID" value={lankaQrMerchantId}
                    onChange={(e) => change('lankaQrMerchantId',e.target.value)}
                    placeholder="Bank-issued merchant ID"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Bank Code</label>
                  <input
                    aria-label="Bank code" value={lankaQrBankCode}
                    onChange={(e) => change('lankaQrBankCode',e.target.value)}
                    placeholder="Bank code"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Merchant City</label>
                  <input
                    aria-label="Merchant city" value={lankaQrCity}
                    onChange={(e) => change('lankaQrCity',e.target.value)}
                    placeholder="Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-600">Confirm the merchant details with your bank before accepting a LankaQR payment.</p>
            </div>
          </div>

          {draftError && <p className="text-sm text-red-800">{draftError}</p>}
          <div className="flex flex-wrap gap-2 items-center justify-between pt-3 border-t border-[#F1F3F5]">
            <span className="text-xs text-[#6B7280]">SoleDesk POS · Engineered by RS Nextward</span>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
            >
              {satellite(db.settings)?'Save local LankaQR':'Save Tax & Receipt Defaults'}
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
              {satellite(db.settings)?'Change categories at the main register.':'Choose the category filters shown at the register. Changes save immediately. Keep at least one category.'}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-2">
            {ALL_RETAIL_CATEGORIES.map((cat) => {
              const enabled = (db.settings.enabledCategories ?? ALL_RETAIL_CATEGORIES).includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  disabled={satellite(db.settings) || saving} aria-pressed={enabled}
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

      {tab === 'staff' && (
        <div className="max-w-2xl">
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
            <div className="settings-filters">
              <input className="stock-input" type="search" aria-label="Find staff" placeholder="Search staff names" value={staffFilter} onChange={e=>setStaffFilter(e.target.value)}/>
              <select className="stock-input" aria-label="Filter staff role" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}>
                <option value="">All roles</option><option value="manager">Managers and owner</option><option value="cashier">Cashiers</option>
              </select>
              <select className="stock-input" aria-label="Filter staff branch" value={staffBranch} onChange={e=>setStaffBranch(e.target.value)}>
                <option value="">All assignments</option>{db.settings.stores.map(b=><option key={b.id} value={b.id}>{b.code}</option>)}
              </select>
              {(staffFilter || roleFilter || staffBranch) && <button className="stock-button" onClick={()=>{setStaffFilter('');setRoleFilter('');setStaffBranch('');}}>Clear filters</button>}
            </div>
            {!operators.length && <p role="status">No staff match these filters.</p>}
            <div className="space-y-2 pt-1">
              {operators.map((op) => {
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
                        {op.id===db.settings.ownerOperatorId?' · All branches':branch ? ' · '+branch.code : ' · Check assignment'}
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

      {tab === 'license' && <LicensePanel openBackups={() => setTab('app')} />}

      {/* TAB 5: WINDOWS APP & BACKUPS */}
      {tab === 'app' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <BackupPanel onRehearse={()=>{
            setTab('trial');
            requestAnimationFrame(()=>document.getElementById('drill')?.focus());
          }}/>
          <div id="updates" tabIndex={-1}><ReleasePanel /></div>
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
            inert={!!previewReceipt || saving} onSubmit={handleSaveBranch}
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
              {db.settings.network && db.settings.stores.some(b=>b.id===editingBranch.id) &&
                <p className="col-span-2 setup-next">The branch code and receipt prefix stay fixed while linked to other counters.</p>}
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Branch / Store Name</label>
                <input
                  required
                  aria-label="Branch name" value={editingBranch.name}
                  onChange={(e) => setEditingBranch({ ...editingBranch, name: e.target.value })}
                  placeholder="e.g. Negombo Beach Outlet"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Branch Code</label>
                <input
                  disabled={!!db.settings.network && db.settings.stores.some(b=>b.id===editingBranch.id)} aria-label="Branch code" value={editingBranch.code}
                  onChange={(e) => setEditingBranch({ ...editingBranch, code: e.target.value })}
                  placeholder="NEG"
                  className="w-full min-h-[40px] px-3 font-numeric uppercase rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">City</label>
                <input
                  aria-label="Branch city" value={editingBranch.city}
                  onChange={(e) => setEditingBranch({ ...editingBranch, city: e.target.value })}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Address</label>
                <input
                  aria-label="Branch address" value={editingBranch.address}
                  onChange={(e) => setEditingBranch({ ...editingBranch, address: e.target.value })}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Phone</label>
                <input
                  aria-label="Branch phone" value={editingBranch.phone}
                  onChange={(e) => setEditingBranch({ ...editingBranch, phone: e.target.value })}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Receipt Prefix</label>
                <input
                  disabled={!!db.settings.network && db.settings.stores.some(b=>b.id===editingBranch.id)} aria-label="Receipt prefix" value={editingBranch.receiptPrefix}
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
                  aria-label="Register ID" value={editingBranch.registerId}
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
                  aria-label="Branch manager" value={editingBranch.managerName}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, managerName: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">BRN (Sri Lanka)</label>
                <input
                  aria-label="Business registration number" value={editingBranch.brn}
                  onChange={(e) => setEditingBranch({ ...editingBranch, brn: e.target.value })}
                  placeholder="PV 00214890"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">IRD TIN (9-digit)</label>
                <input
                  aria-label="TIN number" value={editingBranch.tinNumber ?? ''}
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
                  aria-label="VAT number" value={editingBranch.vatNumber}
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
                  aria-label="Branch Receipt Footer" placeholder="Use shop footer" value={editingBranch.receiptFooter}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, receiptFooter: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
                <button type="button" className="py-2 font-semibold text-teal-800 disabled:text-slate-500"
                  disabled={!editingBranch.receiptFooter}
                  onClick={() => setEditingBranch({...editingBranch, receiptFooter: ''})}>Use shop footer</button>
                <p className="text-xs wrap-anywhere">{(editingBranch.receiptFooter ?? '').trim() ? 'Branch override' : 'Shop default'} ·{' '}
                  {(editingBranch.receiptFooter ?? '').trim() || receiptFooter.trim() || 'No footer'}</p>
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
            <div className="flex flex-wrap justify-end gap-2 px-4 py-3 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button type="button" className="stock-button mr-auto" onClick={()=>handleOpenSampleReceipt(editingBranch)}>Preview branch</button>
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium"
              >
                {tr("Cancel")}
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
                  setStaffFilter('');setRoleFilter('');setStaffBranch('');
                  setOperatorPinDraft(''); setConfirmStaffPin('');
                  setEditingOperator(null);
                },
              });
            }}
            className="w-full max-w-sm max-h-[92dvh] overflow-y-auto bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-4 text-xs"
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
                  <option value="cashier">{tr("Cashier")}</option>
                  <option value="manager">{tr("Manager")}</option>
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
            <p className="setup-next">{editingOperator.id===db.settings.ownerOperatorId?'Owner · Manages settings and staff across the shop.':
              editingOperator.role==='manager'?'Manager · Can approve transactions and access reports for the register.':'Cashier · Can sell and process permitted returns. Restricted actions need manager approval.'}</p>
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
                {db.settings.stores.filter(b => b.active && (!db.settings.network || b.id===activeStore.id)).map((b) => (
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
                {tr("Cancel")}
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
          sample
          sale={previewReceipt.sale}
          settings={previewReceipt.settings}
          onClose={() => setPreviewReceipt(null)}
        />
      )}
    </div>
  );
};
