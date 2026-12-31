import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedDatabase } from '../data/seedData';
import { normalizeSnapshot } from '../storage/idbStore';
import { snapshotReceipt } from './receipt';
import { buildAuditCsv, exportDay } from './csv';

test('audit export uses only activity columns and quotes untrusted spreadsheet values', () => {
  const log = {
    id: 'event', createdAt: '2026-12-31T20:00:00Z', role: 'manager' as const, operatorId: 'id',
    operatorName: '=test', action: 'SALE_VOIDED', detail: '  +Note, "reason"',
    referenceId: 'private-id', customerPhone: 'private-phone',
  };
  assert.equal(buildAuditCsv([log]), [
    'Time UTC,Operator,Role,Action,Details',
    `2026-12-31T20:00:00Z,'=test,manager,SALE_VOIDED,"'  +Note, ""reason"""`,
  ].join('\r\n'));
});

test('file dates follow the shop at midnight in Colombo', () => {
  const midnight = new Date('2026-12-31T18:30:00.000Z');
  assert.equal(exportDay('Asia/Colombo', new Date(+midnight - 1)), '2026-12-31');
  assert.equal(exportDay('Asia/Colombo', midnight), '2027-01-01');
  assert.equal(exportDay('UTC', midnight), '2026-12-31');
});

test('reopening with a branch override keeps the default and historical receipt separate', () => {
  const prior = createSeedDatabase();
  const branch = prior.settings.stores.find(b => b.id === prior.settings.activeStoreId)!;
  prior.settings.receiptFooter = 'Shop policy';
  branch.receiptFooter = 'Original local policy';
  const date = new Date().toISOString();
  const original = snapshotReceipt(prior.settings, branch, date);
  const {settings} = normalizeSnapshot(structuredClone(prior));
  const active = settings.stores.find(b => b.id === settings.activeStoreId)!;
  assert.equal(settings.receiptFooter, 'Shop policy');
  assert.equal(snapshotReceipt(settings, active, date).footer, 'Original local policy');
  active.receiptFooter = '';
  assert.equal(snapshotReceipt(settings, active, date).footer, 'Shop policy');
  assert.equal(original.footer, 'Original local policy');
});
