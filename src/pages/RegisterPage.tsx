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
import type { DiscountSpec, Sale, ShoeCategory, ShoeStyle, SizeScale } from '../types/pos';
import {
  calculateCartTotals,
  formatMoney,
  formatVariantBadge,
  parseMoneyToCents,
} from '../domain/posMath';
import { SCALE_LABELS, convertEuSize } from '../domain/sizes';
import { SizeMatrixModal } from '../components/SizeMatrixModal';
import { SplitTenderModal } from '../components/SplitTenderModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { ManagerPinModal } from '../components/ManagerPinModal';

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

export const RegisterPage: React.FC = () => {
  const {
    db,
    writing,
    isLocked,
    activeOperator,
    activeStore,
    activeShift,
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
    verifyManagerPin,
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
  const [displayScale, setDisplayScale] = useState<SizeScale>(db.settings.primarySizeScale);
  const [matrixStyle, setMatrixStyle] = useState<ShoeStyle | null>(null);
  const [showTender, setShowTender] = useState(false);
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [showHeldDrawer, setShowHeldDrawer] = useState(false);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showDiscountForm, setShowDiscountForm] = useState(false);
  const [discType, setDiscType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [discRaw, setDiscRaw] = useState('');
  const [pendingPinDiscount, setPendingPinDiscount] = useState<DiscountSpec | null>(null);
  const [mobileShowBasket, setMobileShowBasket] = useState(false);

  const totals = useMemo(
    () => calculateCartTotals(cart, db.settings, cartDiscount, loyaltyPointsToRedeem),
    [cart, db.settings, cartDiscount, loyaltyPointsToRedeem],
  );

  const selectedCustomer = useMemo(
    () => db.customers.find((c) => c.id === selectedCustomerId) ?? null,
    [db.customers, selectedCustomerId],
  );

  // Stock rollup by style
  const stockByStyle = useMemo(() => {
    const map = new Map<string, { total: number; lowCount: number }>();
    for (const v of db.variants) {
      const entry = map.get(v.styleId) ?? { total: 0, lowCount: 0 };
      entry.total += v.stockQty;
      if (v.stockQty <= v.reorderPoint) entry.lowCount += 1;
      map.set(v.styleId, entry);
    }
    return map;
  }, [db.variants]);

  const filteredStyles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.styles.filter((s) => {
      if (!s.active) return false;
      if (category !== 'All' && s.category !== category) return false;
      if (!q) return true;
      const matchesStyle =
        s.name.toLowerCase().includes(q) ||
        s.brand.toLowerCase().includes(q) ||
        s.styleCode.toLowerCase().includes(q) ||
        s.colorways.some((c) => c.toLowerCase().includes(q));
      if (matchesStyle) return true;
      return db.variants.some(
        (v) =>
          v.styleId === s.id &&
          (v.sku.toLowerCase().includes(q) || v.barcode.includes(q)),
      );
    });
  }, [db.styles, db.variants, category, searchQuery]);

  const pending = db.heldSales.find(h => h.checkout);
  const shortcutsEnabled = !writing && !isLocked && !pending && !matrixStyle && !showTender &&
    !completedSale && !pendingPinDiscount && !showCustomerPicker && !showDiscountForm && !showHeldDrawer;
  const charge = async () => {
    if (await beginCheckout()) setShowTender(true);
  };

  const handleBarcodeMatch = (code: string) => {
    const matches = db.variants.filter(
      (v) => v.barcode === code || v.sku.toLowerCase() === code.toLowerCase(),
    );
    if (matches.length > 1) {
      pushToast('More than one item uses this code. Check Inventory before selling.', 'warn');
      return;
    }
    const exact = matches[0];
    if (!exact) {
      pushToast(`No item found for barcode "${code}"`, 'warn');
      return;
    }
    const st = db.styles.find((s) => s.id === exact.styleId);
    if (st && st.active === false) {
      pushToast(`${st.name} is archived and cannot be sold.`, 'warn');
      return;
    }
    const ok = addToCart(exact);
    if (ok) {
      const badge = formatVariantBadge(
        exact.euSize,
        exact.width,
        db.settings.primarySizeScale,
        exact.sizeLabel,
        st?.productType,
      );
      pushToast(`Added ${st?.name ?? exact.sku} (${badge})`, 'ok');
    }
  };

  useBarcodeScanner(handleBarcodeMatch, shortcutsEnabled);

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented) return;
      if (e.key === 'F2') {
        e.preventDefault();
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
  }, [shortcutsEnabled, cart.length, holdCurrentSale, beginCheckout]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || !shortcutsEnabled) return;
    const exact = db.variants.find(
      (v) => v.barcode === q || v.sku.toLowerCase() === q.toLowerCase(),
    );
    if (exact) {
      handleBarcodeMatch(q);
      setSearchQuery('');
    } else if (filteredStyles.length === 1) {
      setMatrixStyle(filteredStyles[0]);
    }
  };

  const applyCartDiscount = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseFloat(discRaw);
    if (!Number.isFinite(num) || num <= 0) {
      setCartDiscount(null);
      setShowDiscountForm(false);
      return;
    }
    const spec: DiscountSpec =
      discType === 'PERCENT'
        ? { type: 'PERCENT', value: Math.min(10000, Math.round(num * 100)) }
        : { type: 'FIXED', value: parseMoneyToCents(discRaw) };

    const impliedPct =
      spec.type === 'PERCENT'
        ? spec.value / 100
        : totals.subtotalCents > 0
          ? (spec.value / totals.subtotalCents) * 100
          : 0;

    if (
      activeOperator.role !== 'manager' &&
      impliedPct > db.settings.managerApprovalDiscountPct
    ) {
      setPendingPinDiscount(spec);
      return;
    }
    setCartDiscount(spec);
    setShowDiscountForm(false);
    setDiscRaw('');
  };

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return db.customers;
    return db.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.replace(/[^\d]/g, '').includes(q.replace(/[^\d]/g, '')) ||
        c.phone.toLowerCase().includes(q),
    );
  }, [db.customers, customerSearch]);

  const maxRedeemablePts = selectedCustomer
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
      <h1 className="text-xl font-bold">Check interrupted payment</h1>
      <p>{new Date(pending.createdAt).toLocaleString()} · {formatMoney(pending.checkout.totalCents, sym)}</p>
      <p>This checkout has no completed invoice here. Check cash and terminal records first.
        Record any money already received without charging the customer again.</p>
      <ul>{pending.items.map(item => <li key={item.variantId}>{item.qty} × {item.styleName} · {item.sku}</li>)}</ul>
      <button className="bg-teal-700 text-white px-4 py-3 rounded-lg" onClick={() => {
        resumeHeldSale(pending.id);
        setShowTender(true);
      }}>Review payment</button>
    </div>;
  }
  return (
    <div className="h-full flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_420px] min-h-0 relative">
      {/* Left: Footwear Catalog */}
      <section inert={showTender || !!completedSale}
        className={`flex-1 flex-col min-h-0 lg:border-r border-[#E2E6EC] bg-[#F6F7F9] ${
          mobileShowBasket ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Toolbar */}
        <div className="px-5 py-4 bg-white border-b border-[#E2E6EC] space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search style, SKU, colorway, or scan barcode (F2)…"
                aria-label="Search footwear catalog or scan barcode"
                className="w-full min-h-[44px] pl-10 pr-10 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] focus:bg-white text-[#111827] placeholder:text-[#6B7280]"
              />
              <ScanBarcode className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </form>

            {/* Size Scale Toggle */}
            <div className="flex items-center gap-1 p-1 bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg shrink-0">
              {(['EU', 'US_M', 'US_W', 'UK'] as SizeScale[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setDisplayScale(s)}
                  className={`min-h-[34px] px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    displayScale === s
                      ? 'bg-white text-[#111827] shadow-sm'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {SCALE_LABELS[s]}
                </button>
              ))}
            </div>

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

          {/* Category Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-[#111827] text-white'
                    : 'bg-[#F6F7F9] text-[#4B5563] hover:bg-[#EEF1F5] hover:text-[#111827]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          {filteredStyles.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-16">
              <Footprints className="w-10 h-10 text-[#9CA3AF] mb-3" />
              <p className="text-sm font-medium text-[#111827]">{db.styles.length ? 'No matching products' : 'Your catalog is empty'}</p>
              <p className="text-xs text-[#6B7280] mt-1">
                {db.styles.length ? 'Try another search term or scan a barcode.' :
                  'Open Inventory to add your first product and its stock.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredStyles.map((style) => {
                const stats = stockByStyle.get(style.id) ?? { total: 0, lowCount: 0 };
                const isFootwear = (style.productType ?? 'FOOTWEAR') === 'FOOTWEAR';
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => setMatrixStyle(style)}
                    className="group text-left bg-white rounded-xl border border-[#E2E6EC] hover:border-[#0F766E] transition-all overflow-hidden flex flex-col focus-visible:outline-[#0F766E]"
                  >
                    <div className="relative aspect-[4/3] w-full bg-[#EEF1F5] overflow-hidden">
                      {style.imageUrl ? (
                        <img
                          src={style.imageUrl}
                          alt={style.name}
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

                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                      <div>
                        <h3 className="text-sm font-semibold text-[#111827] leading-snug line-clamp-2">
                          {style.name}
                        </h3>
                        <p className="text-[11px] text-[#6B7280] mt-1">
                          {style.brand} · {style.category} · {style.colorways.length} colors
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[15px] font-bold font-numeric text-[#111827]">
                            {formatMoney(style.retailPriceCents, sym)}
                          </span>
                          <span
                            className={`text-xs font-medium font-numeric shrink-0 ${
                              stats.total === 0
                                ? 'text-[#DC2626]'
                                : stats.total <= 8
                                  ? 'text-[#B45309]'
                                  : 'text-[#15803D]'
                            }`}
                          >
                            {stats.total} {isFootwear ? 'pairs' : 'in stock'}
                          </span>
                        </div>
                        <div className="pt-1.5 border-t border-[#F1F3F5] text-[11px] text-[#4B5563] font-numeric truncate">
                          {isFootwear && style.euSizes.length > 0
                            ? `${convertEuSize(style.euSizes[0], displayScale, style.group)}–${convertEuSize(
                                style.euSizes[style.euSizes.length - 1],
                                displayScale,
                                style.group,
                              )} ${SCALE_LABELS[displayScale]} · ${style.widths.length} widths`
                            : `${(style.sizeLabels ?? ['One Size']).join(' / ')} · ${style.widths[0] ?? 'Standard'}`}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Mobile Sticky Bottom Basket Bar */}
      {!mobileShowBasket && (
        <div className="lg:hidden shrink-0 bg-white border-t border-[#E2E6EC] px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#6B7280] font-numeric">
              {totals.totalPairs} {totals.totalPairs === 1 ? 'item' : 'items'} in basket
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
            View Basket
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
            ← Back to Catalog
          </button>
          <span className="text-xs font-medium text-[#4B5563] font-numeric">
            {totals.totalPairs} {totals.totalPairs === 1 ? 'item' : 'items'}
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
                {selectedCustomer.phone} · {selectedCustomer.loyaltyPoints} pts
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowCustomerPicker(true)}
              className="flex-1 min-h-[42px] px-3 flex items-center gap-2 rounded-lg border border-dashed border-[#CBD5E1] text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              Attach customer by phone
            </button>
          )}

          {selectedCustomer && (
            <button
              type="button"
              onClick={() => {
                setSelectedCustomerId(null);
                setLoyaltyPointsToRedeem(0);
              }}
              aria-label="Detach customer"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Basket Lines */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-10 px-2 space-y-4">
              <div className="space-y-1.5">
                <ShoppingBag className="w-9 h-9 text-[#CBD5E1] mx-auto" />
                <p className="text-sm font-medium text-[#111827]">Basket is empty</p>
                <p className="text-xs text-[#6B7280] max-w-[240px]">
                  Scan a barcode or tap any product card to select size, color, or finish.
                </p>
              </div>
              <div className="w-full max-w-[260px] space-y-2 pt-2">
                <button
                  type="button"
                  onClick={() => searchRef.current?.focus()}
                  className="w-full min-h-[38px] px-3 flex items-center justify-center gap-2 rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] text-xs font-medium text-[#111827] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  Scan Barcode / Search (F2)
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomerPicker(true)}
                  className="w-full min-h-[38px] px-3 flex items-center justify-center gap-2 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9] transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Lookup Customer by Phone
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
                {activeStore.code} · {activeStore.registerId} · Shift{' '}
                <span className={activeShift ? 'text-[#15803D] font-semibold' : 'text-[#B45309] font-semibold'}>
                  {activeShift ? 'Open' : 'Closed'}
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
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#4B5563] hover:text-[#111827]"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center text-xs font-bold font-numeric text-[#111827]">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.variantId, item.qty + 1)}
                          aria-label={`Increase quantity for ${item.styleName}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#4B5563] hover:text-[#111827]"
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
                          className="p-2 rounded-lg text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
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
        <div className="border-t border-[#E2E6EC] bg-[#F6F7F9] p-5 space-y-3">
          {/* Loyalty & Discount quick toggles */}
          {cart.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDiscountForm((v) => !v)}
                className="min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E]"
              >
                <Tag className="w-3.5 h-3.5" />
                {cartDiscount ? 'Edit Discount' : 'Discount'}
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
                Hold (F8)
              </button>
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
                aria-label="Discount value"
                className="flex-1 min-h-[36px] px-2.5 text-xs font-numeric rounded border border-[#E2E6EC]"
              />
              <button
                type="submit"
                className="min-h-[36px] px-3 rounded bg-[#111827] text-white text-xs font-medium"
              >
                Apply
              </button>
            </form>
          )}

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-[#4B5563]">
              <span>Subtotal ({totals.totalPairs} {totals.totalPairs === 1 ? 'item' : 'items'})</span>
              <span className="font-numeric">{formatMoney(totals.subtotalCents, sym)}</span>
            </div>
            {totals.cartDiscountCents > 0 && (
              <div className="flex justify-between text-[#15803D]">
                <span>Cart Discount</span>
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
                {taxLabel} ({(db.settings.defaultTaxRateBps / 100).toFixed(2)}%{' '}
                {db.settings.taxMode === 'inclusive' ? 'incl.' : 'excl.'})
              </span>
              <span className="font-numeric">{formatMoney(totals.taxCents, sym)}</span>
            </div>
            <div className="flex justify-between items-baseline pt-2 border-t border-[#E2E6EC]">
              <span className="text-sm font-semibold text-[#111827]">Total</span>
              <span className="text-2xl font-bold font-numeric text-[#111827]">
                {formatMoney(totals.grandTotalCents, sym)}
              </span>
            </div>
            {totals.grandTotalCents > 0 && (
              <div className="text-right text-[11px] text-[#6B7280] font-numeric">
                or 3 × {formatMoney(Math.round(totals.grandTotalCents / 3), sym)} with Koko / Mintpay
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
              Clear
            </button>
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={charge}
              className="min-h-[52px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40 transition-colors active:scale-[0.99]"
            >
              Charge {formatMoney(totals.grandTotalCents, sym)} (F9)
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
      {matrixStyle && (
        <SizeMatrixModal
          style={matrixStyle}
          variants={db.variants}
          currencySymbol={sym}
          initialScale={displayScale}
          onClose={() => setMatrixStyle(null)}
          onSelectVariant={(variant) => {
            addToCart(variant);
            setMatrixStyle(null);
          }}
        />
      )}

      {showTender && (
        <SplitTenderModal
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
          onClose={() => setCompletedSale(null)}
          onNewSale={() => setCompletedSale(null)}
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
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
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
                placeholder="Search by phone or name…"
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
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
                        {c.phone} · Size EU {c.preferredEuSize ?? '—'} {c.preferredWidth}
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
              <h2 className="text-base font-semibold text-[#111827]">Held Baskets</h2>
              <button
                type="button"
                onClick={() => setShowHeldDrawer(false)}
                aria-label="Close held baskets"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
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
                        Resume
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

      {pendingPinDiscount && (
        <ManagerPinModal
          title="Manager Approval Required"
          description={`Discount exceeds cashier limit of ${db.settings.managerApprovalDiscountPct}%.`}
          verifyPin={verifyManagerPin}
          onApproved={() => {
            setCartDiscount(pendingPinDiscount);
            setPendingPinDiscount(null);
            setShowDiscountForm(false);
            setDiscRaw('');
          }}
          onClose={() => setPendingPinDiscount(null)}
        />
      )}
    </div>
  );
};
