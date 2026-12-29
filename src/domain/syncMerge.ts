import { sharedSettings, withLocalStaff } from './staff';
import type {
  AuditLogEntry,
  CreditPayment,
  Customer,
  DocumentCounters,
  ExchangeRecord,
  HeldSale,
  POSDatabaseSnapshot,
  PurchaseOrder,
  Sale,
  ShiftSession,
  ShoeStyle,
  ShoeVariant,
  StockMovement,
  StockTransfer,
  StoreCreditNote,
  StoreSettings,
  Supplier,
} from '../types/pos';

export type SyncCollectionName =
  | 'meta'
  | 'settings'
  | 'styles'
  | 'variants'
  | 'sales'
  | 'heldSales'
  | 'exchanges'
  | 'storeCredits'
  | 'customers'
  | 'suppliers'
  | 'purchaseOrders'
  | 'stockTransfers'
  | 'creditPayments'
  | 'shifts'
  | 'movements'
  | 'auditLogs';

export interface CloudEntityEnvelope {
  collectionName: SyncCollectionName;
  docId: string;
  payloadJson: string;
  deleted: boolean;
  clientUpdatedAt: string;
}

const MAX_ENTITY_JSON_BYTES = 850_000;

export function sanitizeEntityId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'id';
}

export function buildEntityKey(collectionName: SyncCollectionName, docId: string): string {
  return `${collectionName}__${sanitizeEntityId(docId)}`.slice(0, 128);
}

