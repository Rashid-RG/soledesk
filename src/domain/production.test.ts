import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPin,
  isHashedPin,
  isStarterDefaultPin,
  sha256Hex,
  verifyOperatorPin,
} from './pinCrypto';
import { computeExpectedShiftCash, pruneSyncOutbox } from './posMath';
import {
  isLegacyUsdSeedSnapshot,
  normalizeSnapshot,
  parseImportedSnapshot,
} from '../storage/idbStore';
import { createSeedDatabase } from '../data/seedData';
import type {
  CreditPayment,
  POSDatabaseSnapshot,
  Sale,
  ShiftSession,
  SyncOutboxItem,
} from '../types/pos';

test('sha256Hex matches FIPS 180-4 test vector and salted PIN hashing verifies accurately', () => {
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(
    sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );

  const hashed1 = hashPin('4829');
  const hashed2 = hashPin('4829');
  assert.ok(isHashedPin(hashed1));
  assert.notEqual(hashed1, hashed2, 'each hash should use a random salt');
  assert.equal(hashPin(hashed1), hashed1, 'hashing an already-hashed PIN is idempotent');
  assert.equal(verifyOperatorPin(hashed1, '4829'), true);
  assert.equal(verifyOperatorPin(hashed1, '4828'), false);
  assert.equal(verifyOperatorPin(hashed1, ''), false);

  // Legacy plaintext compatibility
  assert.equal(verifyOperatorPin('1234', '1234'), true);
  assert.equal(verifyOperatorPin('1234', '9999'), false);
  assert.equal(isStarterDefaultPin(hashPin('1234', 'testsalt1234'), 'op-mgr'), true);
  assert.equal(isStarterDefaultPin(hashPin('9999', 'testsalt1234'), 'op-mgr'), false);
});

test('isLegacyUsdSeedSnapshot never wipes empty or setup-completed USD stores', () => {
  const seed = createSeedDatabase();

  const emptyUsdStore: POSDatabaseSnapshot = {
    ...seed,
    sales: [],
    settings: {
      ...seed.settings,
      currencyCode: 'USD',
      currencySymbol: '$',
    },
  };
  assert.equal(isLegacyUsdSeedSnapshot(emptyUsdStore), false);

  const completedUsdStore: POSDatabaseSnapshot = {
    ...seed,
    settings: {
      ...seed.settings,
      setupCompleted: true,
      currencyCode: 'USD',
      currencySymbol: '$',
    },
    sales: [
      {
        ...seed.sales[0],
        id: 'sale-seed-1',
        receiptNo: 'SD-261226-0001',
      },
    ],
  };
  assert.equal(isLegacyUsdSeedSnapshot(completedUsdStore), false);
});

test('normalizeSnapshot migrates plaintext PINs, backfills monotonic counters, and avoids phantom branch stock in v2', () => {
  const seed = createSeedDatabase();
  const v2WithoutBranchStock: POSDatabaseSnapshot = {
    ...seed,
    schemaVersion: 2,
    counters: undefined,
    settings: {
      ...seed.settings,
      operators: [
        { id: 'op-mgr', name: 'Manager', role: 'manager', pin: '5566', assignedStoreId: 'store-cmb' },
      ],
    },
    variants: [
      {
        ...seed.variants[0],
        stockQty: 10,
        branchStock: undefined,
      },
    ],
    sales: [
      {
        ...seed.sales[0],
        storeId: 'store-cmb',
        receiptNo: 'CMB-261227-0042',
      },
    ],
  };

  const normalized = normalizeSnapshot(v2WithoutBranchStock);
  assert.equal(normalized.schemaVersion, 2);
  assert.ok(isHashedPin(normalized.settings.operators[0].pin));
  assert.equal(verifyOperatorPin(normalized.settings.operators[0].pin, '5566'), true);
  assert.equal(normalized.counters?.receiptSeqByStore['store-cmb'], 42);

  // Active store gets 10; other branches get 0 (no phantom stock!)
  const branchStock = normalized.variants[0].branchStock!;
  assert.equal(branchStock['store-cmb'], 10);
  assert.equal(branchStock['store-kdy'], 0);
  assert.equal(branchStock['store-gle'], 0);
});

