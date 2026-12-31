import {newIdentity, type Identity, type Links} from './branchSync';
import { createDevice, type Device } from '../domain/license';
import versions from './versions.json';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DocumentCounters, POSDatabaseSnapshot } from '../types/pos';
import { ALL_RETAIL_CATEGORIES, registerDefaults, mainBranch } from '../data/shop';
import { hashPin, isHashedPin, matchesPin } from '../domain/pinCrypto';
import { resolveOwner, sharedSettings, withLocalStaff } from '../domain/staff';

const DB_NAME = 'soledesk-pos-db';
const DB_VERSION = versions.database;
const SNAPSHOT_KEY = 'active-snapshot';
export const CURRENT_SCHEMA_VERSION = versions.schema;

export const COLLECTION_STORES = [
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
      terminated() {
        dbPromise = null;
      },
      blocking(_old, _next, event) {
        (event.target as IDBDatabase).close();
        dbPromise = null;
      },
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
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

/**
 * Identifies likely legacy demo data for diagnostics only. Migration preserves these records.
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
  if ((raw.schemaVersion ?? 1) > CURRENT_SCHEMA_VERSION) throw new Error('Unsupported store version.');
  const settings = raw.settings;
  const stores = Array.isArray(settings.stores) && settings.stores.length
    ? settings.stores
    : [{
        ...mainBranch(settings.storeName || settings.shopName || 'Main branch', ''),
        id: settings.activeStoreId || 'store-main', address: settings.storeAddress || '',
        phone: settings.storePhone || '', receiptFooter: settings.receiptFooter || '',
      }];

  const activeStoreId = stores.some((s) => s.id === settings.activeStoreId)
    ? settings.activeStoreId
    : stores[0].id;

  const activeStore = stores.find((s) => s.id === activeStoreId) ?? stores[0];

  const rawOperators = settings.operators;
  if (!Array.isArray(rawOperators) || !rawOperators.length ||
      new Set(rawOperators.map(op => op.id)).size !== rawOperators.length ||
      rawOperators.some(op => !op.id || !op.pin || (!isHashedPin(op.pin) && !/^\d{4,8}$/.test(op.pin)))) {
    throw new Error('Missing or invalid staff accounts.');
  }
  const operators = rawOperators.map((op) => ({
    ...op,
    pin: isHashedPin(op.pin) ? op.pin : hashPin(op.pin),
  }));
  const activeOperatorId = operators.some((o) => o.id === settings.activeOperatorId)
    ? settings.activeOperatorId
    : operators[0].id;

  const normalizedSettings = {
    ...registerDefaults,
    ...settings,
    companyName: settings.companyName || 'RS Nextward',
    countryCode: settings.countryCode || 'LK',
    timezone: settings.timezone || 'Asia/Colombo',
    currencyCode: settings.currencyCode || 'LKR',
    currencySymbol: settings.currencySymbol || 'Rs. ',
    taxLabel: settings.taxLabel || 'VAT',
    invoiceMode: settings.invoiceMode ?? 'TAX_INVOICE',
    showLogoOnReceipt: settings.showLogoOnReceipt ?? true,
    requirePinLogin: true,
    ownerOperatorId: resolveOwner({ ...settings, operators })?.id ?? settings.ownerOperatorId,
    lankaQrMerchantId: settings.lankaQrMerchantId || '',
    lankaQrMerchantName: settings.lankaQrMerchantName || activeStore.name,
    lankaQrBankCode: settings.lankaQrBankCode || '',
    lankaQrCity: settings.lankaQrCity || activeStore.city || 'Colombo',
    ssclEnabled: settings.ssclEnabled ?? false,
    ssclRateBps: typeof settings.ssclRateBps === 'number' ? settings.ssclRateBps : 125,
    whatsappCountryCode: settings.whatsappCountryCode || '94',
    stores,
    activeStoreId,
    storeName: activeStore.name,
    storeAddress: activeStore.address,
    storePhone: activeStore.phone,
    receiptFooter: settings.receiptFooter ?? activeStore.receiptFooter ?? '',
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

  const normalizedVariants = (Array.isArray(raw.variants) ? raw.variants : []).map((v) => {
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
    // A legacy single-store quantity belongs only to the active branch.
    stores.forEach((b) => {
      branchStock[b.id] = b.id === activeStoreId ? Math.max(0, v.stockQty) : 0;
    });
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

// None of this device-specific metadata is part of a portable shop snapshot.
export interface Protection {
  checkedAt?: string;
  shopId: string;
  generation: string;
  ownerId: string;
  key: CryptoKey;
  resetVerifier: string | null;
}

export interface Rollback {
  key: CryptoKey;
  bytes: Uint8Array<ArrayBuffer>;
}

export async function branchIdentity() {
  const db=await getDB();
  const current=await db.get('meta','branch-identity') as Identity | undefined;
  if (current) return current;
  const identity=await newIdentity();
  await db.add('meta',identity,'branch-identity');
  return identity;
}

export async function readAutoUpdate() {
  return (await (await getDB()).get('meta','auto-update')) === true;
}

export async function pauseAutoUpdates() {
  await (await getDB()).put('meta',false,'auto-update');
}

export interface RecoveryWrite {
  autoUpdate?: boolean;
  restoredRevision?:number;
  links?: Links;
  license?: { publicKey: string; previous: number; serial: number; document: string; seen: number };
  protection?: Protection;
  rollback?: Rollback;
  resetLogin?: string;
}

export async function readRollback() {
  return (await getDB()).get('meta', 'rollback') as Promise<Rollback | undefined>;
}

export interface BackupFolder {
  directory: FileSystemDirectoryHandle;
  id: string;
  last?: { revision: number; verifiedAt: string; filename: string; slot: number; generation: string };
}

export async function readFolder() {
  return (await getDB()).get('meta', 'backup-folder') as Promise<BackupFolder | undefined>;
}

export async function saveFolder(folder: BackupFolder) {
  await (await getDB()).put('meta', folder, 'backup-folder');
}

export interface StoredRegister {
  links?: Links;
  snapshot: POSDatabaseSnapshot;
  revision: number;
  protection?: Protection;
  hasRollback?: boolean;
}

export class RegisterChangedError extends Error {
  constructor() {
    super('The store changed in another window. Reopen the register and check invoices before retrying.');
  }
}

function revisionOf(value: unknown): number {
  if (value === undefined) return 0; // Pre-revision v3 database
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 ||
      value === Number.MAX_SAFE_INTEGER) throw new Error('Invalid store revision.');
  return value;
}

/** The revision check and all writes share the same transaction, including across tabs. */
export async function commitSnapshot(
  previous: StoredRegister | null,
  snapshot: POSDatabaseSnapshot,
  recovery?: RecoveryWrite,
): Promise<StoredRegister> {
  const before = previous?.snapshot;
  const fullCheck = recovery && (!recovery.links || !previous);
  const dirty = COLLECTION_STORES.filter(name => fullCheck || !before || before[name] !== snapshot[name]);
  // A verified whole-register restore may replace the journal. Ordinary
  // commits may append corrections but cannot edit or drop prior entries.
  if (before && dirty.includes('auditLogs') && !recovery?.rollback) {
    const posted = new Map(before.auditLogs.filter(a =>
      a.approval || a.promotion || a.stoppedPromotionId || a.warranty || a.action === 'CUSTOMER_PROFILE' ||
      a.business || a.stockCount || a.delivery || a.action === 'BULK_EDIT'
    ).map(a => [a.id,a]));
    if (posted.size) {
      for (const row of snapshot.auditLogs) {
        const old = posted.get(row.id);
        if (!old) continue;
        if (old !== row && JSON.stringify(old) !== JSON.stringify(row)) throw Error('Posted entry changed.');
        posted.delete(row.id);
      }
      if (posted.size) throw Error('Posted entry missing.');
    }
  }
  if (recovery?.restoredRevision!==undefined && (previous || !recovery.links?.cloud?.pending || !recovery.protection))
    throw Error('Cloud restore requires an empty register.');
  const revision = revisionOf(previous?.revision ?? recovery?.restoredRevision) + 1;
  const db = await getDB();
  const tx = db.transaction(['meta', ...dirty, ...(recovery && !previous ? ['snapshots' as const] : [])],
    'readwrite', { durability: 'strict' });
  // Attach immediately: a failed request can also reject tx.done before the catch below.
  const done = tx.done;
  void done.catch(() => {});
  try {
    const meta = tx.objectStore('meta');
    const storedRevision = revisionOf(await meta.get('revision'));
    const hasSettings = (await meta.count('settings')) !== 0;
    if (storedRevision !== (previous?.revision ?? 0) || hasSettings !== !!previous) {
      throw new RegisterChangedError();
    }

    if (recovery && !previous) {
      if (await meta.count() || await tx.objectStore('snapshots').count()) throw new RegisterChangedError();
      for (const name of COLLECTION_STORES) {
        if (await tx.objectStore(name).count()) throw new RegisterChangedError();
      }
    }
    if (recovery?.links) {
      await meta.put(recovery.links,'branch-links');
      const saved=await meta.get('branch-links') as Links;
      if (JSON.stringify(saved.cloud)!==JSON.stringify(recovery.links.cloud) || saved.code!==recovery.links.code || saved.peers.length!==recovery.links.peers.length ||
          saved.peers.some((p,i)=>p.key.extractable || p.branch!==recovery.links!.peers[i].branch ||
            p.seen!==recovery.links!.peers[i].seen)) throw Error('Branch link verification failed.');
    }
    if (recovery?.autoUpdate !== undefined) {
      await meta.put(recovery.autoUpdate,'auto-update');
      if (await meta.get('auto-update')!==recovery.autoUpdate) throw Error('Update preference was not saved.');
    }
    if (recovery?.protection) await meta.put(recovery.protection, 'protection');
    if (!previous && recovery?.protection) await meta.put(true, 'replacement-profile');
    if (recovery?.license) {
      const change = recovery.license;
      const device = await meta.get('license-device') as Device | undefined;
      if (!device || device.publicKey !== change.publicKey || device.serial !== change.previous ||
          change.serial <= device.serial) throw new Error('License changed. Review the latest file.');
      await meta.put({ ...device, document: change.document, serial: change.serial,
        seen: Math.max(device.seen,change.seen) }, 'license-device');
      const installed = await meta.get('license-device') as Device;
      if (installed.document !== change.document || installed.serial !== change.serial) {
        throw new Error('License verification failed.');
      }
    }
    if (recovery?.rollback) await meta.put(recovery.rollback, 'rollback');
    if (recovery?.resetLogin) await meta.delete('pin-attempts:login-' + recovery.resetLogin);
    await meta.put(revision, 'revision');
    await meta.put(snapshot.schemaVersion ?? CURRENT_SCHEMA_VERSION, 'schemaVersion');
    if (before?.settings !== snapshot.settings) await meta.put(snapshot.settings, 'settings');
    if (snapshot.counters) await meta.put(snapshot.counters, 'counters');
    else await meta.delete('counters');

    for (const name of dirty) {
      const store = tx.objectStore(name);
      const oldRows = new Map<string, { id: string }>();
      for (const row of before?.[name] ?? []) oldRows.set(row.id, row);
      const ids = new Set<string>();
      for (const row of snapshot[name] ?? []) {
        if (typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
          throw new Error('Missing or duplicate record ID in ' + name);
        }
        ids.add(row.id);
        // Immutable snapshots let an ordinary sale append one invoice, even after years of sales.
        if (oldRows.get(row.id) !== row) await store.put(row as never);
        oldRows.delete(row.id);
      }
      for (const key of oldRows.keys()) await store.delete(key);
      // Read back inside this same transaction. Any mismatch still aborts every store.
      if (fullCheck) {
        const rows = await store.getAll();
        const expected = new Map((snapshot[name] ?? []).map(row => [row.id, JSON.stringify(row)]));
        if (rows.length !== expected.size || rows.some(row => expected.get(row.id) !== JSON.stringify(row))) {
          throw new Error('Recovery verification failed for ' + name);
        }
      }
    }
    if (recovery) {
      for (const field of ['settings', 'counters', 'schemaVersion'] as const) {
        if (JSON.stringify(await meta.get(field)) !== JSON.stringify(snapshot[field])) {
          throw new Error('Recovery metadata mismatch.');
        }
      }
      if (recovery.protection) {
        const saved = await meta.get('protection') as Protection;
        const expected = recovery.protection;
        if (saved.generation !== expected.generation || saved.shopId !== expected.shopId ||
          saved.checkedAt !== expected.checkedAt || saved.ownerId !== expected.ownerId || saved.resetVerifier !== expected.resetVerifier ||
          saved.key.algorithm.name !== 'AES-GCM' || saved.key.extractable) {
          throw new Error('Recovery key was not saved.');
        }
      }
      if (recovery.rollback) {
        const copy = await meta.get('rollback') as Rollback;
        const expected = recovery.rollback.bytes;
        if (copy.bytes.length !== expected.length || !expected.every((b, i) => b === copy.bytes[i])) {
          throw new Error('Rollback copy mismatch.');
        }
      }
    }
    await done;
    return { snapshot, revision, links:recovery?.links ?? previous?.links, protection: recovery?.protection ?? previous?.protection,
      hasRollback: !!(recovery?.rollback || previous?.hasRollback) };
  } catch (error) {
    // A synchronous error (e.g. DataCloneError) does not automatically abort prior requests.
    try { tx.abort(); } catch { /* already aborted */ }
    await done.catch(() => {});
    throw error;
  }
}

// A wake or back/forward-cache resume must not silently reopen an older register.
export async function readRegisterRevision() {
  const db = await getDB();
  const tx = db.transaction('meta');
  const [version, exists] = await Promise.all([tx.store.get('revision'), tx.store.count('settings'), tx.done]);
  if (!exists) throw new RegisterChangedError();
  return revisionOf(version);
}

export async function recordRevocation(code:string) {
  const db=await getDB();
  await db.put('meta',code,'revoked-register');
}

export async function loadLocalSnapshot(): Promise<StoredRegister | null> {
  const db = await getDB();
  const tx = db.transaction(['meta', 'snapshots', ...COLLECTION_STORES], 'readonly');
  const meta = tx.objectStore('meta');
  const [settings, version, counters, revision, metaCount, protection, rollbackCount, links, revoked, rows] = await Promise.all([
    meta.get('settings'), meta.get('schemaVersion'), meta.get('counters'), meta.get('revision'),
    meta.count(), meta.get('protection'), meta.count('rollback'), meta.get('branch-links'), meta.get('revoked-register'),
    Promise.all(COLLECTION_STORES.map(async name =>
      [name, await tx.objectStore(name).getAll()] as const)),
    tx.done,
  ]);

  if (!settings) {
    // Missing metadata must never reopen registration for a populated store.
    if (metaCount || rows.some(([, records]) => records.length)) {
      throw new Error('Store metadata missing.');
    }
    const legacy = await db.get('snapshots', SNAPSHOT_KEY);
    if (legacy === undefined && await db.count('snapshots')) throw new Error('Unknown snapshot.');
    if (legacy !== undefined && (!legacy?.settings || !Array.isArray(legacy.styles) ||
        !Array.isArray(legacy.variants) || !Array.isArray(legacy.sales))) {
      throw new Error('Incomplete previous store.');
    }
    // Keep the original legacy blob and migrate even USD stores without replacing their records.
    return legacy ? commitSnapshot(null, normalizeSnapshot(legacy)) : null;
  }

  const raw = {
    ...Object.fromEntries(rows), settings, counters, schemaVersion: version ?? CURRENT_SCHEMA_VERSION,
  } as POSDatabaseSnapshot;
  if (!raw.settings.operators?.length || !raw.settings.stores?.length) {
    throw new Error('Incomplete register settings.');
  }
  const snapshot = normalizeSnapshot(raw);
  snapshot.sales.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  snapshot.movements.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  snapshot.auditLogs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  snapshot.exchanges.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  snapshot.shifts.sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  snapshot.syncOutbox.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const device=links as Links | undefined;
  if (device?.cloud && revoked===device.code) device.cloud.retired=true;
  return { snapshot, links:device, revision: revisionOf(revision), protection: protection as Protection | undefined,
    hasRollback: !!rollbackCount };
}

export function exportSnapshotJson(snapshot: POSDatabaseSnapshot): string {
  return JSON.stringify(
    {
      app: 'SoleDesk',
      vendor: 'RS Nextward',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: { ...snapshot, settings: sharedSettings(snapshot.settings) },
    },
    null,
    2,
  );
}

export function parseImportedSnapshot(rawJson: string, local?: POSDatabaseSnapshot['settings']): POSDatabaseSnapshot {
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
  for (const name of COLLECTION_STORES) {
    const rows = candidate[name];
    if ((name === 'creditPayments' || name === 'stockTransfers') && rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error('Backup is missing the ' + name + ' collection.');
    const ids = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
        throw new Error('Backup contains missing or duplicate IDs in ' + name);
      }
      ids.add(row.id);
    }
  }
  const backup = candidate as unknown as POSDatabaseSnapshot;
  if (local) backup.settings = withLocalStaff(backup.settings, local);
  return normalizeSnapshot(backup);
}

