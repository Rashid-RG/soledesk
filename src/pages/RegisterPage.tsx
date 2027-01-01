import { recentPairs } from '../domain/counterShortcuts';
import { useLanguage } from '../i18n/language';
import { satellite, duplicatePhones } from '../domain/branches';
import { useShopDay } from '../hooks/useShopDay';
import { contactNumber, eligibleOffers, tier } from '../domain/customers';
import { findProducts, indexRegister, quickPair } from '../domain/registerSearch';
import { rateText } from '../domain/receipt';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Footprints,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  ScanBarcode,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import type { DiscountSpec, Sale, ShoeCategory, ShoeStyle, ShoeVariant, SizeScale, NavPage } from '../types/pos';
import {
  calculateCartTotals,
  formatMoney,
  installmentEstimate,
  formatVariantBadge,
  parsePaymentCents,
} from '../domain/posMath';
import { SCALE_LABELS, sizeRange } from '../domain/sizes';
import { SizeMatrixModal } from '../components/SizeMatrixModal';
import { SplitTenderModal } from '../components/SplitTenderModal';
import { ReceiptModal } from '../components/ReceiptModal';

function renderCardSilhouette(style: ShoeStyle) {
  if (style.category === 'Backpacks') {
    return (
      <svg viewBox="0 0 120 76" className="w-24 h-16" aria-hidden="true">
        <path d="M46 14c0-5 6-8 14-8s14 3 14 8" fill="none" stroke={style.accentHex} strokeWidth="4" strokeLinecap="round" />
        <rect x="34" y="14" width="52" height="54" rx="14" fill={style.accentHex} opacity="0.92" />
        <rect x="40" y="38" width="40" height="22" rx="6" fill="#FFFFFF" opacity="0.22" />
        <line x1="44" y1="45" x2="76" y2="45" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />
        <rect x="27" y="42" width="7" height="18" rx="3" fill={style.accentHex} opacity="0.65" />
        <rect x="86" y="42" width="7" height="18" rx="3" fill={style.accentHex} opacity="0.65" />
      </svg>
    );
  }
  if (style.productType === 'BAG') {
    return (
      <svg viewBox="0 0 120 76" className="w-24 h-16" aria-hidden="true">
        <path d="M43 26c0-11 7-17 17-17s17 6 17 17" fill="none" stroke={style.accentHex} strokeWidth="4" strokeLinecap="round" />
        <path d="M24 25h72l-5 41a5 5 0 0 1-5 4H34a5 5 0 0 1-5-4l-5-41Z" fill={style.accentHex} opacity="0.92" />
        <rect x="24" y="25" width="72" height="6" rx="2" fill="#FFFFFF" opacity="0.22" />
        <circle cx="60" cy="44" r="3.5" fill="#FFFFFF" opacity="0.88" />
      </svg>
    );
  }
  if (style.productType === 'ACCESSORY') {
    return (
      <svg viewBox="0 0 120 76" className="w-24 h-16" aria-hidden="true">
        <rect x="22" y="18" width="76" height="44" rx="8" fill={style.accentHex} opacity="0.92" />
        <path d="M22 30h76" stroke="#FFFFFF" strokeWidth="1.8" opacity="0.3" strokeDasharray="4 4" />
        <rect x="68" y="34" width="32" height="14" rx="4" fill="#FFFFFF" opacity="0.22" />
        <circle cx="77" cy="41" r="2.5" fill="#FFFFFF" opacity="0.9" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 68" className="w-24 h-14" aria-hidden="true">
      <path
        d="M12 46c0-4 3-7 8-7h15l18-22c3-3 7-4 11-2l12 7c5 3 10 9 14 14 5 5 11 7 16 9 4 1 7 5 7 9v4c0 3-2 5-5 5H17c-3 0-5-2-5-5v-12Z"
        fill={style.accentHex}
        opacity="0.9"
      />
      <rect x="12" y="53" width="101" height="6" rx="3" fill="#FFFFFF" opacity="0.92" />
      <path d="M54 27l10 6M48 34l10 6" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />
    </svg>
  );
}

export const RegisterPage = ({ navigate, paused, openTrial }: { openTrial: () => void; navigate: (page: NavPage) => void; paused: boolean }) => {
  const {tr} = useLanguage();
  const {
    db,
    activeOperator,
    writing,
    isLocked,
    activeStore,
    activeShift,
    openShift,
    cart,
    cartDiscount,
    selectedCustomerId,
    loyaltyPointsToRedeem,
    cartNote,
    setCartNote,
    setSelectedCustomerId,
    setLoyaltyPointsToRedeem,
    setCartDiscount,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
    holdCurrentSale,
    resumeHeldSale,
    deleteHeldSale,
    beginCheckout,
    cancelCheckout,
    completeSale,
    pushToast,
  } = usePOS();

  const sym = db.settings.currencySymbol;
  const taxLabel = db.settings.taxLabel || 'VAT';
  const searchRef = useRef<HTMLInputElement>(null);
  const categories = useMemo<Array<ShoeCategory | 'All'>>(
    () => ['All', ...(db.settings.enabledCategories ?? [])],
    [db.settings.enabledCategories],
  );

  const [category, setCategory] = useState<ShoeCategory | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [visibleStyles,setVisibleStyles]=useState(48);
  const grid=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    setVisibleStyles(48);
    if (grid.current) grid.current.scrollTop=0;
  },[searchQuery,category,availableOnly]);
  const [initialVariant, setInitialVariant] = useState<ShoeVariant>();
  const [lastAdded, setLastAdded] = useState<{ id: string; text: string }>();
  const [opening, setOpening] = useState(false);
  const [float, setFloat] = useState('');
  const [starting, setStarting] = useState(false);
  const [displayScale, setDisplayScale] = useState<SizeScale>(db.settings.primarySizeScale);
  const [matrixStyle, setMatrixStyle] = useState<ShoeStyle | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [showTender, setShowTender] = useState(false);
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [showHeldDrawer, setShowHeldDrawer] = useState(false);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showDiscountForm, setShowDiscountForm] = useState(false);
  const [discType, setDiscType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [discRaw, setDiscRaw] = useState('');
  const [mobileShowBasket, setMobileShowBasket] = useState(false);

  const totals = useMemo(
    () => calculateCartTotals(cart, db.settings, cartDiscount, loyaltyPointsToRedeem),
    [cart, db.settings, cartDiscount, loyaltyPointsToRedeem],
  );

  const selectedCustomer = useMemo(
    () => db.customers.find((c) => c.id === selectedCustomerId) ?? null,
    [db.customers, selectedCustomerId],
  );

  const index = useMemo(() => indexRegister(db.styles, db.variants), [db.styles, db.variants]);
  const recent = useMemo(() => recentPairs(db.sales, activeStore.id, index), [db.sales, activeStore.id, index]);
  const results = useMemo(() => findProducts(index, searchQuery, category, availableOnly),
    [index, searchQuery, category, availableOnly]);
  const quick = quickPair(index, results, searchQuery);
  const reserved = useMemo(() => new Map(cart.map(item => [item.variantId, item.qty])), [cart]);
  const [editingQty, setEditingQty] = useState<string>();
  const [rawQty, setRawQty] = useState('');
  const quantityLine = cart.find(line => line.variantId === editingQty);
  const stockById = useMemo(() => new Map(db.variants.map(v => [v.id, v.stockQty])), [db.variants]);
  const maxQty = editingQty ? stockById.get(editingQty) ?? 0 : 0;
  const validQty = /^\d+$/.test(rawQty) && Number.isSafeInteger(+rawQty) && +rawQty > 0 && +rawQty <= maxQty;
  const resetFilters = () => { setSearchQuery(''); setCategory('All'); setAvailableOnly(false); };
  const pick = (result: typeof results[number]) => {
    setInitialVariant(result.filtered ? result.first : undefined);
    setMatrixStyle(result.style);
  };
  const add = (item: ShoeVariant) => {
    if (!addToCart(item)) return;
    const style = index.catalog.get(item.styleId)?.style;
    const badge = formatVariantBadge(item.euSize, item.width, displayScale, item.sizeLabel, style?.productType);
    setLastAdded({ id: item.id, text: [style?.name, item.colorway, badge].join(' · ') });
    setMatrixStyle(null);
    setSearchQuery('');
  };
  const nextSale = () => {
    setCompletedSale(null);
    setMobileShowBasket(false);
    setLastAdded(undefined);
    resetFilters();
  };
  useEffect(() => { if (activeShift) { setOpening(false); setFloat(''); } }, [activeShift]);
  useEffect(() => { if (!cart.length) setLastAdded(undefined); }, [cart.length]);

  const pending = db.heldSales.find(h => h.checkout);
  const shortcutsEnabled = !paused && !editingQty && !writing && !opening && !isLocked && !pending && !matrixStyle && !showTender &&
    !completedSale && !showCustomerPicker && !showDiscountForm && !showHeldDrawer;
  const charge = async () => {
    if (!activeShift) {
      setMobileShowBasket(false);
      setOpening(true);
      return;
    }
    if (await beginCheckout()) { setReviewing(false); setShowTender(true); }
  };

  const handleBarcodeMatch = (code: string) => {
    const matches = index.codes.get(code.trim().toLowerCase()) ?? [];
    if (matches.length > 1) {
      pushToast('More than one item uses this code. Check Inventory before selling.', 'warn');
      return;
    }
    const exact = matches[0];
    if (!exact) {
      pushToast(`Code "${code}" was not found. Check the label or search by name and size.`, 'warn');
      return;
    }
    const st = index.catalog.get(exact.styleId)?.style;
    if (st && st.active === false) {
      pushToast(`${st.name} is archived and cannot be sold.`, 'warn');
      return;
    }
    if (!st) {
      pushToast('This label has no matching product. Check Inventory before selling.', 'warn');
      return;
    }
    add(exact);
  };

  useBarcodeScanner(handleBarcodeMatch, shortcutsEnabled, () =>
    pushToast('Scan interrupted. Nothing added. Press F2 and scan the whole label again.', 'warn'));

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented) return;
      if (e.key === 'F2') {
        e.preventDefault();
        setMobileShowBasket(false);
        searchRef.current?.select();
      } else if (e.key === 'F8' && cart.length) {
        e.preventDefault();
        void holdCurrentSale();
      } else if (e.key === 'F9' && cart.length) {
        e.preventDefault();
        void charge();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsEnabled, cart.length, holdCurrentSale, beginCheckout, activeShift]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || !shortcutsEnabled) return;
    if (index.codes.has(q.toLowerCase())) {
      handleBarcodeMatch(q);
      setSearchQuery('');
    } else if (results.length === 1) {
      pick(results[0]);
    } else if (!results.length) {
      searchRef.current?.select();
    }
  };

  const day = useShopDay(db.settings.timezone);
  const available = useMemo(() => eligibleOffers(db, selectedCustomer, day), [db, selectedCustomer, day]);
  const applyDiscount = (spec: DiscountSpec) => {
    setLoyaltyPointsToRedeem(0);
    setCartDiscount(spec);
    setShowDiscountForm(false);
    setDiscRaw('');
  };

  const applyCartDiscount = (e: React.FormEvent) => {
    e.preventDefault();
    const value = discRaw.trim() ? parsePaymentCents(discRaw) : 0;
    if (!Number.isSafeInteger(value) || (discType === 'PERCENT' ? value > 10000 : value > totals.subtotalCents - totals.itemDiscountCents)) {
      pushToast('Check the discount amount and use at most two decimal places.', 'warn');
      return;
    }
    if (!value) {
      setCartDiscount(null);
      setShowDiscountForm(false);
      return;
    }
    const spec: DiscountSpec = { type: discType, value };

    applyDiscount(spec);
  };

  const duplicates = useMemo(()=>db.settings.network ? duplicatePhones(db) : new Set<string>(),[db.customers,db.settings]);
  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return db.customers;
    return db.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (/\d/.test(q) && c.phone.replace(/[^\d]/g, '').includes(q.replace(/[^\d]/g, ''))) ||
        c.phone.toLowerCase().includes(q),
    );
  }, [db.customers, customerSearch]);

  const maxRedeemablePts = selectedCustomer && !satellite(db.settings)
    ? Math.min(
        selectedCustomer.loyaltyPoints,
        Math.floor(
          Math.max(0, totals.subtotalCents - totals.itemDiscountCents - totals.cartDiscountCents) /
            Math.max(1, db.settings.loyaltyPointValueCents),
        ),
      )
    : 0;

  if (pending?.checkout && !showTender) {
    return <div role="alert" className="mx-auto mt-12 max-w-lg rounded-xl border bg-white p-6 space-y-4">
      <h1 className="text-xl font-bold">{tr("Check interrupted payment")}</h1>
      <p>{new Date(pending.createdAt).toLocaleString()} · {formatMoney(pending.checkout.totalCents, sym)}</p>
      <p>This checkout has no completed invoice here. Check the cash drawer and terminal history first. If payment is uncertain, stop and ask the manager.
        Record any money already received without charging the customer again.</p>
      <ul>{pending.items.map(item => <li key={item.variantId}>{item.qty} × {item.styleName} · {item.sku}</li>)}</ul>
      <button className="bg-teal-700 text-white px-4 py-3 rounded-lg" onClick={() => {
        setReviewing(true);
        resumeHeldSale(pending.id);
        setShowTender(true);
      }}>{tr("Review payment")}</button>
    </div>;
  }
  return (
    <div className="register-screen h-full flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_354px] xl:grid-cols-[minmax(0,1fr)_390px] min-h-0 relative">
      {/* Left: Footwear Catalog */}
      <section inert={showTender || !!completedSale}
        className={`flex-1 flex-col min-h-0 lg:border-r border-[#E2E6EC] bg-[#F6F7F9] ${
          mobileShowBasket ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Toolbar */}
        <div className="register-tools px-3 sm:px-4 py-2 bg-white border-b border-[#E2E6EC]">
          <div className="flex items-center gap-2 min-h-[44px] text-xs">
            <button className={'shrink-0 rounded-lg px-3 min-h-[44px] font-semibold ' +
              (activeShift ? 'bg-teal-50 text-teal-900' : 'bg-amber-100 text-amber-950')}
              onClick={() => {
                if (activeShift) return navigate('reports');
                setFloat('');
                setOpening(!opening);
              }}>
              {activeShift ? tr('Shift open') + ' · ' + activeStore.code : tr('Open shift')}
            </button>
            <span role="status" className="flex-1 min-w-0 line-clamp-2 text-slate-600">
              {lastAdded && cart.some(item => item.variantId === lastAdded.id)
                ? tr('Added') + ' · ' + lastAdded.text : activeShift ? tr('Ready to sell') : tr('Open the drawer before taking payment')}
            </span>
            {!activeShift && <button className="font-semibold text-teal-800 min-h-[44px]" onClick={() => navigate('reports')}>{tr("Shift history")}</button>}
          </div>
          {opening && !activeShift && (
            <form className="flex flex-wrap items-end gap-2 rounded-lg bg-amber-50 p-3 text-xs"
              onSubmit={async e => {
                e.preventDefault();
                if (starting || writing) return;
                setStarting(true);
                try { await openShift(parsePaymentCents(float)); }
                catch { pushToast('Check the shift in Reports before trying again.', 'error'); }
                finally { setStarting(false); }
              }}>
              <label className="flex-1 min-w-[120px] font-medium">
                {tr('Starting cash')} · {activeStore.code} · {activeStore.registerId} ({db.settings.currencyCode})
                <input required autoFocus inputMode="decimal" value={float} placeholder="0.00"
                  onChange={e => setFloat(e.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 min-h-[44px]" />
              </label>
              {Number.isSafeInteger(parsePaymentCents(float)) &&
                <span role="status" className="py-3 font-semibold">{formatMoney(parsePaymentCents(float), sym)}</span>}
              <button disabled={starting || writing || !Number.isSafeInteger(parsePaymentCents(float))} className="disabled:opacity-50 bg-teal-700 text-white rounded-lg min-h-[44px] px-4 font-semibold">{tr("Start shift")}</button>
              <button type="button" disabled={starting} onClick={() => setOpening(false)} className="px-2 min-h-[44px]">{tr("Cancel")}</button>
            </form>
          )}
          <div className="catalog-search flex flex-wrap items-center gap-2">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr('Search style, colour, size or scan (F2)')}
                onKeyDown={e => { if (e.key === 'Escape') resetFilters(); }}
                aria-label={tr('Search footwear catalog or scan barcode')}
                className="w-full min-h-[44px] pl-10 pr-10 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] focus:bg-white text-[#111827] placeholder:text-[#6B7280]"
              />
              {searchQuery ? <button type="button" aria-label={tr('Clear search')} onClick={() => {
                setSearchQuery(''); searchRef.current?.focus();
              }} className="absolute right-0 inset-y-0 w-11 grid place-items-center"><X size={16}/></button> :
                <ScanBarcode className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />}
            </form>

            {db.heldSales.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHeldDrawer(true)}
                className="min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] text-[#92400E] text-xs font-semibold hover:bg-[#FEF3C7] whitespace-nowrap shrink-0"
              >
                <PlayCircle className="w-4 h-4" />
                Held ({db.heldSales.length})
              </button>
            )}
          </div>

          {!!db.styles.length && <div className="catalog-filters flex items-center flex-wrap gap-2 text-xs">
            <select aria-label={tr('Product category')} value={category} onChange={e => setCategory(e.target.value as typeof category)}
              className="flex-1 min-w-0 max-w-[175px] border border-slate-200 rounded-lg px-2 min-h-[44px]">
              {categories.map(cat => <option key={cat} value={cat}>{cat === 'All' ? tr('All categories') : cat}</option>)}
            </select>
            <select aria-label={tr('Size guide')} value={displayScale} onChange={e => setDisplayScale(e.target.value as SizeScale)}
              className="rounded-lg border border-slate-200 min-h-[44px] px-2">
              {(['EU','UK','US_M','US_W'] as SizeScale[]).map(s => <option key={s} value={s}>{SCALE_LABELS[s]} guide</option>)}
            </select>
            <button aria-pressed={availableOnly} onClick={() => setAvailableOnly(!availableOnly)}
              className={'rounded-lg px-3 font-semibold min-h-[44px] ' + (availableOnly ? 'bg-teal-700 text-white' : 'bg-slate-100')}>{tr("In stock")}</button>
            <span className="ml-auto text-slate-600 hidden sm:block">{results.length} {tr('styles')}</span>
          </div>}
        </div>

        {/* Product Grid */}
        <div ref={grid} className="flex-1 overflow-y-auto p-3 sm:p-4">
          {quick && shortcutsEnabled && (
            <button type="button" className="quick-pair" onClick={() => add(quick)}
              disabled={(reserved.get(quick.id) ?? 0) >= quick.stockQty}>
              <span><strong>{results[0].style.name} · {quick.colorway}</strong>
                <small>{formatVariantBadge(quick.euSize, quick.width, displayScale, quick.sizeLabel, results[0].style.productType)} · {quick.sku}</small>
              </span>
              <b><Plus size={16}/>{tr('Quick add')} · {formatMoney(results[0].price, sym)}</b>
            </button>
          )}
          {!!recent.length && !searchQuery && category === 'All' && !availableOnly && (
            <section className="mb-4" aria-label={tr('Recent sales')}>
              <h2 className="text-xs font-semibold mb-2 text-slate-600">{tr('Recent sales')}</h2>
              <div className="recent-pairs flex gap-2 overflow-x-auto pb-1">
                {recent.map(item => {
                  const style = index.catalog.get(item.styleId)!.style;
                  return <button key={item.id} type="button" onClick={() => add(item)}
                    className="shrink-0 max-w-[90%] text-left bg-white rounded-lg border border-teal-200 px-3 py-2 hover:bg-teal-50">
                    <strong className="block text-sm">{style.name} · {formatMoney(item.priceOverrideCents ?? style.retailPriceCents, sym)}</strong>
                    <span className="text-xs text-teal-900">{item.colorway} · {formatVariantBadge(item.euSize, item.width, displayScale, item.sizeLabel, style.productType)} · {item.sku}</span>
                  </button>;
                })}
              </div>
            </section>
          )}
          {results.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center text-center py-5">
              <Footprints className="w-10 h-10 text-[#9CA3AF] mb-3" />
              <p className="text-sm font-medium text-[#111827]">{db.styles.length ? tr('No matching products') : tr('Your catalog is empty')}</p>
              <p className="text-xs text-[#6B7280] mt-1">
                {db.styles.length ? tr('Try another search term or scan a barcode.') :
                  tr('Open Inventory to add your first product and its stock.')}
              </p>
              {!db.styles.length && activeOperator.role === 'manager' && activeOperator.id === db.settings.ownerOperatorId && (
                <div className="mt-4 rounded-xl bg-white border border-slate-200 px-5 py-4 text-left text-sm">
                  <h2 className="font-bold text-teal-900">{tr('First sale')}</h2>
                  <ol className="list-decimal pl-5 mt-1 space-y-1">
                    <li><button className="text-teal-800 underline min-h-11" onClick={openTrial}>
                      {tr('Protect your records')} · {tr('Shop trial')}</button></li>
                    <li>{tr('Set the box size and opening stock')}</li>
                    <li>{activeShift ? tr('Shift open') : tr('Count the drawer and start a shift')}</li>
                  </ol>
                </div>
              )}
              <button className="mt-4 px-4 min-h-[44px] bg-teal-700 text-white font-semibold rounded-lg"
                onClick={() => db.styles.length ? resetFilters() : navigate('inventory')}>
                {db.styles.length ? tr('Clear filters') : tr('Go to inventory')}
              </button>
            </div>
          ) : (
            <div className="catalog-grid grid gap-3">
              {results.slice(0,visibleStyles).map(result => {
                const { style, first, filtered } = result;
                const isFootwear = (style.productType ?? 'FOOTWEAR') === 'FOOTWEAR';
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => pick(result)}
                    className="group text-left bg-white rounded-xl border border-[#E2E6EC] hover:border-[#0F766E] transition-all overflow-hidden flex flex-col focus-visible:outline-[#0F766E]"
                  >
                    <div className="relative aspect-[16/9] max-h-[142px] w-full bg-[#EEF1F5] overflow-hidden">
                      {style.imageUrl ? (
                        <img
                          decoding="async" src={style.imageUrl}
                          loading="lazy" alt={style.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      ) : (
                        <div
                          className="w-full h-full flex flex-col items-center justify-center p-5 relative"
                          style={{
                            background: 'linear-gradient(180deg, #F3F5F7 0%, #E6EAEE 100%)',
                          }}
                        >
                          {renderCardSilhouette(style)}
                          <div className="mt-2 flex items-center gap-1.5 text-[11px] font-numeric text-[#4B5563]">
                            <span>{style.styleCode}</span>
                            <span aria-hidden="true">·</span>
                            <span>{style.category}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3 w-full min-w-0 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-[#111827] leading-snug line-clamp-2">
                          {style.name}
                        </h3>
                        <p className="text-[11px] text-[#6B7280] mt-1">
                          {style.brand} · {style.category} · {style.colorways.length} {tr('colors')}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[15px] font-bold font-numeric text-[#111827]">
                            {result.pricesVary ? tr('See prices') : formatMoney(result.price, sym)}
                          </span>
                          <span
                            className={`text-xs font-medium font-numeric shrink-0 ${
                              result.total === 0
                                ? 'text-[#DC2626]'
                                : result.total <= 8
                                  ? 'text-[#B45309]'
                                  : 'text-[#15803D]'
                            }`}
                          >
                            {result.total} {filtered ? tr('matching') : isFootwear ? tr('pairs') : tr('In stock')}
                          </span>
                        </div>
                        <div className="pt-1.5 border-t border-[#F1F3F5] text-[11px] text-[#4B5563] font-numeric truncate">
                          {filtered && first ? first.colorway + ' · ' + formatVariantBadge(first.euSize, first.width,
                            displayScale, first.sizeLabel, style.productType) : isFootwear
                            ? sizeRange(style, displayScale) + ' · ' + style.widths.length + ' widths'
                            : `${(style.sizeLabels ?? ['One Size']).join(' / ')} · ${style.widths[0] ?? 'Standard'}`}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
              {results.length>visibleStyles && <button className="col-span-full bg-white text-teal-800 font-semibold border rounded-xl p-3"
                onClick={()=>setVisibleStyles(n=>n+48)}>{tr('Show more styles')} · {results.length-visibleStyles} {tr('remaining')}</button>}
            </div>
          )}
        </div>
      </section>

      {/* Mobile Sticky Bottom Basket Bar */}
      {!mobileShowBasket && (
        <div className="lg:hidden shrink-0 bg-white border-t border-[#E2E6EC] px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#6B7280] font-numeric">
              {totals.totalPairs} {totals.totalPairs === 1 ? tr('item') : tr('items')} {tr('in basket')}
            </div>
            <div className="text-base font-bold font-numeric text-[#111827]">
              {formatMoney(totals.grandTotalCents, sym)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileShowBasket(true)}
            className="min-h-[44px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] whitespace-nowrap"
          >
            {tr("View Basket")}
          </button>
        </div>
      )}

      {/* Right: Sticky Active Basket */}
      <aside inert={showTender || !!completedSale}
        className={`flex-col bg-white min-h-0 h-full ${
          mobileShowBasket ? 'flex flex-1' : 'hidden lg:flex'
        }`}
      >
        {/* Mobile Back to Catalog */}
        <div className="lg:hidden px-4 py-2.5 border-b border-[#E2E6EC] bg-[#F6F7F9] flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMobileShowBasket(false)}
            className="min-h-[36px] px-2 text-xs font-semibold text-[#0F766E]"
          >
            {tr("← Back to Catalog")}
          </button>
          <span className="text-xs font-medium text-[#4B5563] font-numeric">
            {totals.totalPairs} {totals.totalPairs === 1 ? tr('item') : tr('items')}
          </span>
        </div>
        {/* Customer Bar */}
        <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between gap-2">
          {selectedCustomer ? (
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-[#111827] truncate">
                {selectedCustomer.name}
              </div>
              <div className="text-xs text-[#6B7280] font-numeric">
                {tier(selectedCustomer)} · {selectedCustomer.loyaltyPoints} pts · {selectedCustomer.phone}
                {satellite(db.settings) && ' · Earn here, redeem at main'}
                {selectedCustomer.boxSize && <span> · {selectedCustomer.boxSize}</span>}
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowCustomerPicker(true)}
              className="flex-1 min-h-[44px] px-3 flex items-center gap-2 rounded-lg border border-dashed border-[#CBD5E1] text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              {tr("Attach customer by phone")}
            </button>
          )}

          {selectedCustomer && (
            <button
              type="button"
              onClick={() => {
                if (cartDiscount?.promotionId) setCartDiscount(null);
                setSelectedCustomerId(null);
                setLoyaltyPointsToRedeem(0);
              }}
              aria-label="Detach customer"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Basket Lines */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {cart.length === 0 ? (
            <div className="basket-empty min-h-full flex flex-col items-center justify-center text-center py-2 px-2 space-y-3">
              <div className="space-y-1.5">
                <ShoppingBag className="w-9 h-9 text-[#CBD5E1] mx-auto" />
                <p className="text-base font-bold text-[#111827]">{tr("Basket is empty")}</p>
                <p className="text-xs text-[#6B7280] max-w-[240px]">
                  {tr('Scan a barcode or tap any product card to select size, color, or finish.')}
                </p>
              </div>
              <div className="w-full max-w-[260px] space-y-2 pt-2">
                <button
                  type="button"
                  onClick={() => { setMobileShowBasket(false); requestAnimationFrame(() => searchRef.current?.focus()); }}
                  className="w-full min-h-[38px] px-3 flex items-center justify-center gap-2 rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] text-xs font-medium text-[#111827] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  {tr("Scan Barcode / Search (F2)")}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomerPicker(true)}
                  className="w-full min-h-[38px] px-3 flex items-center justify-center gap-2 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9] transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {tr("Lookup Customer by Phone")}
                </button>
                {db.heldSales.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowHeldDrawer(true)}
                    className="w-full min-h-[38px] px-3 flex items-center justify-center gap-2 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] text-xs font-semibold text-[#92400E]"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    Resume Held Basket ({db.heldSales.length})
                  </button>
                )}
              </div>
              <div className="text-[11px] text-[#6B7280] pt-2 border-t border-[#F1F3F5] w-full max-w-[260px]">
                {activeStore.code} · {activeStore.registerId} · {tr('Shift')}{' '}
                <span className={activeShift ? 'text-[#15803D] font-semibold' : 'text-[#B45309] font-semibold'}>
                  {activeShift ? tr('Open') : tr('Closed')}
                </span>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#F1F3F5]">
              {cart.map((item, idx) => {
                const lineCalc = totals.lines[idx];
                return (
                  <div key={item.variantId} className="py-3 first:pt-0 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#111827] truncate">
                          {item.styleName}
                        </div>
                        <div className="text-xs text-[#6B7280] mt-0.5">
                          {item.colorway} ·{' '}
                          {formatVariantBadge(
                            item.euSize,
                            item.width,
                            displayScale,
                            item.sizeLabel,
                            item.productType,
                          )}
                        </div>
                      </div>
                      <span className="text-sm font-bold font-numeric text-[#111827] shrink-0">
                        {formatMoney(lineCalc?.netBeforeCartDiscountCents ?? item.unitPriceCents * item.qty, sym)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center border border-[#E2E6EC] rounded-lg bg-[#F6F7F9]">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.variantId, item.qty - 1)}
                          aria-label={`Decrease quantity for ${item.styleName}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#4B5563] hover:text-[#111827]"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" className="qty-button" aria-label={'Set quantity for ' + item.sku}
                          onClick={() => {setEditingQty(item.variantId); setRawQty(String(item.qty));}}>
                          {item.qty}
                        </button>
                        <button
                          type="button"
                          disabled={item.qty >= (stockById.get(item.variantId) ?? 0)}
                          onClick={() => updateCartQty(item.variantId, item.qty + 1)}
                          aria-label={`Increase quantity for ${item.styleName}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#4B5563] hover:text-[#111827]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#6B7280] font-numeric">
                          {formatMoney(item.unitPriceCents, sym)} ea
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.variantId)}
                          aria-label={`Remove ${item.styleName}`}
                          className="min-w-[44px] min-h-[44px] grid place-items-center rounded-lg text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Totals & Primary Charge Footer */}
        <div className="basket-total border-t border-[#E2E6EC] bg-[#F6F7F9] p-3 space-y-2">
          {/* Loyalty & Discount quick toggles */}
          {cart.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDiscountForm((v) => !v)}
                className="min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E]"
              >
                <Tag className="w-3.5 h-3.5" />
                {cartDiscount ? tr('Edit Discount') : tr('Discount')}
              </button>
              {selectedCustomer && maxRedeemablePts > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setLoyaltyPointsToRedeem(loyaltyPointsToRedeem > 0 ? 0 : maxRedeemablePts)
                  }
                  className={`min-h-[34px] px-2.5 rounded-md border text-xs font-medium transition-colors ${
                    loyaltyPointsToRedeem > 0
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : 'bg-white text-[#4B5563] border-[#E2E6EC] hover:border-[#0F766E]'
                  }`}
                >
                  {loyaltyPointsToRedeem > 0
                    ? `Redeeming ${loyaltyPointsToRedeem} pts`
                    : `Redeem ${maxRedeemablePts} pts`}
                </button>
              )}
              <button
                type="button"
                onClick={() => holdCurrentSale()}
                className="min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:bg-[#EEF1F5] ml-auto"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                {tr("Hold (F8)")}
              </button>
            </div>
          )}

          {cart.length > 0 && (available.length > 0 || cartDiscount?.promotionId) && (
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
              <label htmlFor="basket-offer">{tr("Offer")}</label>
              <select id="basket-offer" className="min-w-0 flex-1 bg-white rounded-md border border-teal-200 p-2"
                value={cartDiscount?.promotionId ?? ''}
                onChange={e => {
                  const offer = available.find(p => p.id === e.target.value);
                  if (!offer) setCartDiscount(null);
                  else applyDiscount({type:'PERCENT', value:offer.bps, promotionId:offer.id});
                }}>
                <option value="">{cartDiscount && !cartDiscount.promotionId ? 'Manual discount' : tr('No offer')}</option>
                {cartDiscount?.promotionId && !available.some(p => p.id === cartDiscount.promotionId) &&
                  <option disabled value={cartDiscount.promotionId}>Unavailable · remove offer</option>}
                {available.map(p => <option key={p.id} value={p.id}>{p.title} · {p.bps / 100}% off</option>)}
              </select>
            </div>
          )}
          {showDiscountForm && (
            <form onSubmit={applyCartDiscount} className="flex items-center gap-2 bg-white p-2 rounded-lg border border-[#E2E6EC]">
              <select
                value={discType}
                onChange={(e) => setDiscType(e.target.value as 'PERCENT' | 'FIXED')}
                aria-label="Discount type"
                className="min-h-[36px] px-2 text-xs rounded border border-[#E2E6EC] bg-[#F6F7F9]"
              >
                <option value="PERCENT">%</option>
                <option value="FIXED">{sym}</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={discRaw}
                onChange={(e) => setDiscRaw(e.target.value)}
                placeholder={discType === 'PERCENT' ? '10' : '15.00'}
                aria-label={tr('Discount value')}
                className="flex-1 min-h-[36px] px-2.5 text-xs font-numeric rounded border border-[#E2E6EC]"
              />
              <button
                type="submit"
                className="min-h-[36px] px-3 rounded bg-[#111827] text-white text-xs font-medium"
              >
                {tr("Apply")}
              </button>
            </form>
          )}

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-[#4B5563]">
              <span>{tr('Subtotal')} ({totals.totalPairs} {totals.totalPairs === 1 ? tr('item') : tr('items')})</span>
              <span className="font-numeric">{formatMoney(totals.subtotalCents, sym)}</span>
            </div>
            {totals.cartDiscountCents > 0 && (
              <div className="flex justify-between text-[#15803D]">
                <span>{tr("Cart Discount")}</span>
                <span className="font-numeric">-{formatMoney(totals.cartDiscountCents, sym)}</span>
              </div>
            )}
            {totals.loyaltyDiscountCents > 0 && (
              <div className="flex justify-between text-[#15803D]">
                <span>Loyalty Points</span>
                <span className="font-numeric">-{formatMoney(totals.loyaltyDiscountCents, sym)}</span>
              </div>
            )}
            <div className="flex justify-between text-[#4B5563]">
              <span>
                {taxLabel} ({cart.length ? rateText(cart) : db.settings.defaultTaxRateBps / 100 + '%'}{' '}
                {db.settings.taxMode === 'inclusive' ? 'incl.' : 'excl.'})
              </span>
              <span className="font-numeric">{formatMoney(totals.taxCents, sym)}</span>
            </div>
            <div className="flex justify-between items-baseline pt-2 border-t border-[#E2E6EC]">
              <span className="text-sm font-semibold text-[#111827]">{tr("Total")}</span>
              <span className="text-2xl font-bold font-numeric text-[#111827]">
                {formatMoney(totals.grandTotalCents, sym)}
              </span>
            </div>
            {totals.grandTotalCents > 0 && (
              <div className="text-right text-[11px] text-[#6B7280] font-numeric">
                Koko / Mintpay estimate · {installmentEstimate(totals.grandTotalCents, sym)}
              </div>
            )}
          </div>

          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={clearCart}
              disabled={cart.length === 0}
              className="min-h-[52px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:bg-[#EEF1F5] disabled:opacity-40"
            >
              {tr("Clear")}
            </button>
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={charge}
              className="min-h-[52px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40 transition-colors active:scale-[0.99]"
            >
              {activeShift || !cart.length ? tr('Charge') + ' ' + formatMoney(totals.grandTotalCents, sym) + ' (F9)' : tr('Open shift to charge')}
            </button>
          </div>
          {cartNote && (
            <input
              type="text"
              value={cartNote}
              onChange={(e) => setCartNote(e.target.value)}
              placeholder="Order note"
              className="w-full min-h-[34px] px-2.5 text-xs rounded border border-[#E2E6EC] bg-white"
            />
          )}
        </div>
      </aside>

      {/* Modals */}
      {quantityLine && (
        <dialog className="quantity-dialog" ref={el => { if (el && !el.open) el.showModal(); }}
          aria-label="Basket quantity" onCancel={() => setEditingQty(undefined)}>
          <form className="space-y-4" onSubmit={e => {
            e.preventDefault();
            if (!validQty) return;
            updateCartQty(quantityLine.variantId, +rawQty);
            setEditingQty(undefined);
          }}>
            <h2 className="stock-title">{quantityLine.styleName}</h2>
            <p>{quantityLine.colorway} · {formatVariantBadge(quantityLine.euSize, quantityLine.width, displayScale, quantityLine.sizeLabel, quantityLine.productType)}
              <small className="block">{quantityLine.sku}</small></p>
            <label className="stock-label">{tr('Quantity')} · {maxQty} {tr('available')}
              <input inputMode="numeric" className="stock-input" value={rawQty} autoFocus
                onFocus={e=>e.currentTarget.select()} onChange={e=>setRawQty(e.target.value)} /></label>
            {!validQty && <p role="alert" className="stock-warning">Enter a whole number from 1 to {maxQty}.</p>}
            <div className="stock-row justify-end">
              <button type="button" className="stock-button" onClick={()=>setEditingQty(undefined)}>{tr('Cancel')}</button>
              <button className="stock-primary" disabled={!validQty}>{tr('Update quantity')}</button>
            </div>
          </form>
        </dialog>
      )}
      {matrixStyle && (
        <SizeMatrixModal
          style={matrixStyle}
          variants={db.variants}
          currencySymbol={sym}
          initialScale={displayScale}
          initialVariant={initialVariant}
          reserved={reserved}
          onClose={() => setMatrixStyle(null)}
          onSelectVariant={add}
        />
      )}

      {showTender && (
        <SplitTenderModal
          reviewing={reviewing}
          grandTotalCents={totals.grandTotalCents}
          settings={db.settings}
          storeCredits={db.storeCredits}
          customer={selectedCustomer}
          activeStore={activeStore}
          onClose={async () => {
            if (await cancelCheckout()) setShowTender(false);
          }}
          onConfirm={async (tenders) => {
            const sale = await completeSale({ tenders });
            setShowTender(false);
            setCompletedSale(sale);
          }}
        />
      )}

      {completedSale && (
        <ReceiptModal
          sale={completedSale}
          settings={db.settings}
          onClose={nextSale}
          onNewSale={nextSale}
        />
      )}

      {showCustomerPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Attach customer"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">Lookup Customer</h2>
              <button
                type="button"
                onClick={() => setShowCustomerPicker(false)}
                aria-label="Close customer lookup"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <input
                type="text"
                autoFocus
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder={tr('Search by phone or name…')}
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
              />
              <div className="max-h-72 overflow-y-auto divide-y divide-[#F1F3F5]">
                {filteredCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId(c.id);
                      setShowCustomerPicker(false);
                      setCustomerSearch('');
                    }}
                    className="w-full py-3 px-2 flex items-center justify-between text-left hover:bg-[#F6F7F9] rounded-lg"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#111827]">{c.name}</div>
                      <div className="text-xs text-[#6B7280] font-numeric">
                        {duplicates.has(contactNumber(db,c.phone)) && <b className="text-amber-800">Verify shared number · </b>}{c.phone} · {c.boxSize || ('EU ' + (c.preferredEuSize ?? '—'))} {c.preferredWidth}
                      </div>
                    </div>
                    <span className="text-xs font-semibold font-numeric text-[#0F766E]">
                      {c.loyaltyPoints} pts
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {showHeldDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Held baskets"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">{tr("Held Baskets")}</h2>
              <button
                type="button"
                onClick={() => setShowHeldDrawer(false)}
                aria-label="Close held baskets"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 divide-y divide-[#F1F3F5] max-h-80 overflow-y-auto">
              {db.heldSales.length === 0 ? (
                <p className="text-xs text-[#6B7280] py-6 text-center">No parked baskets.</p>
              ) : (
                db.heldSales.map((h) => (
                  <div key={h.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#111827]">{h.label}</div>
                      <div className="text-xs text-[#6B7280] font-numeric">
                        {h.items.reduce((s, i) => s + i.qty, 0)} item(s) · {new Date(h.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          resumeHeldSale(h.id);
                          setShowHeldDrawer(false);
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[#0F766E] text-white text-xs font-medium"
                      >
                        {tr("Resume")}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHeldSale(h.id)}
                        aria-label={`Delete held basket ${h.label}`}
                        className="p-2 rounded-lg text-[#6B7280] hover:text-[#DC2626]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}


    </div>
  );
};
