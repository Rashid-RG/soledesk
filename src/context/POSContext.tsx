import { postBusiness, type PostRequest } from '../domain/journal';
import { snapshotReceipt } from '../domain/receipt';
import { paymentMethod, prepareAdjustment, traceInvoice } from '../domain/finance';
import { matchesStock, saveProduct, type ProductInput } from '../domain/catalog';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditLogEntry,
  CartItem,
  CreditPayment,
  Customer,
  DiscountSpec,
  ExchangeRecord,
  ExchangeReplacementLine,
  ExchangeReturnLine,
  HeldSale,
  MovementReason,
  OperatorAccount,
  POSDatabaseSnapshot,
  POStatus,
  PurchaseOrder,
  PurchaseOrderLine,
  Sale,
  ShiftSession,
  ShoeStyle,
  ShoeVariant,
  StockMovement,
  StockTransfer,
  StockTransferLine,
  StoreBranch,
  StoreCreditNote,
  StoreSettings,
  Supplier,
  SyncOutboxItem,
  TenderEntry,
  TenderMethod,
} from '../types/pos';
import {
  calculateCartTotals,
  calculateLoyaltyPointsEarned,
  computeEffectiveSsclCents,
  expectedDrawer,
  formatMoney,
  generateCreditCode,
  generateReceiptNumber,
  getTenderLabel,
  pruneSyncOutbox,
} from '../domain/posMath';
import { needsPinUpgrade, protectPin } from '../domain/pinCrypto';
import { canSignIn, prepareOperator, withLocalStaff } from '../domain/staff';
import { checkStaffPin, type StoredRegister } from '../storage/idbStore';
import { RegisterWriter, type Change, type WriteState } from '../storage/registerWriter';
import { RegisterGate, StorageNotice } from './RegisterGate';
import { validateCheckout } from '../domain/checkout';
import { confirmStartup, onTrial, switchRelease } from '../updates/runtime';
import { checkUpdateBackup, updateBlock } from '../updates/safety';
import type { Release } from '../updates/releases';
import { readRegisterRevision, readRollback } from '../storage/idbStore';
import { auditRecovery, enroll, inspect, prepareOwnerReset, prepareRestore, seal, type Backup } from '../storage/backup';
import { AutomaticBackup, type BackupStatus } from '../storage/automaticBackup';
import { useLicense } from '../hooks/useLicense';
import { inspectLicense, issuer, requestLicense, type LicenseStatus } from '../storage/licensing';
import type { Grant } from '../domain/license';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'ok' | 'warn' | 'error' | 'info';
}

interface CompleteSaleInput {
  tenders: TenderEntry[];
  note?: string;
}

interface ProcessExchangeInput {
  originalSaleId: string;
  creditOffsetCents: number;
  returnedLines: ExchangeReturnLine[];
  replacementLines: ExchangeReplacementLine[];
  settlementMethod?: TenderMethod;
  settlementReference?: string;
  issueStoreCredit: boolean;
  note?: string;
}

interface POSContextValue {
  writing: boolean;
  db: POSDatabaseSnapshot;
  isOnline: boolean;
  activeOperator: OperatorAccount;
  activeStore: StoreBranch;
  activeShift: ShiftSession | null;
  lowStockVariants: ShoeVariant[];
  lowStockStyleCount: number;

  // Cart state
  cart: CartItem[];
  cartDiscount: DiscountSpec | null;
  selectedCustomerId: string | null;
  loyaltyPointsToRedeem: number;
  cartNote: string;
  setCartNote: (val: string) => void;
  setSelectedCustomerId: (id: string | null) => void;
  setLoyaltyPointsToRedeem: (pts: number) => void;
  setCartDiscount: (disc: DiscountSpec | null) => void;
  addToCart: (variant: ShoeVariant) => boolean;
  updateCartQty: (variantId: string, qty: number) => void;
  removeFromCart: (variantId: string) => void;
  setItemDiscount: (variantId: string, disc: DiscountSpec | null) => void;
  clearCart: () => void;
  holdCurrentSale: (label?: string) => Promise<void>;
  resumeHeldSale: (heldId: string) => void;
  deleteHeldSale: (heldId: string) => void;

  // Transactions
  beginCheckout: () => Promise<boolean>;
  cancelCheckout: () => Promise<boolean>;
  completeSale: (input: CompleteSaleInput) => Promise<Sale>;
  voidSale: (saleId: string, reason: string) => Promise<boolean>;
  processExchange: (input: ProcessExchangeInput) => Promise<ExchangeRecord | null>;

  // Catalog & Inventory
  saveCatalogProduct: (input: ProductInput) => Promise<string>;
  toggleStyleActive: (styleId: string) => void;
  adjustVariantStock: (expected: ShoeVariant, delta: number, reason: MovementReason, note: string) => Promise<boolean>;
  updateVariantReorder: (variantId: string, reorderPoint: number) => void;

  savePosting: (input: PostRequest, id: string) => Promise<void>;
  // Customers & Suppliers & POs
  upsertCustomer: (customer: Customer) => void;
  deleteCustomer: (customerId: string) => void;
  upsertSupplier: (supplier: Supplier) => void;
  deleteSupplier: (supplierId: string) => void;
  createPurchaseOrder: (po: Omit<PurchaseOrder, 'id' | 'poNumber' | 'createdAt' | 'updatedAt'>) => PurchaseOrder;
  updatePOStatus: (poId: string, status: POStatus) => void;
  receivePOLines: (poId: string, receivedMap: Record<string, number>, note?: string) => void;

  // Shift & Settings
  isLocked: boolean;
  lockCounter: () => void;
  unlockWithOperator: (id: string, pin: string) => Promise<void>;
  openShift: (openingFloatCents: number) => Promise<void>;
  addCashAdjustment: (type: 'CASH_IN' | 'CASH_OUT', amountCents: number, reason: string) => Promise<boolean>;
  closeShift: (closingCountedCents: number, denominations: Record<string, number>) => Promise<ShiftSession | null>;
  upsertOperator: (operator: OperatorAccount, pin: string, ownerPin: string) => Promise<void>;
  deleteOperator: (operatorId: string, ownerPin: string) => Promise<void>;
  verifyManagerPin: (pin: string) => Promise<void>;
  updateSettings: (patch: Partial<StoreSettings>) => boolean;
  switchStore: (storeId: string) => void;
  upsertStore: (branch: StoreBranch) => void;
  deleteStore: (storeId: string) => void;
  applySriLankaPreset: () => boolean;

  // Inter-Branch Transfers & Customer Credit
  createStockTransfer: (input: {
    fromStoreId: string;
    toStoreId: string;
    lines: StockTransferLine[];
    note: string;
  }) => StockTransfer | null;
  receiveStockTransfer: (transferId: string) => void;
  cancelStockTransfer: (transferId: string) => void;
  recordCreditPayment: (input: {
    customerId: string;
    amountCents: number;
    method: Exclude<TenderMethod, 'CREDIT' | 'STORE_CREDIT'>;
    reference?: string;
    note?: string;
  }) => Promise<CreditPayment | null>;

  licensing: {
    managed: boolean;
    status: LicenseStatus;
    shop?: string;
    request: (pin: string) => Promise<string>;
    review: (document: string) => Promise<Grant>;
    apply: (document: string, pin: string) => Promise<void>;
  };
  release: {
    blocked: string;
    apply: (target: Release, rollback: boolean, pin: string) => Promise<void>;
  };
  backup: {
    status: BackupStatus;
    configured: boolean;
    canReset: boolean;
    canUndo: boolean;
    activate: (code: string, pin: string) => Promise<void>;
    save: (folder?: FileSystemDirectoryHandle) => Promise<void>;
    download: () => Promise<Uint8Array<ArrayBuffer>>;
    preview: (bytes?: Uint8Array<ArrayBuffer>) => Promise<RestorePreview>;
    resetOwner: (code: string, pin: string) => Promise<void>;
  };

  // Toasts
  toasts: ToastMessage[];
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
}

export interface RestorePreview {
  backup: Backup;
  approve: (pin: string) => Promise<void>;
}

const POSContext = createContext<POSContextValue | null>(null);

const makeId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function adjustVariantBranchStock(
  variant: ShoeVariant,
  storeId: string,
  delta: number,
  activeStoreId: string,
  now: string,
): ShoeVariant {
  const map: Record<string, number> = { ...(variant.branchStock ?? {}) };
  const current = typeof map[storeId] === 'number' ? map[storeId] : (storeId === activeStoreId ? variant.stockQty : 0);
  const next = Math.max(0, current + delta);
  map[storeId] = next;
  return {
    ...variant,
    branchStock: map,
    stockQty: map[activeStoreId] ?? next,
    updatedAt: now,
  };
}

export const POSProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return <RegisterGate>{(store, created) => <OpenRegister initial={store} created={created}>{children}</OpenRegister>}</RegisterGate>;
};