// One local limit per sign-in account and one shared across all manager approval prompts.
// Keep it outside snapshots so reload, changing dialogs and restoring a backup cannot reset it.
let checkingPin = false;
export async function checkStaffPin(scope: string, candidates: string[], pin: string): Promise<void> {
  return checkLimited(scope, 'PIN', async () => {
    for (const candidate of candidates) if (await matchesPin(candidate, pin)) return true;
    return false;
  });
}

export async function checkLimited(scope: string, label: string, verify: () => Promise<boolean>): Promise<void> {
  if (checkingPin) throw new Error('A PIN check is already in progress.');
  checkingPin = true;
  const key = 'pin-attempts:' + scope;
  try {
    const db = await getDB();
    const state = await db.get('meta', key) as { count: number; until: number } | undefined;
    const now = Date.now();
    if (state && state.until > now) {
      throw new Error('Too many attempts. Try again in ' + Math.ceil((state.until - now) / 1000) + ' seconds.');
    }
    const count = (state && !state.until ? state.count : 0) + 1;
    // Reserve the attempt before asynchronous verification, even if the window closes.
    await db.put('meta', { count, until: count >= 5 ? now + 30_000 : 0 }, key);
    if (await verify()) {
      await db.delete('meta', key);
      return;
    }
    throw new Error(count >= 5 ? 'Too many attempts. Try again in 30 seconds.' :
      'Incorrect ' + label + '. ' + (5 - count) + ' attempts left.');
  } finally {
    checkingPin = false;
  }
}

// A device key and license belong to one profile. They never enter shop exports or backup undo.
export async function licenseDevice(managed: boolean, now = Date.now()): Promise<Device | undefined> {
  const db = await getDB();
  let proposed: Device | undefined;
  if (!await db.count('meta', 'license-device')) {
    if (await db.count('meta', 'license-enrolled')) throw new Error('Device key missing. Recover this counter.');
    if (!managed) return;
    proposed = await createDevice(!!await db.get('meta', 'replacement-profile'), now);
  }
  const tx = db.transaction('meta', 'readwrite', { durability: 'strict' });
  void tx.done.catch(() => {}); // A failed request can reject both the request and transaction.
  const existing = await tx.store.get('license-device') as Device | undefined;
  const device = existing ?? proposed;
  if (!device || !await tx.store.count('settings')) {
    await tx.done;
    throw new Error('Cannot verify this counter.');
  }
  if (!existing || now - device.seen >= 60000) {
    device.seen = now;
    await Promise.all([tx.store.put(device, 'license-device'),
      existing ? undefined : tx.store.put(true, 'license-enrolled'), tx.done]);
  } else await tx.done;
  return device;
}
