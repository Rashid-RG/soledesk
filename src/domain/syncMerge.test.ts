import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEntityKey,
  extractSyncEntities,
  mergeCloudEntitiesIntoSnapshot,
  mergeCounters,
  type CloudEntityEnvelope,
} from './syncMerge';
import { createSeedDatabase } from '../data/seedData';
import type { Customer, Sale } from '../types/pos';

test('buildEntityKey produces rule-safe deterministic Firestore keys', () => {
  const key = buildEntityKey('sales', 'sale/2026:abc');
  assert.equal(key, 'sales__sale_2026_abc');
  assert.ok(/^[a-zA-Z0-9_-]+$/.test(key));
});

test('mergeCounters takes max sequence per store and document type', () => {
  const merged = mergeCounters(
    {
      receiptSeqByStore: { 'store-cmb': 12, 'store-kdy': 5 },
      exchangeSeq: 3,
      poSeq: 108,
      transferSeq: 2,
    },
    {
      receiptSeqByStore: { 'store-cmb': 9, 'store-kdy': 11, 'store-gle': 4 },
      exchangeSeq: 7,
      poSeq: 106,
      transferSeq: 5,
    },
  );
  assert.deepEqual(merged, {
    receiptSeqByStore: { 'store-cmb': 12, 'store-kdy': 11, 'store-gle': 4 },
    exchangeSeq: 7,
    poSeq: 108,
    transferSeq: 5,
  });
});

test('mergeCloudEntitiesIntoSnapshot unions sales, preserves VOIDED terminal status, and applies soft-delete tombstones', () => {
  const seed = createSeedDatabase();
  const baseSale = seed.sales[0];
  const remoteOnlySale: Sale = {
    ...baseSale,
    id: 'sale-remote-99',
    receiptNo: 'KDY-261227-0099',
    createdAt: '2026-12-27T11:00:00.000Z',
  };
  const voidedLocalSale: Sale = {
    ...baseSale,
    status: 'VOIDED',
  };
  const staleRemoteCompletedSale: Sale = {
    ...baseSale,
    status: 'COMPLETED',
  };

  const localSnapshot = {
    ...seed,
    sales: [voidedLocalSale],
  };

  const targetCustomer = seed.customers[0];
  const updatedCustomer: Customer = {
    ...seed.customers[1],
    name: 'Updated Name From Cloud',
    updatedAt: '2099-01-01T00:00:00.000Z',
  };

  const envelopes: CloudEntityEnvelope[] = [
    {
      collectionName: 'sales',
      docId: remoteOnlySale.id,
      payloadJson: JSON.stringify(remoteOnlySale),
      deleted: false,
      clientUpdatedAt: remoteOnlySale.createdAt,
    },
    {
      collectionName: 'sales',
      docId: staleRemoteCompletedSale.id,
      payloadJson: JSON.stringify(staleRemoteCompletedSale),
      deleted: false,
      clientUpdatedAt: '2099-01-01T00:00:00.000Z',
    },
    {
      collectionName: 'customers',
      docId: targetCustomer.id,
      payloadJson: '{}',
      deleted: true,
      clientUpdatedAt: '2099-01-01T00:00:00.000Z',
    },
    {
      collectionName: 'customers',
      docId: updatedCustomer.id,
      payloadJson: JSON.stringify(updatedCustomer),
      deleted: false,
      clientUpdatedAt: updatedCustomer.updatedAt,
    },
    {
      collectionName: 'meta',
      docId: 'counters',
      payloadJson: JSON.stringify({
        receiptSeqByStore: { 'store-cmb': 100 },
        exchangeSeq: 20,
        poSeq: 120,
        transferSeq: 9,
      }),
      deleted: false,
      clientUpdatedAt: '2099-01-01T00:00:00.000Z',
    },
  ];

  const { merged, appliedCount } = mergeCloudEntitiesIntoSnapshot(localSnapshot, envelopes);
  assert.equal(appliedCount, 5);
  assert.equal(merged.sales.length, 2);
  assert.equal(merged.sales.find((s) => s.id === baseSale.id)?.status, 'VOIDED');
  assert.ok(merged.sales.some((s) => s.id === 'sale-remote-99'));
  assert.ok(!merged.customers.some((c) => c.id === targetCustomer.id), 'tombstone deletes customer');
  assert.equal(
    merged.customers.find((c) => c.id === updatedCustomer.id)?.name,
    'Updated Name From Cloud',
  );
  assert.equal(merged.counters?.receiptSeqByStore['store-cmb'], 100);
  assert.equal(merged.counters?.exchangeSeq, 20);
});

test('extractSyncEntities round-trips full snapshot cleanly into bounded JSON envelopes', () => {
  const seed = createSeedDatabase();
  const entities = extractSyncEntities(seed);
  assert.ok(entities.some((e) => e.collectionName === 'meta' && e.docId === 'counters'));
  assert.ok(entities.some((e) => e.collectionName === 'settings' && e.docId === 'default'));
  assert.ok(entities.some((e) => e.collectionName === 'styles'));
  assert.ok(entities.some((e) => e.collectionName === 'variants'));
  assert.ok(entities.some((e) => e.collectionName === 'sales'));

  const freshTarget = {
    ...seed,
    styles: [],
    variants: [],
    sales: [],
    customers: [],
    suppliers: [],
    purchaseOrders: [],
    movements: [],
    auditLogs: [],
  };

  const { merged } = mergeCloudEntitiesIntoSnapshot(freshTarget, entities);
  assert.equal(merged.styles.length, seed.styles.length);
  assert.equal(merged.variants.length, seed.variants.length);
  assert.equal(merged.sales.length, seed.sales.length);
  assert.equal(merged.customers.length, seed.customers.length);
  assert.equal(merged.suppliers.length, seed.suppliers.length);
  assert.equal(merged.purchaseOrders.length, seed.purchaseOrders.length);
});

test('mergeCloudEntitiesIntoSnapshot preserves branch stock from both registers', () => {
  const seed = createSeedDatabase();
  const v = seed.variants[0];
  const local = {
    ...seed,
    variants: [
      {
        ...v,
        branchStock: { 'store-cmb': 8, 'store-kdy': 3 },
        stockQty: 8,
        updatedAt: '2026-12-27T09:00:00.000Z',
      },
    ],
  };
  const remoteVariant = {
    ...v,
    branchStock: { 'store-kdy': 5, 'store-gle': 4 },
    stockQty: 5,
    updatedAt: '2026-12-27T10:00:00.000Z',
  };

  const { merged } = mergeCloudEntitiesIntoSnapshot(local, [
    {
      collectionName: 'variants',
      docId: v.id,
      payloadJson: JSON.stringify(remoteVariant),
      deleted: false,
      clientUpdatedAt: remoteVariant.updatedAt,
    },
  ]);

  const out = merged.variants.find((item) => item.id === v.id)!;
  assert.equal(out.branchStock?.['store-cmb'], 8);
  assert.equal(out.branchStock?.['store-kdy'], 5);
  assert.equal(out.branchStock?.['store-gle'], 4);
  assert.equal(out.stockQty, 8);
});
