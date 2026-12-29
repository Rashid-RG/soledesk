import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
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
  computeExpectedShiftCash,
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
import {
  auth,
  ensureStoreProfile,
  pullCloudEntities,
  pushCustomerToCloud,
  pushDeletedEntityToCloud,
  pushEntityToCloud,
  pushFullSnapshotToCloud,
  pushOutboxMutationToCloud,
  pushSaleToCloud,
  signInWithGooglePopup,
  signOutGoogle,
  testConnection,
} from '../firebase/client';
import {
  mergeCloudEntitiesIntoSnapshot,
  type SyncCollectionName,
} from '../domain/syncMerge';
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
  returnedLines: ExchangeReturnLine[];
  replacementLines: ExchangeReplacementLine[];
  settlementMethod?: TenderMethod;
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
  pendingSyncCount: number;
  failedSyncCount: number;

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
  completeSale: (input: CompleteSaleInput) => Promise<Sale>;
  voidSale: (saleId: string, reason: string) => Promise<boolean>;
  processExchange: (input: ProcessExchangeInput) => Promise<ExchangeRecord | null>;

  // Catalog & Inventory
  upsertStyle: (style: ShoeStyle, variantsToUpsert: ShoeVariant[]) => void;
  toggleStyleActive: (styleId: string) => void;
  deleteStyle: (styleId: string) => void;
  adjustVariantStock: (variantId: string, delta: number, reason: MovementReason, note: string) => void;
  updateVariantReorder: (variantId: string, reorderPoint: number) => void;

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
  updateSettings: (patch: Partial<StoreSettings>) => void;
  switchStore: (storeId: string) => void;
  upsertStore: (branch: StoreBranch) => void;
  deleteStore: (storeId: string) => void;
  applySriLankaPreset: () => void;
  importBackupSnapshot: (snapshot: POSDatabaseSnapshot, ownerPin: string) => Promise<void>;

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

  // Cloud Sync
  cloudUser: User | null;
  authReady: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  signInCloud: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  drainSyncOutbox: () => Promise<void>;
  retryFailedSync: () => Promise<void>;
  pushFullBackupToCloud: () => Promise<void>;
  pullFromCloud: () => Promise<void>;

  // Toasts
  toasts: ToastMessage[];
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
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
  const [writer] = useState(() => new RegisterWriter(initial, snapshot => {
    dbRef.current = snapshot;
    setDb(snapshot);
  }, setWriteState));
  const writing = writeState !== 'ready';

  const isOnline = useOnlineStatus();

  // Active basket state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartDiscount, setCartDiscount] = useState<DiscountSpec | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(0);
  const [cartNote, setCartNote] = useState('');

  // Cloud auth & sync
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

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

  // Firebase Auth listener & startup connection check
  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, (u) => {
      setCloudUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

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

  const pendingSyncCount = useMemo(
    () => db.syncOutbox.filter((i) => i.status === 'PENDING' || i.status === 'SYNCING').length,
    [db.syncOutbox],
  );

  const failedSyncCount = useMemo(
    () => db.syncOutbox.filter((i) => i.status === 'FAILED').length,
    [db.syncOutbox],
  );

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
        id: makeId('sale'),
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
          taxRateBps: it.taxRateBps,
        })),
        subtotalCents: totals.subtotalCents,
        itemDiscountCents: totals.itemDiscountCents,
        cartDiscountCents: totals.cartDiscountCents,
        loyaltyDiscountCents: totals.loyaltyDiscountCents,
        taxCents: totals.taxCents,
        ...(ssclCents > 0 ? { ssclCents } : {}),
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
      const now = new Date().toISOString();

      const saved = await commitDb((prev) => {
        const sales = prev.sales.map((s) =>
          s.id === saleId ? { ...s, status: 'VOIDED' as const, syncStatus: 'PENDING' as const } : s,
        );
        const qtyMap = new Map<string, number>();
        target.items.forEach((it) => {
          const restorable = it.qty - it.returnedQty;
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
          .filter((it) => it.qty - it.returnedQty > 0)
          .map((it) => ({
            id: makeId('mov'),
            variantId: it.variantId,
            styleId: it.styleId,
            storeId: restoreStoreId,
            delta: it.qty - it.returnedQty,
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
    [activeOperator, commitDb, pushToast],
  );

  // Process Exchange / Size Swap / Return & Store Credit
  const processExchange = useCallback(
    async (input: ProcessExchangeInput): Promise<ExchangeRecord | null> => {
      const snapshot = dbRef.current;
      const sale = snapshot.sales.find((s) => s.id === input.originalSaleId);
      if (!sale || sale.status === 'VOIDED' || !input.returnedLines.length) {
        pushToast('Select a valid receipt and return items.', 'error');
        return null;
      }

      const now = new Date().toISOString();
      const returns = new Map<string, number>();
      for (const line of input.returnedLines) {
        const original = sale.items.find(item => item.variantId === line.variantId);
        const count = (returns.get(line.variantId) ?? 0) + line.qty;
        if (!original || !Number.isSafeInteger(line.qty) || line.qty <= 0 ||
            count > original.qty - original.returnedQty) {
          pushToast('Check the remaining return quantity on this receipt.', 'error');
          return null;
        }
        returns.set(line.variantId, count);
      }
      const replacements = new Map<string, number>();
      for (const line of input.replacementLines) {
        const item = snapshot.variants.find(v => v.id === line.variantId);
        const count = (replacements.get(line.variantId) ?? 0) + line.qty;
        if (!item || !Number.isSafeInteger(line.qty) || line.qty <= 0 ||
            count > (item.branchStock?.[activeStore.id] ?? item.stockQty)) {
          pushToast('Check available stock for the replacement items.', 'error');
          return null;
        }
        replacements.set(line.variantId, count);
      }

      const returnTotalCents = input.returnedLines.reduce(
        (sum, l) => sum + l.refundUnitCents * l.qty,
        0,
      );
      const replacementTotalCents = input.replacementLines.reduce(
        (sum, l) => sum + l.unitPriceCents * l.qty,
        0,
      );
      const netDeltaCents = replacementTotalCents - returnTotalCents;

      const isSwap = input.replacementLines.length > 0;
      const shouldIssueCredit = input.issueStoreCredit && netDeltaCents < 0;

      const exchangeId = makeId('ex');
      const nextExchangeSeq = Math.max(snapshot.counters?.exchangeSeq ?? 0, snapshot.exchanges.length) + 1;
      const exchangeNo = `EX-${String(nextExchangeSeq).padStart(4, '0')}`;

      let creditNote: StoreCreditNote | undefined;
      if (shouldIssueCredit) {
        creditNote = {
          id: makeId('cr'),
          code: generateCreditCode(),
          customerId: sale.customerId,
          customerName: sale.customerName,
          sourceExchangeId: exchangeId,
          originalAmountCents: Math.abs(netDeltaCents),
          remainingCents: Math.abs(netDeltaCents),
          status: 'ACTIVE',
          redemptions: [],
          createdAt: now,
          updatedAt: now,
        };
      }

      const exchangeStoreId = activeStore.id;
      const record: ExchangeRecord = {
        id: exchangeId,
        storeId: exchangeStoreId,
        exchangeNo,
        originalSaleId: sale.id,
        originalReceiptNo: sale.receiptNo,
        type: isSwap ? 'SIZE_SWAP' : shouldIssueCredit ? 'RETURN_CREDIT' : 'RETURN_REFUND',
        returnedLines: input.returnedLines,
        replacementLines: input.replacementLines,
        returnTotalCents,
        replacementTotalCents,
        netDeltaCents,
        settlementMethod: input.settlementMethod,
        issuedCreditNoteId: creditNote?.id,
        issuedCreditCode: creditNote?.code,
        operatorId: activeOperator.id,
        operatorName: activeOperator.name,
        note: input.note ?? '',
        createdAt: now,
      };

      const saved = await commitDb((prev) => {
        const retMap = new Map<string, number>();
        const newMovements: StockMovement[] = [];

        input.returnedLines.forEach((l) => {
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

        input.replacementLines.forEach((l) => {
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
              ? { ...it, returnedQty: Math.min(it.qty, it.returnedQty + addedRet) }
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
    [activeOperator, activeStore.id, commitDb, pushToast],
  );

  // Inventory & Style CRUD
  const upsertStyle = useCallback(
    (style: ShoeStyle, variantsToUpsert: ShoeVariant[]) => {
      const now = new Date().toISOString();
      updateDb((prev) => {
        const exists = prev.styles.some((s) => s.id === style.id);
        const styles = exists
          ? prev.styles.map((s) => (s.id === style.id ? { ...style, updatedAt: now } : s))
          : [{ ...style, updatedAt: now }, ...prev.styles];

        const variantMap = new Map(prev.variants.map((v) => [v.id, v]));
        const openingMovements: StockMovement[] = [];
        variantsToUpsert.forEach((v) => {
          const prior = variantMap.get(v.id);
          const normalizedBranchStock: Record<string, number> = { ...(v.branchStock ?? {}) };
          if (!v.branchStock) {
            for (const branch of prev.settings.stores) {
              normalizedBranchStock[branch.id] = branch.id === activeStore.id ? Math.max(0, v.stockQty) : 0;
            }
          } else {
            for (const branch of prev.settings.stores) {
              if (typeof normalizedBranchStock[branch.id] !== 'number') {
                normalizedBranchStock[branch.id] = branch.id === activeStore.id ? Math.max(0, v.stockQty) : 0;
              }
            }
          }
          if (!prior && v.stockQty > 0) {
            openingMovements.push({
              id: makeId('mov'),
              variantId: v.id,
              styleId: style.id,
              storeId: activeStore.id,
              delta: v.stockQty,
              reason: 'OPENING_STOCK',
              referenceId: style.styleCode,
              operatorId: activeOperator.id,
              note: `Initial variant stock (${activeStore.code})`,
              createdAt: now,
            });
          }
          variantMap.set(v.id, {
            ...v,
            branchStock: normalizedBranchStock,
            stockQty: normalizedBranchStock[prev.settings.activeStoreId] ?? v.stockQty,
            updatedAt: now,
          });
        });

        return {
          ...prev,
          styles,
          variants: Array.from(variantMap.values()),
          movements: [...openingMovements, ...prev.movements],
          syncOutbox: appendOutbox(prev.syncOutbox, 'styles', 'SET', style.id, {
            summary: `${exists ? 'Updated' : 'Added'} style ${style.name}`,
          }),
          auditLogs: appendAudit(
            prev.auditLogs,
            activeOperator,
            exists ? 'STYLE_UPDATED' : 'STYLE_CREATED',
            `${style.brand} ${style.name} (${variantsToUpsert.length} SKUs)`,
            style.id,
          ),
        };
      });
      pushToast(`Saved style "${style.name}"`, 'ok');
    },
    [activeOperator, activeStore.id, activeStore.code, updateDb, pushToast],
  );

  const toggleStyleActive = useCallback(
    (styleId: string) => {
      const target = dbRef.current.styles.find((s) => s.id === styleId);
      if (!target) return;
      const nextActive = target.active === false;
      updateDb((prev) => ({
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
      pushToast(`${nextActive ? 'Restored' : 'Archived'} "${target.name}"`, 'info');
    },
    [activeOperator, updateDb, pushToast],
  );

  const deleteStyle = useCallback(
    (styleId: string) => {
      const target = dbRef.current.styles.find((s) => s.id === styleId);
      if (!target) return;
      updateDb((prev) => ({
        ...prev,
        styles: prev.styles.filter((s) => s.id !== styleId),
        variants: prev.variants.filter((v) => v.styleId !== styleId),
        syncOutbox: appendOutbox(prev.syncOutbox, 'styles', 'DELETE', styleId, {
          summary: `Deleted style ${target.name}`,
        }),
        auditLogs: appendAudit(
          prev.auditLogs,
          activeOperator,
          'STYLE_DELETED',
          `Removed ${target.brand} ${target.name}`,
          styleId,
        ),
      }));
      pushToast(`Removed "${target.name}" from catalog`, 'info');
    },
    [activeOperator, updateDb, pushToast],
  );

  const adjustVariantStock = useCallback(
    (variantId: string, delta: number, reason: MovementReason, note: string) => {
      if (delta === 0) return;
      const now = new Date().toISOString();
      updateDb((prev) => {
        const target = prev.variants.find((v) => v.id === variantId);
        if (!target) return prev;
        const nextQty = Math.max(0, target.stockQty + delta);
        const appliedDelta = nextQty - target.stockQty;
        const movement: StockMovement = {
          id: makeId('mov'),
          variantId,
          styleId: target.styleId,
          storeId: activeStore.id,
          delta: appliedDelta,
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
              ? adjustVariantBranchStock(v, activeStore.id, appliedDelta, prev.settings.activeStoreId, now)
              : v,
          ),
          movements: [movement, ...prev.movements],
          syncOutbox: appendOutbox(prev.syncOutbox, 'stockAdjustments', 'SET', movement.id, {
            summary: `Stock ${appliedDelta >= 0 ? '+' : ''}${appliedDelta} on ${target.sku} (${activeStore.code})`,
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
      pushToast('Stock updated & logged', 'ok');
    },
    [activeOperator, activeStore.id, activeStore.code, updateDb, pushToast],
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
      const now = new Date().toISOString();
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
    [activeShift, activeOperator, activeStore, commitDb, pushToast],
  );

  const addCashAdjustment = useCallback(
    async (type: 'CASH_IN' | 'CASH_OUT', amountCents: number, reason: string) => {
      if (!activeShift || amountCents <= 0) return false;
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
      const salesInShift = dbRef.current.sales.filter((s) => s.shiftId === activeShift.id);
      const creditPaymentsInShift = (dbRef.current.creditPayments ?? []).filter(
        (p) => p.shiftId === activeShift.id,
      );
      const expectedCashCents = computeExpectedShiftCash(
        activeShift,
        salesInShift,
        creditPaymentsInShift,
      );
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
    if (!isLocked || !op || !canSignIn(op, settings)) throw new Error('Select an available staff account.');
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
      requireOwner();
      updateDb(prev => ({
        ...prev,
        settings: withLocalStaff({ ...prev.settings, ...patch, updatedAt: new Date().toISOString() }, prev.settings),
      }));
      pushToast('Store settings saved', 'ok');
    },
    [requireOwner, updateDb, pushToast],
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
      const validLines = input.lines.filter((l) => l.qty > 0);
      if (validLines.length === 0) {
        pushToast('Add at least one item to transfer.', 'warn');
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
        if (!variant || line.qty > available) {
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
      const cust = dbRef.current.customers.find((c) => c.id === input.customerId);
      if (!cust || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 ||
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
    [activeOperator, activeStore.id, activeShift, commitDb, pushToast],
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

  const applySriLankaPreset = useCallback(() => {
    requireOwner();
    updateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        countryCode: 'LK',
        timezone: 'Asia/Colombo',
        currencyCode: 'LKR',
        currencySymbol: 'Rs. ',
        taxLabel: 'VAT',
        taxMode: 'inclusive',
        invoiceMode: 'TAX_INVOICE',
        defaultTaxRateBps: 1800,
        ssclRateBps: 125,
        whatsappCountryCode: '94',
        loyaltyPointsPerUnit: 0.01,
        loyaltyPointValueCents: 100,
        updatedAt: new Date().toISOString(),
      },
    }));
    pushToast('Applied Sri Lanka preset (LKR Rs. · 18% VAT Tax Invoice · +94)', 'ok');
  }, [requireOwner, updateDb, pushToast]);

  const importBackupSnapshot = useCallback(
    async (snapshot: POSDatabaseSnapshot, ownerPin: string) => {
      const local = await authorizeOwner(ownerPin);
      const next = { ...snapshot, settings: withLocalStaff(snapshot.settings, local) };
      if (!await commitDb(() => next)) throw new Error('Restore failed. Check storage and retry.');
      clearCart();
      lockCounter();
    },
    [authorizeOwner, commitDb, clearCart, lockCounter],
  );

  // Cloud Sync Engine
  const signInCloud = useCallback(async () => {
    try {
      const u = await signInWithGooglePopup();
      await ensureStoreProfile(u, dbRef.current.settings);
      pushToast(`Connected cloud sync as ${u.email}`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Google Sign-In failed.', 'error');
    }
  }, [pushToast]);

  const signOutCloud = useCallback(async () => {
    await signOutGoogle();
    pushToast('Disconnected cloud sync (offline-local mode active)', 'info');
  }, [pushToast]);

  const drainOutboxItems = useCallback(
    async (explicitPending?: SyncOutboxItem[]) => {
      if (!cloudUser || !isOnline || isSyncing) return;
      const pending =
        explicitPending ?? dbRef.current.syncOutbox.filter((i) => i.status === 'PENDING');
      if (pending.length === 0) {
        try {
          await ensureStoreProfile(cloudUser, dbRef.current.settings);
          setLastSyncedAt(new Date().toISOString());
          pushToast('Everything is already synced', 'ok');
        } catch {
          pushToast('Sync check could not reach Firestore', 'warn');
        }
        return;
      }

      setIsSyncing(true);
      let syncedCount = 0;
      let failedCount = 0;
      try {
        await ensureStoreProfile(cloudUser, dbRef.current.settings);
        for (const item of [...pending].reverse()) {
          try {
            await pushOutboxMutationToCloud(cloudUser, item);
            const snap = dbRef.current;
            if (item.operation === 'DELETE') {
              const deleteMap: Record<string, SyncCollectionName> = {
                styles: 'styles',
                variants: 'variants',
                customers: 'customers',
                suppliers: 'suppliers',
                purchaseOrders: 'purchaseOrders',
                stockTransfers: 'stockTransfers',
              };
              const targetCol = deleteMap[item.collection];
              if (targetCol) {
                await pushDeletedEntityToCloud(cloudUser, targetCol, item.docId);
              }
            } else if (item.collection === 'sales') {
              const sale = snap.sales.find((s) => s.id === item.docId);
              if (sale) {
                await pushSaleToCloud(cloudUser, sale);
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'sales',
                  docId: sale.id,
                  payloadJson: JSON.stringify(sale),
                  deleted: false,
                  clientUpdatedAt: sale.createdAt,
                });
                if (snap.counters) {
                  await pushEntityToCloud(cloudUser, {
                    collectionName: 'meta',
                    docId: 'counters',
                    payloadJson: JSON.stringify(snap.counters),
                    deleted: false,
                    clientUpdatedAt: new Date().toISOString(),
                  });
                }
              }
            } else if (item.collection === 'customers') {
              const cust = snap.customers.find((c) => c.id === item.docId);
              if (cust) {
                await pushCustomerToCloud(cloudUser, cust);
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'customers',
                  docId: cust.id,
                  payloadJson: JSON.stringify(cust),
                  deleted: false,
                  clientUpdatedAt: cust.updatedAt,
                });
              }
            } else if (item.collection === 'styles') {
              const style = snap.styles.find((s) => s.id === item.docId);
              if (style) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'styles',
                  docId: style.id,
                  payloadJson: JSON.stringify(style),
                  deleted: false,
                  clientUpdatedAt: style.updatedAt,
                });
                const styleVariants = snap.variants.filter((v) => v.styleId === style.id);
                await Promise.all(
                  styleVariants.map((v) =>
                    pushEntityToCloud(cloudUser, {
                      collectionName: 'variants',
                      docId: v.id,
                      payloadJson: JSON.stringify(v),
                      deleted: false,
                      clientUpdatedAt: v.updatedAt,
                    }),
                  ),
                );
              }
            } else if (item.collection === 'exchanges') {
              const ex = snap.exchanges.find((e) => e.id === item.docId);
              if (ex) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'exchanges',
                  docId: ex.id,
                  payloadJson: JSON.stringify(ex),
                  deleted: false,
                  clientUpdatedAt: ex.createdAt,
                });
                if (ex.issuedCreditNoteId) {
                  const cn = snap.storeCredits.find((c) => c.id === ex.issuedCreditNoteId);
                  if (cn) {
                    await pushEntityToCloud(cloudUser, {
                      collectionName: 'storeCredits',
                      docId: cn.id,
                      payloadJson: JSON.stringify(cn),
                      deleted: false,
                      clientUpdatedAt: cn.updatedAt,
                    });
                  }
                }
              }
            } else if (item.collection === 'purchaseOrders') {
              const po = snap.purchaseOrders.find((p) => p.id === item.docId);
              if (po) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'purchaseOrders',
                  docId: po.id,
                  payloadJson: JSON.stringify(po),
                  deleted: false,
                  clientUpdatedAt: po.updatedAt,
                });
              }
            } else if (item.collection === 'stockTransfers') {
              const tr = (snap.stockTransfers ?? []).find((t) => t.id === item.docId);
              if (tr) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'stockTransfers',
                  docId: tr.id,
                  payloadJson: JSON.stringify(tr),
                  deleted: false,
                  clientUpdatedAt: tr.receivedAt || tr.createdAt,
                });
              }
            } else if (item.collection === 'creditPayments') {
              const cp = (snap.creditPayments ?? []).find((p) => p.id === item.docId);
              if (cp) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'creditPayments',
                  docId: cp.id,
                  payloadJson: JSON.stringify(cp),
                  deleted: false,
                  clientUpdatedAt: cp.createdAt,
                });
              }
            } else if (item.collection === 'stockAdjustments') {
              const mov = snap.movements.find((m) => m.id === item.docId);
              if (mov) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'movements',
                  docId: mov.id,
                  payloadJson: JSON.stringify(mov),
                  deleted: false,
                  clientUpdatedAt: mov.createdAt,
                });
                const v = snap.variants.find((vr) => vr.id === mov.variantId);
                if (v) {
                  await pushEntityToCloud(cloudUser, {
                    collectionName: 'variants',
                    docId: v.id,
                    payloadJson: JSON.stringify(v),
                    deleted: false,
                    clientUpdatedAt: v.updatedAt,
                  });
                }
              }
            } else if (item.collection === 'suppliers') {
              const sup = snap.suppliers.find((s) => s.id === item.docId);
              if (sup) {
                await pushEntityToCloud(cloudUser, {
                  collectionName: 'suppliers',
                  docId: sup.id,
                  payloadJson: JSON.stringify(sup),
                  deleted: false,
                  clientUpdatedAt: sup.createdAt,
                });
              }
            }

            syncedCount += 1;
            updateDb((prev) => ({
              ...prev,
              sales:
                item.collection === 'sales'
                  ? prev.sales.map((s) =>
                      s.id === item.docId ? { ...s, syncStatus: 'SYNCED' as const } : s,
                    )
                  : prev.sales,
              syncOutbox: prev.syncOutbox.map((m) =>
                m.id === item.id
                  ? { ...m, status: 'SYNCED' as const, lastError: undefined, updatedAt: new Date().toISOString() }
                  : m,
              ),
            }));
          } catch (err) {
            failedCount += 1;
            const msg = err instanceof Error ? err.message : 'Sync failed';
            updateDb((prev) => ({
              ...prev,
              syncOutbox: prev.syncOutbox.map((m) =>
                m.id === item.id
                  ? {
                      ...m,
                      status: 'FAILED' as const,
                      attempts: m.attempts + 1,
                      lastError: msg.slice(0, 180),
                      updatedAt: new Date().toISOString(),
                    }
                  : m,
              ),
            }));
          }
        }
        if (syncedCount > 0) {
          setLastSyncedAt(new Date().toISOString());
        }
        if (failedCount === 0) {
          pushToast(`Synced ${syncedCount} queued change(s) to cloud`, 'ok');
        } else if (syncedCount > 0) {
          pushToast(`Synced ${syncedCount} change(s); ${failedCount} failed and queued for retry.`, 'warn');
        } else {
          pushToast(`Cloud sync failed for ${failedCount} item(s). Check connection or permissions.`, 'error');
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Cloud sync interrupted', 'error');
      } finally {
        setIsSyncing(false);
      }
    },
    [cloudUser, isOnline, isSyncing, updateDb, pushToast],
  );

  const drainSyncOutbox = useCallback(async () => {
    await drainOutboxItems();
  }, [drainOutboxItems]);

  const retryFailedSync = useCallback(async () => {
    const now = new Date().toISOString();
    const toRetry = dbRef.current.syncOutbox
      .filter((m) => m.status === 'FAILED')
      .map((m) => ({ ...m, status: 'PENDING' as const, updatedAt: now }));
    if (toRetry.length === 0) return;
    updateDb((prev) => ({
      ...prev,
      syncOutbox: prev.syncOutbox.map((m) =>
        m.status === 'FAILED' ? { ...m, status: 'PENDING' as const, updatedAt: now } : m,
      ),
    }));
    await drainOutboxItems(toRetry);
  }, [updateDb, drainOutboxItems]);

  const pushFullBackupToCloud = useCallback(async () => {
    if (!cloudUser || !isOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      const { pushed, failed } = await pushFullSnapshotToCloud(cloudUser, dbRef.current);
      if (failed === 0) {
        setLastSyncedAt(new Date().toISOString());
        pushToast(`Full cloud backup complete (${pushed} records uploaded)`, 'ok');
      } else {
        pushToast(`Uploaded ${pushed} records; ${failed} failed.`, 'warn');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Full cloud backup failed', 'error');
    } finally {
      setIsSyncing(false);
    }
  }, [cloudUser, isOnline, isSyncing, pushToast]);

  const pullFromCloud = useCallback(async () => {
    if (!cloudUser || !isOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      const start = session.current;
      requireOwner();
      const envelopes = await pullCloudEntities(cloudUser);
      if (start !== session.current) return;
      if (envelopes.length === 0) {
        pushToast('No cloud backup records found yet for this account.', 'info');
        return;
      }
      const { merged, appliedCount } = mergeCloudEntitiesIntoSnapshot(dbRef.current, envelopes);
      if (!await commitDb(() => merged)) return;
      setLastSyncedAt(new Date().toISOString());
      pushToast(`Pulled & merged ${appliedCount} cloud record(s)`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not pull cloud records', 'error');
    } finally {
      setIsSyncing(false);
    }
  }, [cloudUser, isOnline, isSyncing, pushToast, commitDb, requireOwner]);

  // Automatically drain outbox when returning online while signed in
  useEffect(() => {
    if (!isLocked && !writing && isOnline && cloudUser && pendingSyncCount > 0 && !isSyncing) {
      const timer = setTimeout(() => {
        drainSyncOutbox();
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [isLocked, writing, isOnline, cloudUser, pendingSyncCount, isSyncing, drainSyncOutbox]);

  const value: POSContextValue = {
    writing,
    db,
    isOnline,
    activeOperator,
    activeStore,
    activeShift,
    lowStockVariants,
    lowStockStyleCount,
    pendingSyncCount,
    failedSyncCount,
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
    completeSale,
    voidSale,
    processExchange,
    upsertStyle,
    toggleStyleActive,
    deleteStyle,
    adjustVariantStock,
    updateVariantReorder,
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
    importBackupSnapshot,
    createStockTransfer,
    receiveStockTransfer,
    cancelStockTransfer,
    recordCreditPayment,
    cloudUser,
    authReady,
    isSyncing,
    lastSyncedAt,
    signInCloud,
    signOutCloud,
    drainSyncOutbox,
    retryFailedSync,
    pushFullBackupToCloud,
    pullFromCloud,
    toasts,
    pushToast,
    dismissToast,
  };

  return (
    <POSContext.Provider value={value}>
      <div inert={writing} className="contents">{children}</div>
      {writeState === 'saving' && (
        <div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/20">
          <span className="rounded-lg bg-white p-4 shadow">Saving to this register…</span>
        </div>
      )}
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
