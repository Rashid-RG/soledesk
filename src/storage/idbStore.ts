import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DocumentCounters, POSDatabaseSnapshot } from '../types/pos';
import {
  ALL_RETAIL_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_STORES,
  createSeedDatabase,
} from '../data/seedData';
import { hashPin, isHashedPin } from '../domain/pinCrypto';

const DB_NAME = 'soledesk-pos-db';
const DB_VERSION = 3;
const SNAPSHOT_KEY = 'active-snapshot';
export const CURRENT_SCHEMA_VERSION = 2;

const COLLECTION_STORES = [
  'styles',
  'variants',
  'movements',
  'sales',
  'heldSales',
  'exchanges',
  'storeCredits',
  'customers',
  'suppliers',
  'purchaseOrders',
  'stockTransfers',
  'creditPayments',
  'shifts',
  'auditLogs',
  'syncOutbox',
] as const;

type CollectionStoreName = (typeof COLLECTION_STORES)[number];

interface SoleDeskDB extends DBSchema {
  snapshots: {
    key: string;
    value: POSDatabaseSnapshot;
  };
  meta: {
    key: string;
    value: unknown;
  };
  styles: { key: string; value: POSDatabaseSnapshot['styles'][number] };
  variants: { key: string; value: POSDatabaseSnapshot['variants'][number] };
  movements: { key: string; value: POSDatabaseSnapshot['movements'][number] };
  sales: { key: string; value: POSDatabaseSnapshot['sales'][number] };
  heldSales: { key: string; value: POSDatabaseSnapshot['heldSales'][number] };
  exchanges: { key: string; value: POSDatabaseSnapshot['exchanges'][number] };
  storeCredits: { key: string; value: POSDatabaseSnapshot['storeCredits'][number] };
  customers: { key: string; value: POSDatabaseSnapshot['customers'][number] };
  suppliers: { key: string; value: POSDatabaseSnapshot['suppliers'][number] };
  purchaseOrders: { key: string; value: POSDatabaseSnapshot['purchaseOrders'][number] };
  stockTransfers: { key: string; value: NonNullable<POSDatabaseSnapshot['stockTransfers']>[number] };
  creditPayments: { key: string; value: NonNullable<POSDatabaseSnapshot['creditPayments']>[number] };
  shifts: { key: string; value: POSDatabaseSnapshot['shifts'][number] };
  auditLogs: { key: string; value: POSDatabaseSnapshot['auditLogs'][number] };
  syncOutbox: { key: string; value: POSDatabaseSnapshot['syncOutbox'][number] };
}

let dbPromise: Promise<IDBPDatabase<SoleDeskDB>> | null = null;