function getRecordTimestamp(rec: { updatedAt?: string; createdAt?: string; openedAt?: string; closedAt?: string }): number {
  const iso = rec.updatedAt || rec.closedAt || rec.createdAt || rec.openedAt || '';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function mergeCounters(
  local: DocumentCounters | undefined,
  remote: DocumentCounters | undefined,
): DocumentCounters {
  const receiptSeqByStore: Record<string, number> = { ...(local?.receiptSeqByStore ?? {}) };
  for (const [storeId, seq] of Object.entries(remote?.receiptSeqByStore ?? {})) {
    receiptSeqByStore[storeId] = Math.max(receiptSeqByStore[storeId] ?? 0, Number(seq) || 0);
  }
  return {
    receiptSeqByStore,
    exchangeSeq: Math.max(local?.exchangeSeq ?? 0, remote?.exchangeSeq ?? 0),
    poSeq: Math.max(local?.poSeq ?? 0, remote?.poSeq ?? 0),
    transferSeq: Math.max(local?.transferSeq ?? 0, remote?.transferSeq ?? 0),
  };
}

function mergeMutableList<T extends { id: string; updatedAt?: string; createdAt?: string; closedAt?: string; openedAt?: string }>(
  localList: T[],
  remoteRecords: Map<string, { data: T | null; deleted: boolean; clientUpdatedAt: string }>,
): T[] {
  const merged = new Map<string, T>();
  for (const item of localList) {
    merged.set(item.id, item);
  }
  for (const [id, entry] of remoteRecords.entries()) {
    const localItem = merged.get(id);
    const remoteMs = Date.parse(entry.clientUpdatedAt) || (entry.data ? getRecordTimestamp(entry.data) : 0);
    const localMs = localItem ? getRecordTimestamp(localItem) : -1;

    if (entry.deleted) {
      if (remoteMs >= localMs) {
        merged.delete(id);
      }
      continue;
    }
    if (!entry.data) continue;
    if (!localItem || remoteMs >= localMs) {
      merged.set(id, entry.data);
    }
  }
  return Array.from(merged.values());
}

/**
 * Merges sales by union: never drops sales from another register, and never reverts a VOIDED sale.
 */
function mergeSalesList(
  localSales: Sale[],
  remoteRecords: Map<string, { data: Sale | null; deleted: boolean; clientUpdatedAt: string }>,
): Sale[] {
  const merged = new Map<string, Sale>();
  for (const s of localSales) {
    merged.set(s.id, s);
  }
  for (const [id, entry] of remoteRecords.entries()) {
    if (entry.deleted || !entry.data) continue;
    const local = merged.get(id);
    if (!local) {
      merged.set(id, entry.data);
      continue;
    }
    // VOIDED is terminal — never revert
    if (local.status === 'VOIDED') {
      continue;
    }
    if (entry.data.status === 'VOIDED') {
      merged.set(id, { ...entry.data, syncStatus: 'SYNCED' });
      continue;
    }
    // Otherwise merge returnedQty monotonically per line
    const remoteRetMap = new Map(entry.data.items.map((it) => [it.variantId, it.returnedQty]));
    const items = local.items.map((it) => ({
      ...it,
      returnedQty: Math.max(it.returnedQty, remoteRetMap.get(it.variantId) ?? 0),
    }));
    const anyReturned = items.some((it) => it.returnedQty > 0);
    const nextStatus =
      entry.data.status === 'EXCHANGED' || local.status === 'EXCHANGED'
        ? 'EXCHANGED'
        : anyReturned
          ? 'PARTIALLY_RETURNED'
          : local.status;
    merged.set(id, { ...local, items, status: nextStatus, syncStatus: 'SYNCED' });
  }
  return Array.from(merged.values()).sort(
    (a, b) => getRecordTimestamp(b) - getRecordTimestamp(a),
  );
}

/**
 * Merges variants preserving per-branch stock maps; recomputes stockQty mirror for activeStoreId.
 */
function mergeVariantsList(
  localVariants: ShoeVariant[],
  remoteRecords: Map<string, { data: ShoeVariant | null; deleted: boolean; clientUpdatedAt: string }>,
  activeStoreId: string,
): ShoeVariant[] {
  const merged = new Map<string, ShoeVariant>();
  for (const v of localVariants) {
    merged.set(v.id, v);
  }
  for (const [id, entry] of remoteRecords.entries()) {
    const local = merged.get(id);
    const remoteMs = Date.parse(entry.clientUpdatedAt) || (entry.data ? getRecordTimestamp(entry.data) : 0);
    const localMs = local ? getRecordTimestamp(local) : -1;

    if (entry.deleted) {
      if (remoteMs >= localMs) merged.delete(id);
      continue;
    }
    if (!entry.data) continue;
    if (!local) {
      const branchStock = entry.data.branchStock ?? { [activeStoreId]: entry.data.stockQty };
      merged.set(id, {
        ...entry.data,
        branchStock,
        stockQty: branchStock[activeStoreId] ?? entry.data.stockQty,
      });
      continue;
    }
    const winner = remoteMs >= localMs ? entry.data : local;
    const loser = remoteMs >= localMs ? local : entry.data;
    const combinedBranchStock: Record<string, number> = {
      ...(loser.branchStock ?? {}),
      ...(winner.branchStock ?? {}),
    };
    merged.set(id, {
      ...winner,
      branchStock: combinedBranchStock,
      stockQty: combinedBranchStock[activeStoreId] ?? winner.stockQty,
    });
  }
  return Array.from(merged.values());
}

function mergeAppendOnlyList<T extends { id: string; createdAt?: string }>(
  localList: T[],
  remoteRecords: Map<string, { data: T | null; deleted: boolean; clientUpdatedAt: string }>,
): T[] {
  const merged = new Map<string, T>();
  for (const item of localList) merged.set(item.id, item);
  for (const [id, entry] of remoteRecords.entries()) {
    if (entry.deleted || !entry.data) continue;
    if (!merged.has(id)) {
      merged.set(id, entry.data);
    }
  }
  return Array.from(merged.values()).sort(
    (a, b) => getRecordTimestamp(b) - getRecordTimestamp(a),
  );
}

export function extractSyncEntities(snapshot: POSDatabaseSnapshot): CloudEntityEnvelope[] {
  const envelopes: CloudEntityEnvelope[] = [];
  const push = (collectionName: SyncCollectionName, docId: string, data: unknown, clientUpdatedAt: string) => {
    const payloadJson = JSON.stringify(data);
    if (payloadJson.length > MAX_ENTITY_JSON_BYTES) {
      return;
    }
    envelopes.push({
      collectionName,
      docId: sanitizeEntityId(docId),
      payloadJson,
      deleted: false,
      clientUpdatedAt: clientUpdatedAt || new Date().toISOString(),
    });
  };

  if (snapshot.counters) {
    push('meta', 'counters', snapshot.counters, snapshot.settings.updatedAt);
  }
  push('settings', 'default', sharedSettings(snapshot.settings), snapshot.settings.updatedAt);

  for (const item of snapshot.styles) push('styles', item.id, item, item.updatedAt);
  for (const item of snapshot.variants) push('variants', item.id, item, item.updatedAt);
  for (const item of snapshot.sales) push('sales', item.id, item, item.createdAt);
  for (const item of snapshot.heldSales) push('heldSales', item.id, item, item.createdAt);
  for (const item of snapshot.exchanges) push('exchanges', item.id, item, item.createdAt);
  for (const item of snapshot.storeCredits) push('storeCredits', item.id, item, item.updatedAt);
  for (const item of snapshot.customers) push('customers', item.id, item, item.updatedAt);
  for (const item of snapshot.suppliers) push('suppliers', item.id, item, item.createdAt);
  for (const item of snapshot.purchaseOrders) push('purchaseOrders', item.id, item, item.updatedAt);
  for (const item of snapshot.stockTransfers ?? []) push('stockTransfers', item.id, item, item.receivedAt || item.createdAt);
  for (const item of snapshot.creditPayments ?? []) push('creditPayments', item.id, item, item.createdAt);
  for (const item of snapshot.shifts) push('shifts', item.id, item, item.closedAt || item.openedAt);
  // Keep latest 500 movements / 250 audit logs for cloud efficiency
  for (const item of snapshot.movements.slice(0, 500)) push('movements', item.id, item, item.createdAt);
  for (const item of snapshot.auditLogs.slice(0, 250)) push('auditLogs', item.id, item, item.createdAt);

  return envelopes;
}

export function mergeCloudEntitiesIntoSnapshot(
  local: POSDatabaseSnapshot,
  envelopes: CloudEntityEnvelope[],
): { merged: POSDatabaseSnapshot; appliedCount: number } {
  if (envelopes.length === 0) {
    return { merged: local, appliedCount: 0 };
  }

  const buckets = new Map<
    SyncCollectionName,
    Map<string, { data: unknown; deleted: boolean; clientUpdatedAt: string }>
  >();

  let appliedCount = 0;
  for (const env of envelopes) {
    let parsed: unknown = null;
    if (!env.deleted) {
      try {
        parsed = JSON.parse(env.payloadJson);
      } catch {
        continue;
      }
    }
    let map = buckets.get(env.collectionName);
    if (!map) {
      map = new Map();
      buckets.set(env.collectionName, map);
    }
    map.set(env.docId, {
      data: parsed,
      deleted: env.deleted,
      clientUpdatedAt: env.clientUpdatedAt,
    });
    appliedCount += 1;
  }

  const getBucket = <T,>(name: SyncCollectionName) =>
    (buckets.get(name) ?? new Map()) as Map<string, { data: T | null; deleted: boolean; clientUpdatedAt: string }>;

  // Merge settings LWW (preserve activeStoreId if local branch is still valid)
  const settingsEntry = getBucket<StoreSettings>('settings').get('default');
  let settings = local.settings;
  if (settingsEntry && !settingsEntry.deleted && settingsEntry.data) {
    const remoteMs = Date.parse(settingsEntry.clientUpdatedAt) || getRecordTimestamp(settingsEntry.data);
    const localMs = getRecordTimestamp(local.settings);
    if (remoteMs > localMs) {
      settings = withLocalStaff({
        ...local.settings,
        ...settingsEntry.data,
        activeStoreId: local.settings.activeStoreId,
      }, local.settings);
    }
  }

  // Merge monotonic counters
  const remoteCountersEntry = getBucket<DocumentCounters>('meta').get('counters');
  const counters = mergeCounters(
    local.counters,
    remoteCountersEntry && !remoteCountersEntry.deleted && remoteCountersEntry.data
      ? remoteCountersEntry.data
      : undefined,
  );

  const activeStoreId = settings.activeStoreId;

  const merged: POSDatabaseSnapshot = {
    ...local,
    counters,
    settings,
    styles: mergeMutableList<ShoeStyle>(local.styles, getBucket<ShoeStyle>('styles')),
    variants: mergeVariantsList(local.variants, getBucket<ShoeVariant>('variants'), activeStoreId),
    sales: mergeSalesList(local.sales, getBucket<Sale>('sales')),
    heldSales: mergeMutableList<HeldSale>(local.heldSales, getBucket<HeldSale>('heldSales')),
    exchanges: mergeAppendOnlyList<ExchangeRecord>(local.exchanges, getBucket<ExchangeRecord>('exchanges')),
    storeCredits: mergeMutableList<StoreCreditNote>(local.storeCredits, getBucket<StoreCreditNote>('storeCredits')),
    customers: mergeMutableList<Customer>(local.customers, getBucket<Customer>('customers')),
    suppliers: mergeMutableList<Supplier>(local.suppliers, getBucket<Supplier>('suppliers')),
    purchaseOrders: mergeMutableList<PurchaseOrder>(local.purchaseOrders, getBucket<PurchaseOrder>('purchaseOrders')),
    stockTransfers: mergeMutableList<StockTransfer>(local.stockTransfers ?? [], getBucket<StockTransfer>('stockTransfers')),
    creditPayments: mergeAppendOnlyList<CreditPayment>(local.creditPayments ?? [], getBucket<CreditPayment>('creditPayments')),
    shifts: mergeMutableList<ShiftSession>(local.shifts, getBucket<ShiftSession>('shifts')),
    movements: mergeAppendOnlyList<StockMovement>(local.movements, getBucket<StockMovement>('movements')),
    auditLogs: mergeAppendOnlyList<AuditLogEntry>(local.auditLogs, getBucket<AuditLogEntry>('auditLogs')),
  };

  return { merged, appliedCount };
}