test('computeExpectedShiftCash includes cash credit repayments and ignores non-cash repayments', () => {
  const shift: ShiftSession = {
    id: 'shift-1',
    operatorId: 'op-1',
    operatorName: 'Cashier',
    status: 'OPEN',
    openingFloatCents: 100000,
    adjustments: [],
    openedAt: '2026-12-27T08:00:00Z',
  };
  const sales: Sale[] = [
    {
      id: 's1',
      receiptNo: 'CMB-1',
      status: 'COMPLETED',
      items: [],
      subtotalCents: 50000,
      itemDiscountCents: 0,
      cartDiscountCents: 0,
      loyaltyDiscountCents: 0,
      taxCents: 0,
      grandTotalCents: 50000,
      tenders: [{ id: 't1', method: 'CASH', amountCents: 50000 }],
      customerId: null,
      loyaltyPointsEarned: 0,
      loyaltyPointsRedeemed: 0,
      cashierId: 'op-1',
      cashierName: 'Cashier',
      shiftId: 'shift-1',
      syncStatus: 'PENDING',
      createdAt: '2026-12-27T08:10:00Z',
    },
  ];
  const payments: CreditPayment[] = [
    {
      id: 'cp-1',
      customerId: 'c1',
      customerName: 'Nimal',
      amountCents: 25000,
      method: 'CASH',
      note: 'Cash settlement',
      operatorName: 'Cashier',
      shiftId: 'shift-1',
      createdAt: '2026-12-27T08:30:00Z',
    },
    {
      id: 'cp-2',
      customerId: 'c1',
      customerName: 'Nimal',
      amountCents: 15000,
      method: 'BANK_TRANSFER',
      note: 'Transfer settlement',
      operatorName: 'Cashier',
      shiftId: 'shift-1',
      createdAt: '2026-12-27T08:40:00Z',
    },
  ];

  assert.equal(computeExpectedShiftCash(shift, sales, payments), 175000);
});

test('pruneSyncOutbox never drops PENDING or FAILED items when history grows large', () => {
  const makeOutboxItem = (id: string, status: SyncOutboxItem['status']): SyncOutboxItem => ({
    id,
    collection: 'sales',
    operation: 'SET',
    docId: id,
    payload: {},
    status,
    attempts: 0,
    createdAt: '2026-12-27T00:00:00Z',
    updatedAt: '2026-12-27T00:00:00Z',
  });

  const items: SyncOutboxItem[] = [
    makeOutboxItem('p-1', 'PENDING'),
    makeOutboxItem('f-1', 'FAILED'),
    ...Array.from({ length: 250 }, (_, i) => makeOutboxItem(`s-${i}`, 'SYNCED')),
  ];

  const pruned = pruneSyncOutbox(items, 50);
  assert.equal(pruned.filter((i) => i.status === 'PENDING').length, 1);
  assert.equal(pruned.filter((i) => i.status === 'FAILED').length, 1);
  assert.equal(pruned.filter((i) => i.status === 'SYNCED').length, 50);
});

test('parseImportedSnapshot validates JSON and rejects malformed records', () => {
  assert.throws(() => parseImportedSnapshot('not-json'));
  assert.throws(() => parseImportedSnapshot('[]'));
  assert.throws(() => parseImportedSnapshot('{"settings":{},"styles":[],"variants":[null]}'));

  const seed = createSeedDatabase();
  const restored = parseImportedSnapshot(JSON.stringify({ schemaVersion: 2, data: seed }));
  assert.equal(restored.schemaVersion, 2);
  assert.equal(restored.styles.length, seed.styles.length);
  assert.ok(isHashedPin(restored.settings.operators[0].pin));
});