function getDB(): Promise<IDBPDatabase<SoleDeskDB>> {
  if (!dbPromise) {
    dbPromise = openDB<SoleDeskDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
        for (const name of COLLECTION_STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' });
          }
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Detects old v1 USD demo snapshots so returning browsers automatically upgrade to Sri Lanka LKR (Rs.).
 * Never wipes v2 stores, completed setups, or empty stores that intentionally chose USD.
 */
export function isLegacyUsdSeedSnapshot(raw: POSDatabaseSnapshot): boolean {
  const settings = raw?.settings;
  if (!settings) return true;
  if (settings.setupCompleted === true) return false;
  const isUsd = settings.currencyCode === 'USD' || settings.currencySymbol === '$';
  if (!isUsd) return false;
  const missingSriLankaConfig =
    !settings.countryCode ||
    !Array.isArray(settings.stores) ||
    settings.stores.length === 0 ||
    !settings.activeStoreId;
  const hasOnlyLegacySeedSales =
    Array.isArray(raw.sales) &&
    raw.sales.length > 0 &&
    raw.sales.every(
      (s) => s.id.startsWith('sale-seed-') || (typeof s.receiptNo === 'string' && s.receiptNo.startsWith('SD-')),
    );
  return missingSriLankaConfig || hasOnlyLegacySeedSales;
}

function extractTrailingInt(text: string | undefined): number {
  if (!text) return 0;
  const match = text.match(/(\d+)$/);
  return match ? Number.parseInt(match[1], 10) || 0 : 0;
}

function backfillCounters(
  raw: POSDatabaseSnapshot,
  activeStoreId: string,
): DocumentCounters {
  const existing = raw.counters;
  const receiptSeqByStore: Record<string, number> = { ...(existing?.receiptSeqByStore ?? {}) };

  const countByStore = new Map<string, number>();
  for (const s of raw.sales ?? []) {
    const sid = s.storeId || activeStoreId;
    countByStore.set(sid, (countByStore.get(sid) ?? 0) + 1);
    const parsed = extractTrailingInt(s.receiptNo);
    if (parsed > (receiptSeqByStore[sid] ?? 0)) {
      receiptSeqByStore[sid] = parsed;
    }
  }
  countByStore.forEach((cnt, sid) => {
    if (cnt > (receiptSeqByStore[sid] ?? 0)) {
      receiptSeqByStore[sid] = cnt;
    }
  });

  let exchangeSeq = Math.max(existing?.exchangeSeq ?? 0, (raw.exchanges ?? []).length);
  for (const ex of raw.exchanges ?? []) {
    exchangeSeq = Math.max(exchangeSeq, extractTrailingInt(ex.exchangeNo));
  }

  let poSeq = Math.max(existing?.poSeq ?? 0, 100 + (raw.purchaseOrders ?? []).length);
  for (const po of raw.purchaseOrders ?? []) {
    poSeq = Math.max(poSeq, extractTrailingInt(po.poNumber));
  }

  let transferSeq = Math.max(existing?.transferSeq ?? 0, (raw.stockTransfers ?? []).length);
  for (const tr of raw.stockTransfers ?? []) {
    transferSeq = Math.max(transferSeq, extractTrailingInt(tr.transferNo));
  }

  return {
    receiptSeqByStore,
    exchangeSeq,
    poSeq,
    transferSeq,
  };
}

/** Upgrades older snapshots seamlessly so multi-store, IRD Tax Invoice, SSCL, counters & hashed PINs always exist */
export function normalizeSnapshot(raw: POSDatabaseSnapshot): POSDatabaseSnapshot {
  const isLegacyVersion = (raw.schemaVersion ?? 1) < CURRENT_SCHEMA_VERSION;
  const settings = raw.settings;
  const stores =
    Array.isArray(settings.stores) && settings.stores.length > 0
      ? settings.stores.map((s) => ({
          ...s,
          tinNumber: s.tinNumber || (s.vatNumber ? s.vatNumber.split('-')[0] : '114567890'),
        }))
      : [
          {
            ...DEFAULT_STORES[0],
            name: settings.storeName || DEFAULT_STORES[0].name,
            address: settings.storeAddress || DEFAULT_STORES[0].address,
            phone: settings.storePhone || DEFAULT_STORES[0].phone,
            receiptFooter: settings.receiptFooter || DEFAULT_STORES[0].receiptFooter,
          },
          ...DEFAULT_STORES.slice(1),
        ];

  const activeStoreId = stores.some((s) => s.id === settings.activeStoreId)
    ? settings.activeStoreId
    : stores[0].id;

  const activeStore = stores.find((s) => s.id === activeStoreId) ?? stores[0];

  const rawOperators =
    Array.isArray(settings.operators) && settings.operators.length > 0
      ? settings.operators
      : DEFAULT_SETTINGS.operators;
  const operators = rawOperators.map((op) => ({
    ...op,
    pin: isHashedPin(op.pin) ? op.pin : hashPin(op.pin),
  }));
  const activeOperatorId = operators.some((o) => o.id === settings.activeOperatorId)
    ? settings.activeOperatorId
    : operators[0].id;

  const normalizedSettings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    companyName: settings.companyName || 'RS Nextward',
    countryCode: settings.countryCode || 'LK',
    timezone: settings.timezone || 'Asia/Colombo',
    currencyCode: settings.currencyCode || 'LKR',
    currencySymbol: settings.currencySymbol || 'Rs. ',
    taxLabel: settings.taxLabel || 'VAT',
    invoiceMode: settings.invoiceMode ?? 'TAX_INVOICE',
    showLogoOnReceipt: settings.showLogoOnReceipt ?? true,
    requirePinLogin: settings.requirePinLogin ?? true,
    lankaQrMerchantId: settings.lankaQrMerchantId || '10498271001',
    lankaQrMerchantName: settings.lankaQrMerchantName || activeStore.name,
    lankaQrBankCode: settings.lankaQrBankCode || '7010',
    lankaQrCity: settings.lankaQrCity || activeStore.city || 'Colombo',
    ssclEnabled: settings.ssclEnabled ?? false,
    ssclRateBps: typeof settings.ssclRateBps === 'number' ? settings.ssclRateBps : 125,
    whatsappCountryCode: settings.whatsappCountryCode || '94',
    stores,
    activeStoreId,
    storeName: activeStore.name,
    storeAddress: activeStore.address,
    storePhone: activeStore.phone,
    receiptFooter: activeStore.receiptFooter || settings.receiptFooter,
    operators,
    activeOperatorId,
    enabledCategories:
      Array.isArray(settings.enabledCategories) && settings.enabledCategories.length > 0
        ? settings.enabledCategories
        : [...ALL_RETAIL_CATEGORIES],
  };

  const normalizedStyles = (Array.isArray(raw.styles) ? raw.styles : []).map((style) => ({
    ...style,
    productType: style.productType ?? 'FOOTWEAR',
  }));

  const normalizedVariants = (Array.isArray(raw.variants) ? raw.variants : []).map((v, idx) => {
    const existingMap = v.branchStock && typeof v.branchStock === 'object' ? { ...v.branchStock } : null;
    if (existingMap) {
      stores.forEach((b) => {
        if (typeof existingMap[b.id] !== 'number' || !Number.isFinite(existingMap[b.id])) {
          existingMap[b.id] = b.id === activeStoreId ? Math.max(0, v.stockQty) : 0;
        }
      });
      return {
        ...v,
        branchStock: existingMap,
        stockQty: existingMap[activeStoreId] ?? v.stockQty,
      };
    }

    const branchStock: Record<string, number> = {};
    if (isLegacyVersion) {
      // One-time upgrade for legacy v1 single-store snapshots without branchStock
      stores.forEach((b, bIdx) => {
        if (b.id === activeStoreId || bIdx === 0) {
          branchStock[b.id] = Math.max(0, v.stockQty);
        } else if (bIdx === 1) {
          branchStock[b.id] = Math.max(0, Math.round(v.stockQty * 0.6) + (idx % 3 === 0 ? 1 : 0));
        } else {
          branchStock[b.id] = Math.max(0, Math.round(v.stockQty * 0.45) + (idx % 2 === 0 ? 1 : 0));
        }
      });
    } else {
      // Schema v2+: never invent phantom stock in other branches
      stores.forEach((b) => {
        branchStock[b.id] = b.id === activeStoreId ? Math.max(0, v.stockQty) : 0;
      });
    }
    return {
      ...v,
      branchStock,
      stockQty: branchStock[activeStoreId] ?? v.stockQty,
    };
  });

  const normalizedSales = Array.isArray(raw.sales) ? raw.sales : [];
  const normalizedExchanges = Array.isArray(raw.exchanges) ? raw.exchanges : [];
  const normalizedPOs = Array.isArray(raw.purchaseOrders) ? raw.purchaseOrders : [];
  const normalizedTransfers = Array.isArray(raw.stockTransfers) ? raw.stockTransfers : [];

  return {
    ...raw,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    counters: backfillCounters(raw, activeStoreId),
    settings: normalizedSettings,
    styles: normalizedStyles,
    variants: normalizedVariants,
    movements: Array.isArray(raw.movements) ? raw.movements : [],
    sales: normalizedSales,
    heldSales: Array.isArray(raw.heldSales) ? raw.heldSales : [],
    exchanges: normalizedExchanges,
    storeCredits: Array.isArray(raw.storeCredits) ? raw.storeCredits : [],
    customers: Array.isArray(raw.customers) ? raw.customers : [],
    suppliers: Array.isArray(raw.suppliers) ? raw.suppliers : [],
    purchaseOrders: normalizedPOs,
    stockTransfers: normalizedTransfers,
    creditPayments: Array.isArray(raw.creditPayments) ? raw.creditPayments : [],
    shifts: Array.isArray(raw.shifts) ? raw.shifts : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    syncOutbox: Array.isArray(raw.syncOutbox) ? raw.syncOutbox : [],
  };
}

async function readPerCollectionSnapshot(
  db: IDBPDatabase<SoleDeskDB>,
): Promise<POSDatabaseSnapshot | null> {
  const settings = (await db.get('meta', 'settings')) as POSDatabaseSnapshot['settings'] | undefined;
  if (!settings) return null;
  const schemaVersion = (await db.get('meta', 'schemaVersion')) as number | undefined;
  const counters = (await db.get('meta', 'counters')) as DocumentCounters | undefined;

  const [
    styles,
    variants,
    movements,
    sales,
    heldSales,
    exchanges,
    storeCredits,
    customers,
    suppliers,
    purchaseOrders,
    stockTransfers,
    creditPayments,
    shifts,
    auditLogs,
    syncOutbox,
  ] = await Promise.all([
    db.getAll('styles'),
    db.getAll('variants'),
    db.getAll('movements'),
    db.getAll('sales'),
    db.getAll('heldSales'),
    db.getAll('exchanges'),
    db.getAll('storeCredits'),
    db.getAll('customers'),
    db.getAll('suppliers'),
    db.getAll('purchaseOrders'),
    db.getAll('stockTransfers'),
    db.getAll('creditPayments'),
    db.getAll('shifts'),
    db.getAll('auditLogs'),
    db.getAll('syncOutbox'),
  ]);

  return {
    schemaVersion: schemaVersion ?? CURRENT_SCHEMA_VERSION,
    counters,
    settings,
    styles,
    variants,
    movements,
    sales,
    heldSales,
    exchanges,
    storeCredits,
    customers,
    suppliers,
    purchaseOrders,
    stockTransfers,
    creditPayments,
    shifts,
    auditLogs,
    syncOutbox,
  };
}

function getCollectionArray(
  snapshot: POSDatabaseSnapshot,
  name: CollectionStoreName,
): Array<{ id: string }> {
  const arr = snapshot[name];
  return Array.isArray(arr) ? arr : [];
}

/** Writes only collections whose array/object reference changed, inside one atomic IndexedDB transaction. */
export async function saveLocalSnapshotDiff(
  prev: POSDatabaseSnapshot | null,
  next: POSDatabaseSnapshot,
): Promise<SaveSnapshotResult> {
  try {
    const db = await getDB();
    const metaDirty =
      !prev ||
      prev.settings !== next.settings ||
      prev.counters !== next.counters ||
      prev.schemaVersion !== next.schemaVersion;

    const dirtyStores: CollectionStoreName[] = [];
    for (const name of COLLECTION_STORES) {
      if (!prev || prev[name] !== next[name]) {
        dirtyStores.push(name);
      }
    }

    if (!metaDirty && dirtyStores.length === 0) {
      return { ok: true };
    }

    const txStoreNames: Array<'meta' | CollectionStoreName> = metaDirty
      ? ['meta', ...dirtyStores]
      : dirtyStores;
    const tx = db.transaction(txStoreNames, 'readwrite');

    if (metaDirty) {
      const metaStore = tx.objectStore('meta');
      await metaStore.put(next.schemaVersion ?? CURRENT_SCHEMA_VERSION, 'schemaVersion');
      await metaStore.put(next.settings, 'settings');
      if (next.counters) {
        await metaStore.put(next.counters, 'counters');
      }
    }

    for (const name of dirtyStores) {
      const store = tx.objectStore(name);
      await store.clear();
      const rows = getCollectionArray(next, name);
      for (const row of rows) {
        await store.put(row as never);
      }
    }

    await tx.done;
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Failed to persist snapshot locally:', err);
    return { ok: false, error: message };
  }
}

export async function loadLocalSnapshot(): Promise<POSDatabaseSnapshot> {
  try {
    const db = await getDB();
    // Primary path: v3 per-collection stores
    const v3Snapshot = await readPerCollectionSnapshot(db);
    if (v3Snapshot && v3Snapshot.settings) {
      const normalized = normalizeSnapshot(v3Snapshot);
      // Sort descending where UI expects newest first
      normalized.sales.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      normalized.movements.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      normalized.auditLogs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      normalized.exchanges.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      normalized.shifts.sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
      normalized.syncOutbox.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return normalized;
    }

    // Legacy migration path: v2 single-blob snapshot
    const existing = await db.get('snapshots', SNAPSHOT_KEY);
    if (existing && existing.styles && existing.variants && existing.settings) {
      const next = isLegacyUsdSeedSnapshot(existing)
        ? createSeedDatabase()
        : normalizeSnapshot(existing);
      await saveLocalSnapshotDiff(null, next);
      return next;
    }

    const seed = createSeedDatabase();
    await saveLocalSnapshotDiff(null, seed);
    return seed;
  } catch (err) {
    console.error('Failed to open local IndexedDB:', err);
    return createSeedDatabase();
  }
}

export interface SaveSnapshotResult {
  ok: boolean;
  error?: string;
}

export async function saveLocalSnapshot(snapshot: POSDatabaseSnapshot): Promise<SaveSnapshotResult> {
  return saveLocalSnapshotDiff(null, snapshot);
}

export async function resetLocalSnapshot(): Promise<POSDatabaseSnapshot> {
  const seed = createSeedDatabase();
  const res = await saveLocalSnapshot(seed);
  if (!res.ok) {
    throw new Error(res.error || 'Could not reset local database.');
  }
  return seed;
}

export function exportSnapshotJson(snapshot: POSDatabaseSnapshot): string {
  return JSON.stringify(
    {
      app: 'SoleDesk',
      vendor: 'RS Nextward',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: snapshot,
    },
    null,
    2,
  );
}

export function parseImportedSnapshot(rawJson: string): POSDatabaseSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid SoleDesk backup file structure.');
  }
  const obj = parsed as Record<string, unknown>;
  const candidate = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
  if (
    !candidate.settings ||
    typeof candidate.settings !== 'object' ||
    !Array.isArray(candidate.styles) ||
    !Array.isArray(candidate.variants)
  ) {
    throw new Error('Invalid SoleDesk backup file structure.');
  }
  const hasInvalidVariant = candidate.variants.some(
    (v) => !v || typeof v !== 'object' || typeof (v as { id?: unknown }).id !== 'string',
  );
  if (hasInvalidVariant) {
    throw new Error('Backup contains malformed variant records.');
  }
  return normalizeSnapshot(candidate as unknown as POSDatabaseSnapshot);
}