function OpenRegister({ initial, created, children }: { initial: StoredRegister; created: boolean; children: React.ReactNode }) {
  const [isLocked, setIsLocked] = useState(!created);
  const session = useRef(0);
  const [db, setDb] = useState(initial.snapshot);
  const dbRef = useRef(db);
  const [writeState, setWriteState] = useState<WriteState>('ready');
  const [backupStatus, setBackupStatus] = useState<BackupStatus>({});
  const [automatic] = useState(() => new AutomaticBackup(setBackupStatus));
  const [writer] = useState(() => new RegisterWriter(initial, snapshot => {
    dbRef.current = snapshot;
    setDb(snapshot);
  }, setWriteState, store => automatic.schedule(store)));
  const [checkingBoot, setCheckingBoot] = useState(onTrial);
  const [maintenance, setMaintenance] = useState(false);
  const switching = useRef(false);
  const writing = writeState !== 'ready' || maintenance || checkingBoot;

  useEffect(() => {
    if (!onTrial()) return;
    void confirmStartup(initial.revision, initial.protection?.shopId)
      .then(() => setCheckingBoot(false))
      .catch(() => location.replace('/?update=interrupted'));
  }, [initial]);

  const isOnline = useOnlineStatus();
  const shop = writer.current.protection?.shopId;
  const { status: entitlement, refresh: refreshLicense } = useLicense(shop, checkingBoot);

  // Active basket state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartDiscount, setCartDiscount] = useState<DiscountSpec | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(0);
  const [cartNote, setCartNote] = useState('');

  useEffect(() => {
    if (checkingBoot) return;
    automatic.start(writer.current);
    // OS sleep can suspend a visible window without sending a browser lifecycle event.
    let lastTick = Date.now();
    const resume = () => { lastTick = Date.now(); void writer.resume(); };
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === 'visible' && now - lastTick > 30000) void writer.probeAfterGap();
      lastTick = now;
    }, 5000);
    const wake = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    const flush = () => {
      if (document.visibilityState === 'visible') resume();
      if (document.visibilityState === 'hidden' && writer.current.protection) void automatic.run();
    };
    document.addEventListener('visibilitychange', flush);
    document.addEventListener('resume', resume);
    window.addEventListener('pageshow', wake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', flush);
      document.removeEventListener('resume', resume);
      window.removeEventListener('pageshow', wake);
      automatic.stop();
    };
  }, [automatic, writer, checkingBoot]);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const warnIfSaving = (event: BeforeUnloadEvent) => {
      if (!writer.unsaved) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnIfSaving);
    return () => window.removeEventListener('beforeunload', warnIfSaving);
  }, [writer]);

  const updateDb = useCallback((change: Change) => writer.update(change), [writer]);
  const commitDb = useCallback(async (change: Change) => {
    try {
      await writer.transact(change);
      return true;
    } catch {
      pushToast('Change not saved. Check local storage and try again.', 'error');
      return false;
    }
  }, [writer, pushToast]);

  const activeOperator = useMemo(
    () =>
      db.settings.operators.find((o) => o.id === db.settings.activeOperatorId) ??
      db.settings.operators[0],
    [db.settings.operators, db.settings.activeOperatorId],
  );

  const activeStore = useMemo(
    () =>
      db.settings.stores.find((s) => s.id === db.settings.activeStoreId) ??
      db.settings.stores[0],
    [db.settings.stores, db.settings.activeStoreId],
  );

  const activeShift = useMemo(
    () =>
      db.shifts.find((s) => s.status === 'OPEN' && (!s.storeId || s.storeId === activeStore.id)) ??
      null,
    [db.shifts, activeStore.id],
  );

  const lowStockVariants = useMemo(
    () => db.variants.filter((v) => v.stockQty <= v.reorderPoint),
    [db.variants],
  );

  const lowStockStyleCount = useMemo(() => {
    const activeIds = new Set(db.styles.filter((s) => s.active !== false).map((s) => s.id));
    const affected = new Set<string>();
    for (const v of lowStockVariants) {
      if (activeIds.has(v.styleId)) affected.add(v.styleId);
    }
    return affected.size;
  }, [lowStockVariants, db.styles]);

  const appendOutbox = (
    list: SyncOutboxItem[],
    collection: string,
    operation: SyncOutboxItem['operation'],
    docId: string,
    payload: Record<string, unknown>,
  ): SyncOutboxItem[] => {
    const now = new Date().toISOString();
    const entry: SyncOutboxItem = {
      id: makeId('mut'),
      collection,
      operation,
      docId,
      payload,
      status: 'PENDING',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    return pruneSyncOutbox([entry, ...list], 200);
  };

  const appendAudit = (
    list: AuditLogEntry[],
    operator: OperatorAccount,
    action: string,
    detail: string,
    referenceId?: string,
  ): AuditLogEntry[] => {
    return [
      {
        id: makeId('aud'),
        operatorId: operator.id,
        operatorName: operator.name,
        role: operator.role,
        action,
        detail,
        referenceId,
        createdAt: new Date().toISOString(),
      },
      ...list,
    ];
  };

  // Cart Actions
  const addToCart = useCallback(
    (variant: ShoeVariant): boolean => {
      const style = dbRef.current.styles.find((s) => s.id === variant.styleId);
      if (!style) return false;
      const existing = cart.find((c) => c.variantId === variant.id);
      const nextQty = (existing?.qty ?? 0) + 1;
      if (variant.stockQty <= 0) {
        pushToast(`${style.name} (${variant.sku}) is out of stock.`, 'warn');
        return false;
      }
      const unitLabel = style.productType === 'FOOTWEAR' ? 'pair(s)' : 'unit(s)';
      if (nextQty > variant.stockQty) {
        pushToast(`Only ${variant.stockQty} ${unitLabel} in stock for ${variant.sku}.`, 'warn');
        return false;
      }

      const unitPrice = variant.priceOverrideCents ?? style.retailPriceCents;
      const taxRate = style.taxRateBps ?? dbRef.current.settings.defaultTaxRateBps;

      setCart((prev) => {
        const hit = prev.find((c) => c.variantId === variant.id);
        if (hit) {
          return prev.map((c) =>
            c.variantId === variant.id ? { ...c, qty: c.qty + 1 } : c,
          );
        }
        return [
          ...prev,
          {
            variantId: variant.id,
            styleId: style.id,
            productType: style.productType ?? 'FOOTWEAR',
            brand: style.brand,
            styleName: style.name,
            colorway: variant.colorway,
            euSize: variant.euSize,
            ...(variant.sizeLabel ? { sizeLabel: variant.sizeLabel } : {}),
            width: variant.width,
            sku: variant.sku,
            barcode: variant.barcode,
            unitPriceCents: unitPrice,
            taxRateBps: taxRate,
            qty: 1,
            discount: null,
          },
        ];
      });
      return true;
    },
    [cart, pushToast],
  );

  const updateCartQty = useCallback(
    (variantId: string, qty: number) => {
      if (qty <= 0) {
        setCart((prev) => prev.filter((c) => c.variantId !== variantId));
        return;
      }
      const variant = dbRef.current.variants.find((v) => v.id === variantId);
      if (variant && qty > variant.stockQty) {
        pushToast(`Max available stock is ${variant.stockQty} item(s).`, 'warn');
        qty = variant.stockQty;
      }
      setCart((prev) => prev.map((c) => (c.variantId === variantId ? { ...c, qty } : c)));
    },
    [pushToast],
  );

  const removeFromCart = useCallback((variantId: string) => {
    setCart((prev) => prev.filter((c) => c.variantId !== variantId));
  }, []);

  const setItemDiscount = useCallback((variantId: string, disc: DiscountSpec | null) => {
    setCart((prev) => prev.map((c) => (c.variantId === variantId ? { ...c, discount: disc } : c)));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setCartDiscount(null);
    setSelectedCustomerId(null);
    setLoyaltyPointsToRedeem(0);
    setCartNote('');
  }, []);

  const holdCurrentSale = useCallback(
    async (label?: string) => {
      if (cart.length === 0) return;
      const cust = selectedCustomerId
        ? dbRef.current.customers.find((c) => c.id === selectedCustomerId)
        : undefined;
      const held: HeldSale = {
        id: makeId('hold'),
        label: label || cust?.name || `Held Basket #${dbRef.current.heldSales.length + 1}`,
        items: cart,
        cartDiscount,
        customerId: selectedCustomerId,
        loyaltyPointsToRedeem,
        note: cartNote,
        createdAt: new Date().toISOString(),
      };
      if (!await commitDb((prev) => ({ ...prev, heldSales: [held, ...prev.heldSales] }))) return;
      clearCart();
      pushToast(`Parked "${held.label}"`, 'info');
    },
    [cart, cartDiscount, selectedCustomerId, loyaltyPointsToRedeem, cartNote, commitDb, clearCart, pushToast],
  );

  const resumeHeldSale = useCallback(
    (heldId: string) => {
      const target = dbRef.current.heldSales.find((h) => h.id === heldId);
      if (!target) return;
      setCart(target.items);
      setCartDiscount(target.cartDiscount);
      setSelectedCustomerId(target.customerId);
      setLoyaltyPointsToRedeem(target.loyaltyPointsToRedeem);
      setCartNote(target.note);
      if (target.checkout) return;
      updateDb((prev) => ({
        ...prev,
        heldSales: prev.heldSales.filter((h) => h.id !== heldId),
      }));
      pushToast(`Resumed "${target.label}"`, 'ok');
    },
    [updateDb, pushToast],
  );

  const deleteHeldSale = useCallback(
    (heldId: string) => {
      updateDb((prev) => ({
        ...prev,
        heldSales: prev.heldSales.filter((h) => h.id !== heldId),
      }));
    },
    [updateDb],
  );

  // Persist the basket before the cashier can accept money. Never replay external payments.
  const beginCheckout = useCallback(async () => {
    if (isLocked || !cart.length || dbRef.current.heldSales.some(h => h.checkout)) return false;
    if (!activeShift) {
      pushToast('Open a shift in Reports before taking payment.', 'warn');
      return false;
    }
    if (entitlement.replacement || entitlement.grant?.status === 'retired') {
      pushToast(entitlement.message, 'warn');
      return false;
    }
    const total = calculateCartTotals(cart, dbRef.current.settings, cartDiscount, loyaltyPointsToRedeem);
    const draft: HeldSale = {
      id: makeId('checkout'), label: 'Payment in progress', createdAt: new Date().toISOString(),
      items: cart, cartDiscount, customerId: selectedCustomerId, loyaltyPointsToRedeem, note: cartNote,
      checkout: { storeId: activeStore.id, shiftId: activeShift.id, totalCents: total.grandTotalCents },
    };
    return commitDb(prev => ({ ...prev, heldSales: [draft, ...prev.heldSales] }));
  }, [isLocked, cart, activeShift, activeStore.id, entitlement, cartDiscount, loyaltyPointsToRedeem,
    selectedCustomerId, cartNote, commitDb, pushToast]);

  const cancelCheckout = useCallback(async () => {
    return commitDb(prev => ({ ...prev, heldSales: prev.heldSales.filter(h => !h.checkout) }));
  }, [commitDb]);

  // Complete Sale (atomic local ledger update + monotonic counter + outbox enqueue)
  const completeSale = useCallback(
    async ({ tenders, note }: CompleteSaleInput): Promise<Sale> => {
      if (cart.length === 0) {
        throw new Error('Cannot complete a sale with an empty cart.');
      }
      const snapshot = dbRef.current;
      const totals = calculateCartTotals(
        cart,
        snapshot.settings,
        cartDiscount,
        loyaltyPointsToRedeem,
      );
      if (isLocked || snapshot.settings.activeStoreId !== activeStore.id ||
          snapshot.settings.activeOperatorId !== activeOperator.id) {
        throw new Error('Check the active register and operator.');
      }
      const pending = snapshot.heldSales.find(h => h.checkout);
      if (!pending?.checkout || !activeShift || pending.checkout.shiftId !== activeShift.id ||
          pending.checkout.storeId !== activeStore.id || pending.checkout.totalCents !== totals.grandTotalCents ||
          pending.items !== cart || pending.customerId !== selectedCustomerId ||
          snapshot.sales.some(s => s.id === pending.id)) {
        throw new Error('Check the saved basket, shift and invoice history before retrying.');
      }
      validateCheckout(snapshot, cart, tenders, totals.grandTotalCents, selectedCustomerId,
        loyaltyPointsToRedeem, totals.loyaltyDiscountCents);
      const now = new Date().toISOString();
      const prevReceiptSeq =
        snapshot.counters?.receiptSeqByStore?.[activeStore.id] ??
        snapshot.sales.filter((s) => !s.storeId || s.storeId === activeStore.id).length;
      const nextReceiptSeq = prevReceiptSeq + 1;
      const receiptNo = generateReceiptNumber(nextReceiptSeq, new Date(), activeStore.receiptPrefix);
      if (!Number.isSafeInteger(nextReceiptSeq) || nextReceiptSeq < 1 ||
          snapshot.sales.some(s => s.receiptNo === receiptNo)) {
        throw new Error('Receipt number conflict. Check existing invoices before continuing.');
      }
      const customer = selectedCustomerId
        ? snapshot.customers.find((c) => c.id === selectedCustomerId)
        : undefined;
      const pointsEarned = customer
        ? calculateLoyaltyPointsEarned(totals.grandTotalCents, snapshot.settings.loyaltyPointsPerUnit)
        : 0;

      const netExclVatCents = Math.max(0, totals.grandTotalCents - totals.taxCents);
      const ssclCents = computeEffectiveSsclCents(
        netExclVatCents,
        snapshot.settings.ssclEnabled,
        snapshot.settings.ssclRateBps,
      );

      const sale: Sale = {
        receipt: snapshotReceipt(snapshot.settings, activeStore, now),
        id: pending.id,
        storeId: activeStore.id,
        storeName: activeStore.name,
        receiptNo,
        invoiceType: snapshot.settings.invoiceMode ?? 'TAX_INVOICE',
        status: 'COMPLETED',
        items: cart.map((it, idx) => ({
          variantId: it.variantId,
          styleId: it.styleId,
          productType: it.productType,
          brand: it.brand,
          styleName: it.styleName,
          colorway: it.colorway,
          euSize: it.euSize,
          ...(it.sizeLabel ? { sizeLabel: it.sizeLabel } : {}),
          width: it.width,
          sku: it.sku,
          qty: it.qty,
          returnedQty: 0,
          unitPriceCents: it.unitPriceCents,
          discountCents: totals.lines[idx].discountCents,
          taxCents: totals.lines[idx].taxCents,
          lineTotalCents: totals.lines[idx].lineTotalCents,
          taxRateBps: it.taxRateBps ?? snapshot.settings.defaultTaxRateBps,
          orderDiscountCents: totals.lines[idx].allocatedCartDiscountCents,
          unitCostCents: snapshot.styles.find(s => s.id === it.styleId)?.costPriceCents,
        })),
        subtotalCents: totals.subtotalCents,
        itemDiscountCents: totals.itemDiscountCents,
        cartDiscountCents: totals.cartDiscountCents,
        loyaltyDiscountCents: totals.loyaltyDiscountCents,
        taxCents: totals.taxCents,
        ssclCents,
        grandTotalCents: totals.grandTotalCents,
        tenders,
        customerId: customer?.id ?? null,
        customerName: customer?.name,
        customerPhone: customer?.phone,
        ...(customer?.tinNumber ? { buyerTin: customer.tinNumber } : {}),
        ...(customer?.address ? { buyerAddress: customer.address } : {}),
        loyaltyPointsEarned: pointsEarned,
        loyaltyPointsRedeemed: loyaltyPointsToRedeem,
        cashierId: activeOperator.id,
        cashierName: activeOperator.name,
        shiftId: activeShift?.id ?? null,
        note: note || cartNote || undefined,
        syncStatus: 'PENDING',
        createdAt: now,
      };

      if (!traceInvoice(sale, []).valid) throw new Error('Check basket prices, taxes and payments before saving.');

      const saved = await commitDb((prev) => {
        // Deduct variant stock for active branch + write ledger entries
        const qtyMap = new Map(cart.map((c) => [c.variantId, c.qty]));
        const variants = prev.variants.map((v) => {
          const dec = qtyMap.get(v.id);
          if (!dec) return v;
          return adjustVariantBranchStock(v, activeStore.id, -dec, prev.settings.activeStoreId, now);
        });

        const newMovements: StockMovement[] = cart.map((c) => ({
          id: makeId('mov'),
          variantId: c.variantId,
          styleId: c.styleId,
          storeId: activeStore.id,
          delta: -c.qty,
          reason: 'SALE',
          referenceId: receiptNo,
          operatorId: activeOperator.id,
          note: `Sold on ${receiptNo} (${activeStore.code})`,
          createdAt: now,
        }));

        // Track any wholesale/customer credit balance added by this sale
        const creditAddedCents = tenders
          .filter((t) => t.method === 'CREDIT')
          .reduce((sum, t) => sum + t.amountCents, 0);

        // Update customer loyalty, spend & credit balance
        const customers = customer
          ? prev.customers.map((c) =>
              c.id === customer.id
                ? {
                    ...c,
                    loyaltyPoints: Math.max(0, c.loyaltyPoints - loyaltyPointsToRedeem + pointsEarned),
                    visitCount: c.visitCount + 1,
                    lifetimeSpendCents: c.lifetimeSpendCents + totals.grandTotalCents,
                    creditBalanceCents: (c.creditBalanceCents ?? 0) + creditAddedCents,
                    updatedAt: now,
                  }
                : c,
            )
          : prev.customers;

        // Redeem any store credits used in split tenders
        const creditDeductions = new Map<string, number>();
        tenders.forEach((t) => {
          if (t.method === 'STORE_CREDIT' && t.creditNoteId) {
            creditDeductions.set(
              t.creditNoteId,
              (creditDeductions.get(t.creditNoteId) ?? 0) + t.amountCents,
            );
          }
        });
        const storeCredits = prev.storeCredits.map((cr) => {
          const used = creditDeductions.get(cr.id);
          if (!used) return cr;
          const nextRem = Math.max(0, cr.remainingCents - used);
          return {
            ...cr,
            remainingCents: nextRem,
            status: nextRem === 0 ? ('EXHAUSTED' as const) : ('ACTIVE' as const),
            redemptions: [
              ...cr.redemptions,
              {
                id: makeId('red'),
                saleId: sale.id,
                receiptNo: sale.receiptNo,
                amountCents: used,
                createdAt: now,
              },
            ],
            updatedAt: now,
          };
        });

        const outbox = appendOutbox(prev.syncOutbox, 'sales', 'SET', sale.id, {
          summary: `Sale ${sale.receiptNo} (${totals.totalPairs} item${totals.totalPairs === 1 ? '' : 's'})`,
          amountCents: sale.grandTotalCents,
        });

        const auditLogs = appendAudit(
          prev.auditLogs,
          activeOperator,
          'SALE_COMPLETED',
          `${sale.receiptNo} · ${formatMoney(sale.grandTotalCents, prev.settings.currencySymbol)} · ${tenders.map((t) => getTenderLabel(t.method)).join('+')}`,
          sale.id,
        );

        return {
          ...prev,
          counters: {
            receiptSeqByStore: {
              ...(prev.counters?.receiptSeqByStore ?? {}),
              [activeStore.id]: Math.max(prev.counters?.receiptSeqByStore?.[activeStore.id] ?? 0, nextReceiptSeq),
            },
            exchangeSeq: prev.counters?.exchangeSeq ?? prev.exchanges.length,
            poSeq: prev.counters?.poSeq ?? 100 + prev.purchaseOrders.length,
            transferSeq: prev.counters?.transferSeq ?? (prev.stockTransfers ?? []).length,
          },
          variants,
          movements: [...newMovements, ...prev.movements],
          sales: [sale, ...prev.sales],
          heldSales: prev.heldSales.filter(h => h.id !== pending.id),
          customers,
          storeCredits,
          syncOutbox: outbox,
          auditLogs,
        };
      });

      if (!saved) throw new Error('Sale not saved. Keep this window open. Retry saving without taking payment again.');
      clearCart();
      pushToast(`Completed ${receiptNo}`, 'ok');
      return sale;
    },
    [
      cart,
      cartDiscount,
      loyaltyPointsToRedeem,
      selectedCustomerId,
      activeOperator,
      activeStore,
      activeShift,
      cartNote,
      isLocked,
      commitDb,
      clearCart,
      pushToast,
    ],
  );

  const voidSale = useCallback(
    async (saleId: string, reason: string) => {
      const target = dbRef.current.sales.find((s) => s.id === saleId);
      if (!target || target.status === 'VOIDED') return false;
      const db = dbRef.current;
      if (isLocked || !reason.trim() || !activeShift || !db.shifts.some(s => s.id === activeShift.id && s.status === 'OPEN') ||
          db.exchanges.some(e => e.originalSaleId === target.id) || !traceInvoice(target, []).valid ||
          target.shiftId !== activeShift.id || target.status !== 'COMPLETED') {
        pushToast('Only untouched invoices in the open shift can be voided. Use a return instead.', 'warn');
        return false;
      }
      const account = target.tenders.reduce((n,t) => t.method === 'CREDIT' ? n + t.amountCents : n,0);
      const customer = db.customers.find(c => c.id === target.customerId);
      const unmatchedVoucher = db.storeCredits.some(v => {
        const redeemed = v.redemptions.filter(r => r.saleId === target.id).reduce((n,r) => n + r.amountCents,0);
        return redeemed && (v.remainingCents + redeemed > v.originalAmountCents ||
          !target.tenders.some(t => t.method === 'STORE_CREDIT' && t.creditNoteId === v.id));
      });
      if (unmatchedVoucher || (account && ((customer?.creditBalanceCents ?? 0) < account ||
          db.creditPayments?.some(p => p.customerId === target.customerId && p.createdAt >= target.createdAt))) ||
          target.tenders.some(t => t.method === 'STORE_CREDIT' && !db.storeCredits.some(c =>
            c.id === t.creditNoteId && c.status !== 'VOID' && c.redemptions.filter(r => r.saleId === target.id)
            .reduce((sum,r) => sum + r.amountCents,0) === target.tenders.reduce((sum,x) =>
              x.creditNoteId === c.id ? sum + x.amountCents : sum,0)))) {
        pushToast('Check account payments and vouchers. Use a return for a paid account.', 'error');
        return false;
      }
      if (target.items.some(line => !matchesStock(dbRef.current.variants.find(v => v.id === line.variantId), line))) {
        pushToast('Check the original stock records in Inventory before voiding.', 'error');
        return false;
      }
      const now = new Date().toISOString();

      const saved = await commitDb((prev) => {
        const sales = prev.sales.map((s) =>
          s.id === saleId ? { ...s, status: 'VOIDED' as const, syncStatus: 'PENDING' as const } : s,
        );
        const qtyMap = new Map<string, number>();
        target.items.forEach((it) => {
          const restorable = it.qty - (it.returnedQty ?? 0);
          if (restorable > 0) qtyMap.set(it.variantId, (qtyMap.get(it.variantId) ?? 0) + restorable);
        });
        const restoreStoreId = target.storeId || prev.settings.activeStoreId;
        const variants = prev.variants.map((v) => {
          const add = qtyMap.get(v.id);
          return add
            ? adjustVariantBranchStock(v, restoreStoreId, add, prev.settings.activeStoreId, now)
            : v;
        });
        const creditUsedCents = target.tenders
          .filter((t) => t.method === 'CREDIT')
          .reduce((sum, t) => sum + t.amountCents, 0);
        const customers = target.customerId
          ? prev.customers.map((c) =>
              c.id === target.customerId
                ? {
                    ...c,
                    creditBalanceCents: Math.max(0, (c.creditBalanceCents ?? 0) - creditUsedCents),
                    loyaltyPoints: Math.max(
                      0,
                      c.loyaltyPoints - (target.loyaltyPointsEarned ?? 0) + (target.loyaltyPointsRedeemed ?? 0),
                    ),
                    visitCount: Math.max(0, c.visitCount - 1),
                    lifetimeSpendCents: Math.max(0, c.lifetimeSpendCents - target.grandTotalCents),
                    updatedAt: now,
                  }
                : c,
            )
          : prev.customers;
        // Restore any store credit vouchers redeemed on this voided sale
        const storeCredits = prev.storeCredits.map((cr) => {
          const matchingRedemptions = cr.redemptions.filter((r) => r.saleId === target.id);
          if (matchingRedemptions.length === 0) return cr;
          const restoredCents = matchingRedemptions.reduce((sum, r) => sum + r.amountCents, 0);
          const nextRem = Math.min(cr.originalAmountCents, cr.remainingCents + restoredCents);
          return {
            ...cr,
            remainingCents: nextRem,
            status: nextRem > 0 && cr.status !== 'VOID' ? ('ACTIVE' as const) : cr.status,
            redemptions: cr.redemptions.filter((r) => r.saleId !== target.id),
            updatedAt: now,
          };
        });
        const newMovements: StockMovement[] = target.items
          .filter((it) => it.qty - (it.returnedQty ?? 0) > 0)
          .map((it) => ({
            id: makeId('mov'),
            variantId: it.variantId,
            styleId: it.styleId,
            storeId: restoreStoreId,
            delta: it.qty - (it.returnedQty ?? 0),
            reason: 'RETURN_RESTOCK',
            referenceId: target.receiptNo,
            operatorId: activeOperator.id,
            note: `Voided: ${reason}`,
            createdAt: now,
          }));
        return {
          ...prev,
          sales,
          variants,
          customers,
          storeCredits,
          movements: [...newMovements, ...prev.movements],
          syncOutbox: appendOutbox(prev.syncOutbox, 'sales', 'UPDATE', saleId, {
            summary: `Voided ${target.receiptNo}: ${reason}`,
            amountCents: -target.grandTotalCents,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'SALE_VOIDED',
            `Voided ${target.receiptNo} (${reason})`,
            saleId,
          ),
        };
      });
      if (!saved) return false;
      pushToast(`Voided ${target.receiptNo}`, 'warn');
      return true;
    },
    [activeShift, activeOperator, commitDb, pushToast, isLocked],
  );

  // Process Exchange / Size Swap / Return & Store Credit
  const processExchange = useCallback(
    async (input: ProcessExchangeInput): Promise<ExchangeRecord | null> => {
      const snapshot = dbRef.current;
      if (isLocked || !activeShift || !snapshot.shifts.some(s => s.id === activeShift.id && s.status === 'OPEN') ||
          snapshot.settings.activeStoreId !== activeStore.id || snapshot.settings.activeOperatorId !== activeOperator.id) {
        pushToast('Open a shift in Reports before processing returns.', 'warn');
        return null;
      }
      const sale = snapshot.sales.find((s) => s.id === input.originalSaleId);
      if (!sale || sale.status === 'VOIDED' || !input.returnedLines.length) {
        pushToast('Select a valid receipt and return items.', 'error');
        return null;
      }

      const now = new Date().toISOString();
      let prepared;
      try {
        prepared = prepareAdjustment(snapshot, sale, input.returnedLines, input.replacementLines);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Check the original invoice.', 'error');
        return null;
      }
      const { used: replacements, ...amounts } = prepared;
      const { returnedLines, replacementLines, netDeltaCents, creditOffsetCents, pointsDelta } = amounts;
      const returns = new Map(returnedLines.map(line => [line.variantId, line.qty]));
      const settlement = netDeltaCents + creditOffsetCents;
      const isSwap = replacementLines.length > 0;
      const shouldIssueCredit = input.issueStoreCredit && settlement < 0;
      if (input.creditOffsetCents !== creditOffsetCents || (input.issueStoreCredit && !shouldIssueCredit) ||
          (settlement && !shouldIssueCredit && !paymentMethod(input.settlementMethod, snapshot))) {
        pushToast('Check the account balance and select a valid settlement method.', 'warn');
        return null;
      }
      const exchangeId = makeId('ex');
      const nextExchangeSeq = Math.max(snapshot.counters?.exchangeSeq ?? 0, snapshot.exchanges.length) + 1;
      const exchangeNo = `EX-${String(nextExchangeSeq).padStart(4, '0')}`;

      if (!Number.isSafeInteger(nextExchangeSeq) || snapshot.exchanges.some(e => e.exchangeNo === exchangeNo)) {
        pushToast('Check the return number sequence before continuing.', 'error');
        return null;
      }
      let creditNote: StoreCreditNote | undefined;
      if (shouldIssueCredit) {
        creditNote = {
          id: makeId('cr'),
          code: generateCreditCode(),
          customerId: sale.customerId,
          customerName: sale.customerName,
          sourceExchangeId: exchangeId,
          originalAmountCents: Math.abs(settlement),
          remainingCents: Math.abs(settlement),
          status: 'ACTIVE',
          redemptions: [],
          createdAt: now,
          updatedAt: now,
        };
      }

      if (creditNote && snapshot.storeCredits.some(c => c.code === creditNote!.code)) {
        pushToast('Credit code already in use. Retry this return.', 'error');
        return null;
      }
      const exchangeStoreId = activeStore.id;
      const record: ExchangeRecord = {
        id: exchangeId,
        storeId: exchangeStoreId,
        exchangeNo,
        originalSaleId: sale.id,
        originalReceiptNo: sale.receiptNo,
        type: isSwap ? 'SIZE_SWAP' : shouldIssueCredit ? 'RETURN_CREDIT' : 'RETURN_REFUND',
        ...amounts,
        shiftId: activeShift.id,
        settlementMethod: shouldIssueCredit || !settlement ? undefined : input.settlementMethod,
        settlementReference: shouldIssueCredit || !settlement || input.settlementMethod === 'CASH'
          ? undefined : input.settlementReference?.trim() || undefined,
        issuedCreditNoteId: creditNote?.id,
        issuedCreditCode: creditNote?.code,
        operatorId: activeOperator.id,
        operatorName: activeOperator.name,
        note: input.note ?? '',
        createdAt: now,
      };

      const saved = await commitDb((prev) => {
        if (prev.sales.find(s => s.id === sale.id) !== sale || prev.exchanges !== snapshot.exchanges ||
            prev.customers !== snapshot.customers || prev.variants !== snapshot.variants) throw Error('Register changed');
        const retMap = new Map<string, number>();
        const newMovements: StockMovement[] = [];

        returnedLines.forEach((l) => {
          const variant = prev.variants.find((v) => v.id === l.variantId);
          if (l.restock) {
            retMap.set(l.variantId, (retMap.get(l.variantId) ?? 0) + l.qty);
          }
          newMovements.push({
            id: makeId('mov'),
            variantId: l.variantId,
            styleId: variant?.styleId ?? '',
            storeId: exchangeStoreId,
            delta: l.restock ? l.qty : 0,
            reason: l.restock ? 'RETURN_RESTOCK' : 'RETURN_DAMAGED',
            referenceId: exchangeNo,
            operatorId: activeOperator.id,
            note: `${l.reason}${l.restock ? '' : ' (quarantined)'}`,
            createdAt: now,
          });
        });

        replacementLines.forEach((l) => {
          const variant = prev.variants.find((v) => v.id === l.variantId);
          newMovements.push({
            id: makeId('mov'),
            variantId: l.variantId,
            styleId: variant?.styleId ?? '',
            storeId: exchangeStoreId,
            delta: -l.qty,
            reason: 'EXCHANGE_OUT',
            referenceId: exchangeNo,
            operatorId: activeOperator.id,
            note: `Swap replacement for ${sale.receiptNo}`,
            createdAt: now,
          });
        });

        const variants = prev.variants.map((v) => {
          const add = retMap.get(v.id) ?? 0;
          const sub = replacements.get(v.id) ?? 0;
          if (!add && !sub) return v;
          return adjustVariantBranchStock(v, exchangeStoreId, add - sub, prev.settings.activeStoreId, now);
        });

        const sales = prev.sales.map((s) => {
          if (s.id !== sale.id) return s;
          const items = s.items.map((it) => {
            const addedRet = returns.get(it.variantId) ?? 0;
            return addedRet
              ? { ...it, returnedQty: (it.returnedQty ?? 0) + addedRet }
              : it;
          });
          return {
            ...s,
            items,
            status: isSwap ? ('EXCHANGED' as const) : ('PARTIALLY_RETURNED' as const),
            syncStatus: 'PENDING' as const,
          };
        });

        return {
          ...prev,
          counters: {
            receiptSeqByStore: prev.counters?.receiptSeqByStore ?? {},
            exchangeSeq: Math.max(prev.counters?.exchangeSeq ?? 0, nextExchangeSeq),
            poSeq: prev.counters?.poSeq ?? 100 + prev.purchaseOrders.length,
            transferSeq: prev.counters?.transferSeq ?? (prev.stockTransfers ?? []).length,
          },
          variants,
          movements: [...newMovements, ...prev.movements],
          sales,
          customers: !sale.customerId ? prev.customers : prev.customers.map(c => c.id !== sale.customerId ? c : {
            ...c, creditBalanceCents: (c.creditBalanceCents ?? 0) - creditOffsetCents,
            lifetimeSpendCents: Math.max(0, c.lifetimeSpendCents + netDeltaCents),
            loyaltyPoints: Math.max(0, c.loyaltyPoints + pointsDelta), updatedAt: now,
          }),
          exchanges: [record, ...prev.exchanges],
          storeCredits: creditNote ? [creditNote, ...prev.storeCredits] : prev.storeCredits,
          syncOutbox: appendOutbox(prev.syncOutbox, 'exchanges', 'SET', record.id, {
            summary: `${exchangeNo} (${record.type.replace('_', ' ')}) for ${sale.receiptNo}`,
            amountCents: netDeltaCents,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            record.type,
            `${exchangeNo} on ${sale.receiptNo}${creditNote ? ` · Issued ${creditNote.code}` : ''}`,
            record.id,
          ),
        };
      });

      if (!saved) return null;
      pushToast(
        creditNote
          ? `Processed ${exchangeNo} · Credit ${creditNote.code}`
          : `Processed ${exchangeNo}`,
        'ok',
      );
      return record;
    },
    [activeShift, activeOperator, activeStore.id, commitDb, pushToast, isLocked],
  );

  // Inventory & Style CRUD
  const saveCatalogProduct = useCallback(async (input: ProductInput) => {
    let id = '';
    await writer.transact(prev => {
      const { style, snapshot } = saveProduct(prev, input, activeStore.id, activeOperator.id);
      id = style.id;
      return {
        ...snapshot,
        syncOutbox: appendOutbox(prev.syncOutbox, 'styles', 'SET', id, {
          summary: (input.editId ? 'Updated ' : 'Added ') + style.name,
        }),
        auditLogs: appendAudit(prev.auditLogs, activeOperator, input.editId ? 'STYLE_UPDATED' : 'STYLE_CREATED',
          style.styleCode + ' · ' + style.name, id),
      };
    });
    pushToast('Saved ' + input.name.trim(), 'ok');
    return id;
  }, [activeOperator, activeStore.id, writer, pushToast]);

  const toggleStyleActive = useCallback(
    async (styleId: string) => {
      const target = dbRef.current.styles.find((s) => s.id === styleId);
      if (!target) return;
      const nextActive = target.active === false;
      const saved = await commitDb((prev) => ({
        ...prev,
        styles: prev.styles.map((s) =>
          s.id === styleId ? { ...s, active: nextActive, updatedAt: new Date().toISOString() } : s,
        ),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          nextActive ? 'STYLE_RESTORED' : 'STYLE_ARCHIVED',
          `${target.brand} ${target.name}`,
          styleId,
        ),
      }));
      if (saved) pushToast(`${nextActive ? 'Restored' : 'Archived'} "${target.name}"`, 'info');
    },
    [activeOperator, commitDb, pushToast],
  );

  const adjustVariantStock = useCallback(
    async (expected: ShoeVariant, delta: number, reason: MovementReason, note: string) => {
      if (!Number.isSafeInteger(delta) || delta === 0) return false;
      const variantId = expected.id;
      const now = new Date().toISOString();
      const saved = await commitDb((prev) => {
        const target = prev.variants.find((v) => v.id === variantId);
        if (!target || target.stockQty !== expected.stockQty || activeStore.id !== prev.settings.activeStoreId ||
            !matchesStock(target, { ...expected, variantId })) throw new Error('Stock changed.');
        const nextQty = target.stockQty + delta;
        if (!Number.isSafeInteger(nextQty) || nextQty < 0) throw new Error('Invalid count.');
        const movement: StockMovement = {
          id: makeId('mov'),
          variantId,
          styleId: target.styleId,
          storeId: activeStore.id,
          delta,
          reason,
          referenceId: 'ADJ',
          operatorId: activeOperator.id,
          note: note || 'Manual count adjustment',
          createdAt: now,
        };
        return {
          ...prev,
          variants: prev.variants.map((v) =>
            v.id === variantId
              ? adjustVariantBranchStock(v, activeStore.id, delta, prev.settings.activeStoreId, now)
              : v,
          ),
          movements: [movement, ...prev.movements],
          syncOutbox: appendOutbox(prev.syncOutbox, 'stockAdjustments', 'SET', movement.id, {
            summary: `Stock ${delta >= 0 ? '+' : ''}${delta} on ${target.sku} (${activeStore.code})`,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'STOCK_ADJUSTED',
            `${target.sku} (${activeStore.code}): ${target.stockQty} → ${nextQty} (${note || reason})`,
            variantId,
          ),
        };
      });
      if (saved) pushToast('Stock updated & logged', 'ok');
      return saved;
    },
    [activeOperator, activeStore.id, activeStore.code, commitDb, pushToast],
  );

  const updateVariantReorder = useCallback(
    (variantId: string, reorderPoint: number) => {
      updateDb((prev) => ({
        ...prev,
        variants: prev.variants.map((v) =>
          v.id === variantId
            ? { ...v, reorderPoint: Math.max(0, reorderPoint), updatedAt: new Date().toISOString() }
            : v,
        ),
      }));
    },
    [updateDb],
  );

  // Customers
  const upsertCustomer = useCallback(
    (customer: Customer) => {
      const now = new Date().toISOString();
      updateDb((prev) => {
        const existing = prev.customers.find(c => c.id === customer.id);
        const exists = !!existing;
        // Editing contact details must not replace a more recent payment.
        if (existing) customer = {...customer, creditBalanceCents:existing.creditBalanceCents,
          loyaltyPoints:existing.loyaltyPoints,lifetimeSpendCents:existing.lifetimeSpendCents,visitCount:existing.visitCount};
        if (activeOperator.role !== 'manager') {
          customer = { ...customer, creditLimitCents: existing?.creditLimitCents };
        }
        const customers = exists
          ? prev.customers.map((c) => (c.id === customer.id ? { ...customer, updatedAt: now } : c))
          : [{ ...customer, createdAt: now, updatedAt: now }, ...prev.customers];
        return {
          ...prev,
          customers,
          syncOutbox: appendOutbox(prev.syncOutbox, 'customers', 'SET', customer.id, {
            summary: `${exists ? 'Updated' : 'Added'} customer ${customer.name}`,
          }),
        };
      });
      pushToast(`Saved customer "${customer.name}"`, 'ok');
    },
    [activeOperator, updateDb, pushToast],
  );

  const deleteCustomer = useCallback(
    (customerId: string) => {
      if (activeOperator.role !== 'manager') return;
      const target = dbRef.current.customers.find((c) => c.id === customerId);
      if (!target) return;
      const current = dbRef.current;
      if (target.creditBalanceCents || current.sales.some(s => s.customerId === customerId) ||
          current.creditPayments?.some(p => p.customerId === customerId) ||
          current.storeCredits.some(v => v.customerId === customerId) || current.heldSales.some(h => h.customerId === customerId)) {
        pushToast('Keep this customer for linked transactions and balances.', 'warn');
        return;
      }
      updateDb((prev) => ({
        ...prev,
        customers: prev.customers.filter((c) => c.id !== customerId),
        syncOutbox: appendOutbox(prev.syncOutbox, 'customers', 'DELETE', customerId, {
          summary: `Deleted customer ${target.name}`,
        }),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'CUSTOMER_DELETED',
          `Removed customer ${target.name}`,
          customerId,
        ),
      }));
      if (selectedCustomerId === customerId) setSelectedCustomerId(null);
      pushToast(`Removed customer "${target.name}"`, 'info');
    },
    [activeOperator, selectedCustomerId, updateDb, pushToast],
  );

  // Suppliers & POs
  const upsertSupplier = useCallback(
    (supplier: Supplier) => {
      updateDb((prev) => {
        const exists = prev.suppliers.some((s) => s.id === supplier.id);
        return {
          ...prev,
          suppliers: exists
            ? prev.suppliers.map((s) => (s.id === supplier.id ? supplier : s))
            : [supplier, ...prev.suppliers],
          syncOutbox: appendOutbox(prev.syncOutbox, 'suppliers', 'SET', supplier.id, {
            summary: `${exists ? 'Updated' : 'Added'} supplier ${supplier.name}`,
          }),
        };
      });
      pushToast(`Saved supplier "${supplier.name}"`, 'ok');
    },
    [updateDb, pushToast],
  );

  const deleteSupplier = useCallback(
    (supplierId: string) => {
      if (dbRef.current.purchaseOrders.some(p => p.supplierId === supplierId)) {
        pushToast('Keep this supplier for linked purchase orders and balances.', 'warn');
        return;
      }
      const target = dbRef.current.suppliers.find((s) => s.id === supplierId);
      if (!target) return;
      updateDb((prev) => ({
        ...prev,
        suppliers: prev.suppliers.filter((s) => s.id !== supplierId),
        syncOutbox: appendOutbox(prev.syncOutbox, 'suppliers', 'DELETE', supplierId, {
          summary: `Deleted supplier ${target.name}`,
        }),
      }));
      pushToast(`Removed supplier "${target.name}"`, 'info');
    },
    [updateDb, pushToast],
  );

  const createPurchaseOrder = useCallback(
    (poInput: Omit<PurchaseOrder, 'id' | 'poNumber' | 'createdAt' | 'updatedAt'>): PurchaseOrder => {
      const now = new Date().toISOString();
      const snapshot = dbRef.current;
      const nextPoSeq = Math.max(snapshot.counters?.poSeq ?? 100, 105 + snapshot.purchaseOrders.length) + 1;
      const po: PurchaseOrder = {
        ...poInput,
        tracksPayments: true,
        storeId: poInput.storeId ?? activeStore.id,
        id: makeId('po'),
        poNumber: `PO-${new Date().getFullYear()}-${String(nextPoSeq).padStart(3, '0')}`,
        createdAt: now,
        updatedAt: now,
      };
      updateDb((prev) => ({
        ...prev,
        counters: {
          receiptSeqByStore: prev.counters?.receiptSeqByStore ?? {},
          exchangeSeq: prev.counters?.exchangeSeq ?? prev.exchanges.length,
          poSeq: Math.max(prev.counters?.poSeq ?? 100, nextPoSeq),
          transferSeq: prev.counters?.transferSeq ?? (prev.stockTransfers ?? []).length,
        },
        purchaseOrders: [po, ...prev.purchaseOrders],
        syncOutbox: appendOutbox(prev.syncOutbox, 'purchaseOrders', 'SET', po.id, {
          summary: `Created ${po.poNumber} for ${po.supplierName}`,
          amountCents: po.totalCostCents,
        }),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'PO_CREATED',
          `${po.poNumber} · ${po.lines.reduce((s, l) => s + l.orderedQty, 0)} units`,
          po.id,
        ),
      }));
      pushToast(`Created ${po.poNumber}`, 'ok');
      return po;
    },
    [activeOperator, activeStore.id, updateDb, pushToast],
  );

  const updatePOStatus = useCallback(
    (poId: string, status: POStatus) => {
      updateDb((prev) => ({
        ...prev,
        purchaseOrders: prev.purchaseOrders.map((p) =>
          p.id === poId ? { ...p, status, updatedAt: new Date().toISOString() } : p,
        ),
      }));
      pushToast(`Purchase order updated to ${status}`, 'info');
    },
    [updateDb, pushToast],
  );

  const receivePOLines = useCallback(
    (poId: string, receivedMap: Record<string, number>, note = '') => {
      const current = dbRef.current;
      const order = current.purchaseOrders.find(p => p.id === poId);
      if (!order || order.lines.some(l => receivedMap[l.variantId] > 0 &&
          !matchesStock(current.variants.find(v => v.id === l.variantId), l))) {
        pushToast('Check purchase order items against Inventory before receiving.', 'error');
        return;
      }
      const now = new Date().toISOString();
      updateDb((prev) => {
        const po = prev.purchaseOrders.find((p) => p.id === poId);
        if (!po) return prev;
        let totalReceivedNow = 0;
        const deltaByVariant = new Map<string, number>();
        const movementsToAdd: StockMovement[] = [];

        const targetStoreId = po.storeId || prev.settings.activeStoreId;
        const updatedLines: PurchaseOrderLine[] = po.lines.map((line) => {
          const add = Math.max(0, Math.round(receivedMap[line.variantId] ?? 0));
          const maxCanReceive = Math.max(0, line.orderedQty - line.receivedQty);
          const actual = Math.min(add, maxCanReceive);
          if (actual > 0) {
            totalReceivedNow += actual;
            deltaByVariant.set(line.variantId, (deltaByVariant.get(line.variantId) ?? 0) + actual);
            movementsToAdd.push({
              id: makeId('mov'),
              variantId: line.variantId,
              styleId: line.styleId,
              storeId: targetStoreId,
              delta: actual,
              reason: 'PO_RECEIVE',
              referenceId: po.poNumber,
              operatorId: activeOperator.id,
              note: note || `Received on ${po.poNumber}`,
              createdAt: now,
            });
          }
          return { ...line, receivedQty: line.receivedQty + actual };
        });

        if (totalReceivedNow === 0) return prev;

        const allDone = updatedLines.every((l) => l.receivedQty >= l.orderedQty);
        const nextStatus: POStatus = allDone ? 'RECEIVED' : 'PARTIAL';

        const variants = prev.variants.map((v) => {
          const add = deltaByVariant.get(v.id);
          return add
            ? adjustVariantBranchStock(v, targetStoreId, add, prev.settings.activeStoreId, now)
            : v;
        });

        return {
          ...prev,
          variants,
          movements: [...movementsToAdd, ...prev.movements],
          purchaseOrders: prev.purchaseOrders.map((p) =>
            p.id === poId ? { ...p, lines: updatedLines, status: nextStatus, updatedAt: now } : p,
          ),
          syncOutbox: appendOutbox(prev.syncOutbox, 'purchaseOrders', 'UPDATE', poId, {
            summary: `Received ${totalReceivedNow} unit(s) on ${po.poNumber}`,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'PO_RECEIVED',
            `${po.poNumber}: +${totalReceivedNow} units (${nextStatus})`,
            poId,
          ),
        };
      });
      pushToast('Shipment received into stock ledger', 'ok');
    },
    [activeOperator, updateDb, pushToast],
  );

  // Shifts
  const openShift = useCallback(
    async (openingFloatCents: number) => {
      if (activeShift) return;
      if (!Number.isSafeInteger(openingFloatCents) || openingFloatCents < 0) {
        pushToast('Enter a valid opening float.', 'error');
        return;
      }
      const now = new Date().toISOString();
      const start = session.current;
      const license = await refreshLicense();
      if (!license.allowShift) {
        pushToast(license.message, 'warn');
        return;
      }
      if (isLocked || start !== session.current || dbRef.current.settings.activeStoreId !== activeStore.id ||
          dbRef.current.shifts.some(s => s.status === 'OPEN' && (!s.storeId || s.storeId === activeStore.id))) return;
      const shift: ShiftSession = {
        id: makeId('shift'),
        storeId: activeStore.id,
        storeName: activeStore.name,
        operatorId: activeOperator.id,
        operatorName: activeOperator.name,
        status: 'OPEN',
        openingFloatCents,
        adjustments: [],
        openedAt: now,
      };
      const saved = await commitDb((prev) => ({
        ...prev,
        shifts: [shift, ...prev.shifts],
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'SHIFT_OPENED',
          `Opening float ${formatMoney(openingFloatCents, prev.settings.currencySymbol)} (${activeStore.code})`,
          shift.id,
        ),
      }));
      if (!saved) return;
      pushToast(`Opened shift at ${activeStore.name}`, 'ok');
    },
    [activeShift, activeOperator, activeStore, isLocked, refreshLicense, commitDb, pushToast],
  );

  const addCashAdjustment = useCallback(
    async (type: 'CASH_IN' | 'CASH_OUT', amountCents: number, reason: string) => {
      if (!activeShift || !Number.isSafeInteger(amountCents) || amountCents <= 0) return false;
      const now = new Date().toISOString();
      const saved = await commitDb((prev) => ({
        ...prev,
        shifts: prev.shifts.map((s) =>
          s.id === activeShift.id
            ? {
                ...s,
                adjustments: [
                  ...s.adjustments,
                  {
                    id: makeId('cadj'),
                    type,
                    amountCents,
                    reason,
                    operatorName: activeOperator.name,
                    createdAt: now,
                  },
                ],
              }
            : s,
        ),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          type,
          `${formatMoney(amountCents, prev.settings.currencySymbol)} — ${reason}`,
          activeShift.id,
        ),
      }));
      if (!saved) return false;
      pushToast(`Recorded ${type === 'CASH_IN' ? 'cash in' : 'cash drop'}`, 'ok');
      return true;
    },
    [activeShift, activeOperator, commitDb, pushToast],
  );

  const closeShift = useCallback(
    async (closingCountedCents: number, denominations: Record<string, number>): Promise<ShiftSession | null> => {
      if (!activeShift) return null;
      if (!Number.isSafeInteger(closingCountedCents) || closingCountedCents < 0) {
        pushToast('Enter a valid cash count.', 'error');
        return null;
      }
      const expectedCashCents = expectedDrawer(activeShift, dbRef.current);
      const varianceCents = closingCountedCents - expectedCashCents;
      const now = new Date().toISOString();
      const closed: ShiftSession = {
        ...activeShift,
        status: 'CLOSED',
        closingCountedCents,
        expectedCashCents,
        varianceCents,
        denominations,
        closedAt: now,
      };
      const saved = await commitDb((prev) => ({
        ...prev,
        shifts: prev.shifts.map((s) => (s.id === activeShift.id ? closed : s)),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'SHIFT_CLOSED',
          `Counted ${formatMoney(closingCountedCents, prev.settings.currencySymbol)} · Expected ${formatMoney(expectedCashCents, prev.settings.currencySymbol)} · Variance ${formatMoney(varianceCents, prev.settings.currencySymbol)}`,
          closed.id,
        ),
      }));
      if (!saved) return null;
      pushToast('Shift closed & Z-report ready', 'ok');
      return closed;
    },
    [activeShift, activeOperator, commitDb, pushToast],
  );

  const lockCounter = useCallback(() => {
    session.current++;
    setToasts([]);
    setIsLocked(true);
  }, []);

  const unlockWithOperator = useCallback(async (id: string, pin: string) => {
    const settings = dbRef.current.settings;
    const op = settings.operators.find(o => o.id === id);
    if (onTrial() || !isLocked || !op || !canSignIn(op, settings)) throw new Error('Select an available staff account.');
    await checkStaffPin('login-' + id, [op.pin], pin);
    const upgraded = needsPinUpgrade(op.pin) ? await protectPin(pin) : op.pin;
    const ok = await commitDb(prev => {
      if (prev.settings.operators !== settings.operators) throw new Error('Staff changed.');
      return {
        ...prev,
        settings: {
          ...prev.settings, activeOperatorId: id, requirePinLogin: true,
          operators: prev.settings.operators.map(o => o.id === id ? { ...o, pin: upgraded } : o),
          updatedAt: new Date().toISOString(),
        },
        auditLogs: appendAudit(prev.auditLogs, op, 'OPERATOR_SIGN_IN', op.name + ' signed in', op.id),
      };
    });
    if (!ok) throw new Error('Sign-in was not saved. Check storage and retry.');
    setIsLocked(false);
    pushToast('Welcome, ' + op.name, 'ok');
  }, [isLocked, commitDb, pushToast]);

  const verifyManagerPin = useCallback(async (pin: string) => {
    const start = session.current;
    const settings = dbRef.current.settings;
    const managers = settings.operators.filter(op => op.role === 'manager' && canSignIn(op, settings));
    if (isLocked) throw new Error('Sign in first.');
    await checkStaffPin('approval', managers.map(op => op.pin), pin);
    if (session.current !== start || settings.operators !== dbRef.current.settings.operators) {
      throw new Error('Session changed. Try again.');
    }
  }, [isLocked]);

  const requireOwner = useCallback(() => {
    const settings = dbRef.current.settings;
    if (isLocked || activeOperator.role !== 'manager' || activeOperator.id !== settings.ownerOperatorId ||
        activeOperator.id !== settings.activeOperatorId) throw new Error('Owner sign-in required.');
    return settings;
  }, [activeOperator, isLocked]);

  const savePosting = useCallback(async (input: PostRequest, id: string) => {
    requireOwner();
    const start = session.current;
    if (entitlement.replacement || entitlement.grant?.status === 'retired') throw Error(entitlement.message);
    await writer.transact(prev => {
      if (start !== session.current) throw Error('Sign in again before saving.');
      return postBusiness(prev,input,activeOperator.id,activeStore.id,id,new Date().toISOString(),activeShift?.id);
    });
  }, [requireOwner,writer,activeOperator.id,activeStore.id,activeShift,entitlement]);

  const authorizeOwner = useCallback(async (pin: string) => {
    const settings = requireOwner();
    const start = session.current;
    await checkStaffPin('approval', [activeOperator.pin], pin);
    if (session.current !== start || dbRef.current.settings !== settings) throw new Error('Sign in again.');
    return settings;
  }, [requireOwner, activeOperator]);

  const upsertOperator = useCallback(async (input: OperatorAccount, pin: string, ownerPin: string) => {
    const start = session.current;
    const settings = await authorizeOwner(ownerPin);
    const secured = await prepareOperator(settings, input, pin);
    if (start !== session.current || settings !== dbRef.current.settings) throw new Error('Shop changed. Try again.');
    const exists = settings.operators.some(o => o.id === secured.id);
    const operators = exists
      ? settings.operators.map(o => o.id === secured.id ? secured : o)
      : [...settings.operators, secured];
    const saved = await commitDb(prev => ({
      ...prev,
      settings: { ...prev.settings, operators, updatedAt: new Date().toISOString() },
      auditLogs: appendAudit(prev.auditLogs, activeOperator, exists ? 'OPERATOR_UPDATED' : 'OPERATOR_CREATED',
        secured.name + ' (' + secured.role + ')', secured.id),
    }));
    if (!saved) throw new Error('Could not save staff changes. Please retry.');
    pushToast('Saved ' + secured.name, 'ok');
  }, [authorizeOwner, activeOperator, commitDb, pushToast]);

  const deleteOperator = useCallback(async (id: string, ownerPin: string) => {
    const settings = await authorizeOwner(ownerPin);
    const target = settings.operators.find(o => o.id === id);
    if (!target || id === settings.ownerOperatorId || id === settings.activeOperatorId) {
      throw new Error('The owner and signed-in account cannot be removed.');
    }
    const saved = await commitDb(prev => ({
      ...prev,
      settings: { ...prev.settings, operators: prev.settings.operators.filter(o => o.id !== id),
        updatedAt: new Date().toISOString() },
      auditLogs: appendAudit(prev.auditLogs, activeOperator, 'OPERATOR_DELETED', target.name, id),
    }));
    if (!saved) throw new Error('Could not remove this account. Please retry.');
    pushToast('Removed ' + target.name, 'info');
  }, [authorizeOwner, activeOperator, commitDb, pushToast]);

  const updateSettings = useCallback(
    (patch: Partial<StoreSettings>) => {
      const settings = requireOwner();
      const current = dbRef.current;
      if (patch.timezone !== undefined) {
        try { new Intl.DateTimeFormat('en', {timeZone:patch.timezone}); }
        catch { pushToast('Choose a valid time zone such as Asia/Colombo.', 'warn'); return false; }
      }
      if ((patch.currencyCode && patch.currencyCode !== settings.currencyCode ||
           patch.currencySymbol && patch.currencySymbol !== settings.currencySymbol) &&
          (current.sales.length || current.shifts.length || current.purchaseOrders.length || current.storeCredits.length ||
           current.creditPayments?.length || current.auditLogs.some(a => a.business) || current.heldSales.length || current.styles.length || current.customers.length)) {
        pushToast('Currency cannot change after shop records exist. This would relabel existing amounts.', 'warn');
        return false;
      }
      if ((cart.length || current.heldSales.length) &&
          (['taxMode','defaultTaxRateBps','loyaltyPointValueCents','ssclEnabled','ssclRateBps'] as const)
            .some(k => patch[k] !== undefined && patch[k] !== settings[k])) {
        pushToast('Finish or clear open and held baskets before changing pricing or tax settings.', 'warn');
        return false;
      }
      updateDb(prev => ({
        ...prev,
        settings: withLocalStaff({ ...prev.settings, ...patch, updatedAt: new Date().toISOString() }, prev.settings),
      }));
      pushToast('Store settings saved', 'ok');
      return true;
    },
    [requireOwner, updateDb, pushToast, cart.length],
  );

  const createStockTransfer = useCallback(
    (input: {
      fromStoreId: string;
      toStoreId: string;
      lines: StockTransferLine[];
      note: string;
    }): StockTransfer | null => {
      if (input.fromStoreId === input.toStoreId) {
        pushToast('Source and destination branches must be different.', 'warn');
        return null;
      }
      const validLines = input.lines;
      if (!validLines.length || validLines.some(l => !Number.isSafeInteger(l.qty) || l.qty <= 0) ||
          new Set(validLines.map(l => l.variantId)).size !== validLines.length) {
        pushToast('Use a positive whole quantity and one line per SKU.', 'warn');
        return null;
      }
      const snap = dbRef.current;
      const fromBranch = snap.settings.stores.find((s) => s.id === input.fromStoreId);
      const toBranch = snap.settings.stores.find((s) => s.id === input.toStoreId);
      if (!fromBranch || !toBranch) return null;

      const now = new Date().toISOString();
      for (const line of validLines) {
        const variant = snap.variants.find((v) => v.id === line.variantId);
        const available =
          variant?.branchStock?.[fromBranch.id] ??
          (fromBranch.id === snap.settings.activeStoreId ? variant?.stockQty ?? 0 : 0);
        if (!variant || !matchesStock(variant, line)) {
          pushToast('Check transfer items against Inventory first.', 'error');
          return null;
        }
        if (line.qty > available) {
          pushToast(
            `Insufficient stock at ${fromBranch.code} for ${line.sku} (available: ${available}).`,
            'warn',
          );
          return null;
        }
      }
      const nextTransferSeq =
        Math.max(snap.counters?.transferSeq ?? 0, (snap.stockTransfers ?? []).length) + 1;
      const transfer: StockTransfer = {
        id: makeId('trf'),
        transferNo: `TRF-${fromBranch.code}-${String(nextTransferSeq).padStart(4, '0')}`,
        fromStoreId: fromBranch.id,
        fromStoreName: fromBranch.name,
        toStoreId: toBranch.id,
        toStoreName: toBranch.name,
        status: 'DISPATCHED',
        lines: validLines,
        note: input.note.trim(),
        createdBy: activeOperator.name,
        createdAt: now,
      };

      updateDb((prev) => {
        const deductMap = new Map(validLines.map((l) => [l.variantId, l.qty]));
        const variants = prev.variants.map((v) => {
          const dec = deductMap.get(v.id);
          return dec
            ? adjustVariantBranchStock(v, fromBranch.id, -dec, prev.settings.activeStoreId, now)
            : v;
        });
        const moves: StockMovement[] = validLines.map((l) => ({
          id: makeId('mov'),
          variantId: l.variantId,
          styleId: l.styleId,
          storeId: fromBranch.id,
          delta: -l.qty,
          reason: 'TRANSFER_OUT',
          referenceId: transfer.transferNo,
          operatorId: activeOperator.id,
          note: `Dispatched to ${toBranch.code}${input.note ? ` · ${input.note}` : ''}`,
          createdAt: now,
        }));
        return {
          ...prev,
          counters: {
            receiptSeqByStore: prev.counters?.receiptSeqByStore ?? {},
            exchangeSeq: prev.counters?.exchangeSeq ?? prev.exchanges.length,
            poSeq: prev.counters?.poSeq ?? 100 + prev.purchaseOrders.length,
            transferSeq: Math.max(prev.counters?.transferSeq ?? 0, nextTransferSeq),
          },
          variants,
          movements: [...moves, ...prev.movements],
          stockTransfers: [transfer, ...(prev.stockTransfers ?? [])],
          syncOutbox: appendOutbox(prev.syncOutbox, 'stockTransfers', 'SET', transfer.id, {
            summary: `${transfer.transferNo}: ${fromBranch.code} → ${toBranch.code}`,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'TRANSFER_DISPATCHED',
            `${transfer.transferNo}: ${fromBranch.code} → ${toBranch.code} (${validLines.reduce((s, l) => s + l.qty, 0)} units)`,
            transfer.id,
          ),
        };
      });
      pushToast(`Dispatched ${transfer.transferNo} (${fromBranch.code} → ${toBranch.code})`, 'ok');
      return transfer;
    },
    [activeOperator, updateDb, pushToast],
  );

  const receiveStockTransfer = useCallback(
    (transferId: string) => {
      const target = (dbRef.current.stockTransfers ?? []).find((t) => t.id === transferId);
      if (!target || target.status !== 'DISPATCHED') return;
      if (target.lines.some(l => !matchesStock(dbRef.current.variants.find(v => v.id === l.variantId), l))) {
        pushToast('Check transfer items against Inventory first.', 'error');
        return;
      }
      const now = new Date().toISOString();
      updateDb((prev) => {
        const addMap = new Map(target.lines.map((l) => [l.variantId, l.qty]));
        const variants = prev.variants.map((v) => {
          const add = addMap.get(v.id);
          return add
            ? adjustVariantBranchStock(v, target.toStoreId, add, prev.settings.activeStoreId, now)
            : v;
        });
        const moves: StockMovement[] = target.lines.map((l) => ({
          id: makeId('mov'),
          variantId: l.variantId,
          styleId: l.styleId,
          storeId: target.toStoreId,
          delta: l.qty,
          reason: 'TRANSFER_IN',
          referenceId: target.transferNo,
          operatorId: activeOperator.id,
          note: `Received from ${target.fromStoreName}`,
          createdAt: now,
        }));
        return {
          ...prev,
          variants,
          movements: [...moves, ...prev.movements],
          stockTransfers: (prev.stockTransfers ?? []).map((t) =>
            t.id === transferId
              ? { ...t, status: 'RECEIVED' as const, receivedBy: activeOperator.name, receivedAt: now }
              : t,
          ),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'TRANSFER_RECEIVED',
            `Received ${target.transferNo} at ${target.toStoreName}`,
            transferId,
          ),
        };
      });
      pushToast(`Received ${target.transferNo} into ${target.toStoreName}`, 'ok');
    },
    [activeOperator, updateDb, pushToast],
  );

  const cancelStockTransfer = useCallback(
    (transferId: string) => {
      const target = (dbRef.current.stockTransfers ?? []).find((t) => t.id === transferId);
      if (!target || target.status !== 'DISPATCHED') return;
      if (target.lines.some(l => !matchesStock(dbRef.current.variants.find(v => v.id === l.variantId), l))) {
        pushToast('Check transfer items against Inventory first.', 'error');
        return;
      }
      const now = new Date().toISOString();
      updateDb((prev) => {
        const addMap = new Map(target.lines.map((l) => [l.variantId, l.qty]));
        const variants = prev.variants.map((v) => {
          const add = addMap.get(v.id);
          return add
            ? adjustVariantBranchStock(v, target.fromStoreId, add, prev.settings.activeStoreId, now)
            : v;
        });
        const restoreMoves: StockMovement[] = target.lines.map((l) => ({
          id: makeId('mov'),
          variantId: l.variantId,
          styleId: l.styleId,
          storeId: target.fromStoreId,
          delta: l.qty,
          reason: 'TRANSFER_IN',
          referenceId: target.transferNo,
          operatorId: activeOperator.id,
          note: `Cancelled transfer; returned to ${target.fromStoreName}`,
          createdAt: now,
        }));
        return {
          ...prev,
          variants,
          movements: [...restoreMoves, ...prev.movements],
          stockTransfers: (prev.stockTransfers ?? []).map((t) =>
            t.id === transferId ? { ...t, status: 'CANCELLED' as const } : t,
          ),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            'TRANSFER_CANCELLED',
            `Cancelled ${target.transferNo}; stock returned to ${target.fromStoreName}`,
            transferId,
          ),
        };
      });
      pushToast(`Cancelled ${target.transferNo}`, 'info');
    },
    [activeOperator, updateDb, pushToast],
  );

  const recordCreditPayment = useCallback(
    async (input: {
      customerId: string;
      amountCents: number;
      method: Exclude<TenderMethod, 'CREDIT' | 'STORE_CREDIT'>;
      reference?: string;
      note?: string;
    }): Promise<CreditPayment | null> => {
      if (!activeShift) {
        pushToast('Open a shift in Reports before taking payment.', 'warn');
        return null;
      }
      const cust = dbRef.current.customers.find((c) => c.id === input.customerId);
      if (isLocked || !paymentMethod(input.method,dbRef.current) ||
          !dbRef.current.shifts.some(s => s.id === activeShift.id && s.status === 'OPEN') ||
          !cust || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 ||
          input.amountCents > (cust.creditBalanceCents ?? 0)) {
        pushToast('Check the payment against the outstanding balance.', 'error');
        return null;
      }
      const now = new Date().toISOString();
      const payment: CreditPayment = {
        id: makeId('cpay'),
        customerId: cust.id,
        customerName: cust.name,
        amountCents: input.amountCents,
        method: input.method,
        ...(input.reference ? { reference: input.reference } : {}),
        note: input.note?.trim() || 'Credit balance payment',
        operatorName: activeOperator.name,
        storeId: activeStore.id,
        shiftId: activeShift?.id ?? null,
        createdAt: now,
      };
      const saved = await commitDb((prev) => ({
        ...prev,
        customers: prev.customers.map((c) =>
          c.id === cust.id
            ? {
                ...c,
                creditBalanceCents: Math.max(0, (c.creditBalanceCents ?? 0) - input.amountCents),
                updatedAt: now,
              }
            : c,
        ),
        creditPayments: [payment, ...(prev.creditPayments ?? [])],
        syncOutbox: appendOutbox(prev.syncOutbox, 'creditPayments', 'SET', payment.id, {
          summary: `Credit payment from ${cust.name} (${getTenderLabel(input.method)})`,
          amountCents: input.amountCents,
        }),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'CREDIT_PAYMENT',
          `${cust.name} paid ${formatMoney(input.amountCents, prev.settings.currencySymbol)} via ${getTenderLabel(input.method)}`,
          payment.id,
        ),
      }));
      if (!saved) return null;
      pushToast(`Recorded ${formatMoney(input.amountCents, dbRef.current.settings.currencySymbol)} from ${cust.name}`, 'ok');
      return payment;
    },
    [activeOperator, activeStore.id, activeShift, commitDb, pushToast, isLocked],
  );

  const switchStore = useCallback(
    (storeId: string) => {
      if (activeOperator.role === 'cashier' && activeOperator.assignedStoreId) return;
      const target = dbRef.current.settings.stores.find((s) => s.id === storeId && s.active);
      if (!target) return;
      updateDb((prev) => ({
        ...prev,
        variants: prev.variants.map((v) => ({
          ...v,
          stockQty: v.branchStock?.[target.id] ?? v.stockQty,
        })),
        settings: {
          ...prev.settings,
          activeStoreId: target.id,
          storeName: target.name,
          storeAddress: target.address,
          storePhone: target.phone,
          receiptFooter: target.receiptFooter || prev.settings.receiptFooter,
          updatedAt: new Date().toISOString(),
        },
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'BRANCH_SWITCHED',
          `Switched register to ${target.name} (${target.code})`,
          target.id,
        ),
      }));
      clearCart();
      pushToast(`Switched branch to ${target.name}`, 'info');
    },
    [activeOperator, clearCart, updateDb, pushToast],
  );

  const upsertStore = useCallback(
    (branch: StoreBranch) => {
      requireOwner();
      const now = new Date().toISOString();
      updateDb((prev) => {
        const exists = prev.settings.stores.some((s) => s.id === branch.id);
        const stores = exists
          ? prev.settings.stores.map((s) => (s.id === branch.id ? branch : s))
          : [...prev.settings.stores, branch];
        const isCurrent = prev.settings.activeStoreId === branch.id;
        return {
          ...prev,
          settings: {
            ...prev.settings,
            stores,
            ...(isCurrent
              ? {
                  storeName: branch.name,
                  storeAddress: branch.address,
                  storePhone: branch.phone,
                  receiptFooter: branch.receiptFooter || prev.settings.receiptFooter,
                }
              : {}),
            updatedAt: now,
          },
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            exists ? 'BRANCH_UPDATED' : 'BRANCH_CREATED',
            `${branch.name} (${branch.code})`,
            branch.id,
          ),
        };
      });
      pushToast(`Saved branch "${branch.name}"`, 'ok');
    },
    [activeOperator, requireOwner, updateDb, pushToast],
  );

  const deleteStore = useCallback(
    (storeId: string) => {
      const prevStores = requireOwner().stores;
      if (dbRef.current.auditLogs.some(a => a.business?.storeId === storeId) ||
          dbRef.current.purchaseOrders.some(po => po.storeId === storeId)) {
        pushToast('Keep this branch for posted entries and supplier balances.', 'warn');
        return;
      }
      if (dbRef.current.settings.operators.some(op => op.assignedStoreId === storeId)) {
        pushToast('Reassign staff before removing this branch.', 'warn');
        return;
      }
      if (prevStores.length <= 1) {
        pushToast('At least one active store branch is required.', 'warn');
        return;
      }
      const nextStores = prevStores.filter((s) => s.id !== storeId);
      const nextActive =
        dbRef.current.settings.activeStoreId === storeId ? nextStores[0] : activeStore;
      updateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          stores: nextStores,
          activeStoreId: nextActive.id,
          storeName: nextActive.name,
          storeAddress: nextActive.address,
          storePhone: nextActive.phone,
          receiptFooter: nextActive.receiptFooter || prev.settings.receiptFooter,
          updatedAt: new Date().toISOString(),
        },
      }));
      pushToast('Branch removed', 'info');
    },
    [activeStore, requireOwner, updateDb, pushToast],
  );

  const applySriLankaPreset = useCallback(() => updateSettings({
    countryCode: 'LK', timezone: 'Asia/Colombo', currencyCode: 'LKR', currencySymbol: 'Rs. ',
    taxLabel: 'VAT', taxMode: 'inclusive', invoiceMode: 'TAX_INVOICE', defaultTaxRateBps: 1800,
    ssclRateBps: 125, whatsappCountryCode: '94', loyaltyPointsPerUnit: 0.01, loyaltyPointValueCents: 100,
  }), [updateSettings]);

  // Single-counter pilot. Only verified whole-shop restores may replace the ledger.
  const backup: POSContextValue['backup'] = {
    status: backupStatus,
    configured: !!writer.current.protection,
    canReset: !!writer.current.protection?.resetVerifier,
    canUndo: !!writer.current.hasRollback,
    async activate(code, pin) {
      const start = session.current;
      const settings = await authorizeOwner(pin);
      const protection = await enroll(code, activeOperator.id, writer.current.protection?.shopId);
      if (start !== session.current || settings !== dbRef.current.settings) throw new Error('Sign in again.');
      await writer.transact(prev => auditRecovery(prev, 'RECOVERY_ENROLLED', 'Issued a new recovery key'),
        { protection });
    },
    async save(directory) {
      requireOwner();
      await automatic.run(directory);
    },
    async download() {
      const start = session.current;
      requireOwner();
      if (writer.unsaved) throw new Error('Wait for changes to finish saving.');
      const store = writer.current;
      const bytes = await seal(store);
      await inspect(bytes, store.protection!.key, store.protection!.shopId);
      if (session.current !== start) throw new Error('Sign in again.');
      return bytes;
    },
    async preview(file) {
      const start = session.current;
      requireOwner();
      if (writer.unsaved || cart.length) throw new Error('Save changes and hold the basket before restoring.');
      const store = writer.current;
      const { protection } = store;
      if (!protection) throw new Error('Set up recovery first.');
      const undo = file ? undefined : await readRollback();
      const bytes = file ?? undo?.bytes;
      if (!bytes) throw new Error('No rollback copy available.');
      const backup = await inspect(bytes, undo?.key ?? protection.key, protection.shopId);
      return { backup, approve: async pin => {
        await authorizeOwner(pin);
        const { next, rollback } = await prepareRestore(store, bytes, undo?.key);
        if (start !== session.current || writer.current !== store || writer.unsaved) {
          throw new Error('Register changed. Verify the file again.');
        }
        await writer.transact(() => next, { rollback });
        clearCart();
        lockCounter();
      } };
    },
    async resetOwner(code, pin) {
      if (!isLocked) throw new Error('Lock the counter first.');
      const store = writer.current;
      const { next, options } = await prepareOwnerReset(store, code, pin);
      if (writer.current !== store || writer.unsaved) throw new Error('Register changed. Retry recovery.');
      await writer.transact(() => next, options);
      lockCounter();
    },
  };

  const licenseShop = () => {
    requireOwner();
    if (!shop || !writer.current.protection?.resetVerifier || !issuer) {
      throw new Error('Configure the TEST issuer and owner recovery key first.');
    }
    return shop;
  };
  const licensing: POSContextValue['licensing'] = {
    managed: !!issuer, status: entitlement, shop,
    async request(pin) {
      const start = session.current;
      await authorizeOwner(pin);
      const id = licenseShop();
      const request = await requestLicense(id);
      if (session.current !== start || writer.current.protection?.shopId !== id) throw new Error('Sign in again.');
      return request;
    },
    async review(document) {
      const start = session.current;
      const { grant } = await inspectLicense(document, licenseShop());
      if (session.current !== start) throw new Error('Sign in again.');
      return grant;
    },
    async apply(document, pin) {
      const start = session.current;
      const store = writer.current;
      await authorizeOwner(pin);
      const { grant, change } = await inspectLicense(document, licenseShop());
      if (start !== session.current || store !== writer.current || writer.unsaved) {
        throw new Error('Register changed. Review the license again.');
      }
      if (grant.status === 'retired' && (cart.length || store.snapshot.shifts.some(s => s.status === 'OPEN') ||
          store.snapshot.heldSales.some(s => s.checkout))) throw new Error('Finish sales and close shifts before retiring this counter.');
      await writer.transact(prev => auditRecovery(prev, 'LICENSE_UPDATED',
        'Applied ' + grant.plan + ' subscription revision ' + grant.serial + ' (' + grant.status + ')'), { license: change });
      await refreshLicense();
    },
  };

  const release: POSContextValue['release'] = {
    blocked: updateBlock(writer.current, !!cart.length, writing) ||
      (backupStatus.busy ? 'Wait for backup verification.' :
        !backupStatus.folder ? 'Choose a backup folder first.' : ''),
    async apply(target, rollback, pin) {
      if (release.blocked || switching.current) throw new Error(release.blocked || 'Update in progress.');
      const store = writer.current;
      const start = session.current;
      switching.current = true;
      setMaintenance(true);
      try {
        await authorizeOwner(pin);
        const ready = async () => {
          const revision = await readRegisterRevision();
          if (start !== session.current || writer.current !== store || writer.unsaved || revision !== store.revision) {
            throw new Error('Register changed. Check the shop before retrying.');
          }
        };
        await ready();
        checkUpdateBackup(store, await automatic.run());
        await switchRelease(target, rollback, store.revision, store.protection!.shopId, ready);
      } catch (error) {
        switching.current = false;
        setMaintenance(false);
        throw error;
      }
    },
  };

  const value: POSContextValue = {
    licensing,
    release,
    writing,
    db,
    isOnline,
    activeOperator,
    activeStore,
    activeShift,
    lowStockVariants,
    lowStockStyleCount,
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
    setItemDiscount,
    clearCart,
    holdCurrentSale,
    resumeHeldSale,
    deleteHeldSale,
    beginCheckout,
    cancelCheckout,
    completeSale,
    voidSale,
    processExchange,
    saveCatalogProduct,
    toggleStyleActive,
    adjustVariantStock,
    updateVariantReorder,
    savePosting,
    upsertCustomer,
    deleteCustomer,
    upsertSupplier,
    deleteSupplier,
    createPurchaseOrder,
    updatePOStatus,
    receivePOLines,
    isLocked,
    lockCounter,
    unlockWithOperator,
    openShift,
    addCashAdjustment,
    closeShift,
    upsertOperator,
    deleteOperator,
    verifyManagerPin,
    updateSettings,
    switchStore,
    upsertStore,
    deleteStore,
    applySriLankaPreset,
    backup,
    createStockTransfer,
    receiveStockTransfer,
    cancelStockTransfer,
    recordCreditPayment,
    toasts,
    pushToast,
    dismissToast,
  };

  return (
    <POSContext.Provider value={value}>
      <div inert={writing} className="contents">{children}</div>
      {(maintenance || checkingBoot) && <div role="status" className="fixed inset-0 z-[101] grid place-items-center bg-white/95">
        <p className="p-6 font-medium">Verifying shop and app files. Keep this window open…</p>
      </div>}
      {writeState === 'saving' && (
        <div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/20">
          <span className="rounded-lg bg-white p-4 shadow">Saving to this register…</span>
        </div>
      )}
      {writeState === 'checking' && <div role="status" className="fixed inset-0 z-[100] grid place-items-center bg-white/70">Checking register…</div>}
      {writeState === 'unavailable' && <StorageNotice title="Register temporarily unavailable"
        message="Keep this window open. Your basket is still here. Retry when storage is available."
        retry={() => void writer.resume()} />}
      {writeState === 'retry' && <StorageNotice title="Changes are waiting to be saved"
        message="Keep this window open. Check available space and retry. Billing will resume once your changes are saved."
        retry={() => writer.retry()} />}
      {writeState === 'stale' && <StorageNotice title="Store changed in another window"
        message="This window stopped writing. Reopen the register and check existing invoices before taking payment."
        retry={() => window.location.reload()} />}
    </POSContext.Provider>
  );
}

export function usePOS(): POSContextValue {
  const ctx = useContext(POSContext);
  if (!ctx) throw new Error('usePOS must be used inside POSProvider');
  return ctx;
}
