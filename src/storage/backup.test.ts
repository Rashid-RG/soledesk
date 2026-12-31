import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { matchesPin } from '../domain/pinCrypto';
import { AutomaticBackup, writeVerified, type BackupStatus } from './automaticBackup';
import {
  recoveryDifferences, rehearseRestore, enroll, inspect, issueCode, prepareOwnerReset, prepareRestore, previewRecovery, recoverEmpty, seal,
} from './backup';
import {
  commitSnapshot, loadLocalSnapshot, normalizeSnapshot, readRollback, RegisterChangedError,
  type BackupFolder, type StoredRegister,
} from './idbStore';
import { RegisterWriter } from './registerWriter';

async function fixture() {
  const code = issueCode();
  const snapshot = normalizeSnapshot(createSeedDatabase());
  snapshot.settings = { ...snapshot.settings, ownerOperatorId: snapshot.settings.activeOperatorId };
  const protection = await enroll(code, snapshot.settings.activeOperatorId);
  return { code, store: { snapshot, protection, revision: 9 } };
}

test('authenticated files exclude account data, check shop identity and reject damaged copies', async () => {
  const { code, store } = await fixture();
  const { protection } = store;
  const bytes = await seal(store);
  assert.notDeepEqual(bytes, await seal(store));
  assert.equal(protection.key.extractable, false);
  assert.ok(!new TextDecoder().decode(bytes).includes(store.snapshot.settings.storeName));
  const opened = await previewRecovery(bytes, code);
  assert.equal(opened.totals.salesCents, 8180000);
  assert.equal(opened.data.sales.length, 3);
  assert.doesNotMatch(JSON.stringify(opened), /operators|resetVerifier|ownerOperatorId|pbkdf2-sha256/);
  await assert.rejects(previewRecovery(bytes, issueCode()), /Cannot verify/);
  await assert.rejects(inspect(bytes, protection.key, crypto.randomUUID()), /different shop/);
  await assert.rejects(previewRecovery(bytes.slice(0, -1), code), /Cannot verify/);
  bytes[32] ^= 1;
  await assert.rejects(previewRecovery(bytes, code), /Cannot verify/);
});

test('cannot label incomplete collections, invalid totals, duplicate invoices or negative stock as verified', async () => {
  const { store } = await fixture();
  for (const change of [
    (db: typeof store.snapshot) => { db.creditPayments = undefined; },
    (db: typeof store.snapshot) => { db.sales[0].items[0].lineTotalCents++; },
    (db: typeof store.snapshot) => { db.sales[0].tenders[0].amountCents++; },
    (db: typeof store.snapshot) => { db.sales[1].receiptNo = db.sales[0].receiptNo; },
    (db: typeof store.snapshot) => { db.variants[0].stockQty = -1; },
    (db: typeof store.snapshot) => { db.customers.push(db.customers[0]); },
  ]) {
    const snapshot = structuredClone(store.snapshot);
    change(snapshot);
    await assert.rejects(seal({ ...store, snapshot }), /incomplete/);
  }
});

function drive() {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const state = { damaged: false, denied: false };
  const directory = {
    name: 'TEST directory',
    queryPermission: async () => state.denied ? 'denied' : 'granted',
    getFileHandle: async (name: string) => ({
      createWritable: async () => ({
        write: async (bytes: Uint8Array<ArrayBuffer>) => files.set(name, bytes.slice()),
        close: async () => {},
      }),
      getFile: async () => new File([state.damaged ? new Uint8Array([1]) : files.get(name)!], name),
    }),
  } as unknown as FileSystemDirectoryHandle;
  return { files, state, directory };
}

test('automatic backups verify the file after close, retain seven slots and keep the last good copy on error', async () => {
  const { store } = await fixture();
  const { files, state, directory } = drive();
  let folder: BackupFolder = { directory, id: 'test' };
  for (let revision = 1; revision <= 9; revision++) {
    folder = await writeVerified({ ...store, revision }, folder);
  }
  assert.equal(files.size, 7);
  assert.equal(folder.last?.revision, 9);
  state.damaged = true;
  await assert.rejects(writeVerified({ ...store, revision: 10 }, folder), /readback/);
  state.denied = true;
  await assert.rejects(writeVerified(store, folder), /expired/);
  const last = await inspect(files.get(folder.last!.filename)!, store.protection.key);
  assert.equal(last.revision, 9);
});

test('automatic queue catches up to the latest committed revision and retries without claiming a failed copy', async () => {
  const { store } = await fixture();
  const { directory, state } = drive();
  let saved: BackupFolder = { directory, id: 'test' };
  const events: BackupStatus[] = [];
  const runner = new AutomaticBackup(s => events.push(s), async () => saved, async f => { saved = f; });
  try {
    runner.start(store);
    runner.schedule({ ...store, revision: 10 });
    await runner.run();
    assert.equal(saved.last?.revision, 10);
    state.denied = true;
    runner.schedule({ ...store, revision: 11 });
    await runner.run();
    assert.match(events.at(-1)?.error ?? '', /expired/);
    assert.equal(saved.last?.revision, 10);
    state.denied = false;
    await runner.run();
    assert.equal(saved.last?.revision, 11);
    assert.equal(events.at(-1)?.error, undefined);
  } finally { runner.stop(); }
});

test('empty-profile recovery requires the key, creates only the new owner and refuses a populated profile', async () => {
  const { code, store } = await fixture();
  const bytes = await seal(store);
  await assert.rejects(recoverEmpty(bytes, issueCode(), 'Alice', '852974'));
  assert.equal(await loadLocalSnapshot(), null);
  const current = await recoverEmpty(bytes, code, 'Alice', '852974');
  assert.deepEqual(current.snapshot.sales, store.snapshot.sales);
  assert.equal(current.snapshot.settings.operators.length, 1);
  assert.equal(current.snapshot.settings.operators[0].name, 'Alice');
  assert.equal(current.protection?.resetVerifier, null);
  assert.equal(current.protection?.shopId, store.protection.shopId);
  await assert.rejects(recoverEmpty(bytes, code, 'Other', '271947'), RegisterChangedError);
  assert.equal((await loadLocalSnapshot())!.snapshot.settings.operators[0].name, 'Alice');
});

async function reopen(): Promise<StoredRegister> {
  const register = await loadLocalSnapshot();
  assert.ok(register);
  return register;
}

test('PIN reset and one-time key consumption are atomic, rate-limited and survive reload', async t => {
  const local = await reopen();
  const code = issueCode();
  const protection = await enroll(code, local.snapshot.settings.ownerOperatorId!, local.protection!.shopId);
  const active = await commitSnapshot(local, local.snapshot, { protection });
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  for (let n = 1; n <= 5; n++) {
    await assert.rejects(prepareOwnerReset(active, issueCode(), '827492'), n === 5 ? /Too many/ : /Incorrect/);
  }
  await assert.rejects(prepareOwnerReset(await reopen(), code, '827492'), /Too many/);
  clock.mock.mockImplementation(() => now + 31_000);
  const { next, options } = await prepareOwnerReset(active, code, '827492');
  const original = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, obj: unknown, key?: IDBValidKey) {
    if (this.name === 'auditLogs') throw new Error('Storage full');
    return original.call(this, obj, key);
  });
  await assert.rejects(commitSnapshot(active, next, options), /Storage full/);
  fault.mock.restore();
  assert.ok((await reopen()).protection?.resetVerifier);
  await commitSnapshot(active, next, options);
  const reloaded = await reopen();
  assert.equal(await matchesPin(reloaded.snapshot.settings.operators[0].pin, '827492'), true);
  assert.equal(await matchesPin(reloaded.snapshot.settings.operators[0].pin, '852974'), false);
  await assert.rejects(prepareOwnerReset(reloaded, code, '572869'), /No active/);
  assert.deepEqual(reloaded.snapshot.sales, local.snapshot.sales);
});

test('failed restore rolls back all writes, successful restore and undo keep high counters and current staff', async t => {
  const local = await reopen();
  const older = await seal(local);
  const current = await commitSnapshot(local, { ...local.snapshot,
    customers: [], counters: { ...local.snapshot.counters!, exchangeSeq: 82, receiptSeqByStore: { 'store-cmb': 991 } } });
  const { next, rollback } = await prepareRestore(current, older);
  const published: number[] = [];
  const writer = new RegisterWriter(current, () => {}, () => {}, store => published.push(store.revision));
  const original = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, obj: unknown, key?: IDBValidKey) {
    if (this.name === 'customers') return original.call(this, { ...(obj as object), phone: 'wrong' }, key);
    return original.call(this, obj, key);
  });
  await assert.rejects(writer.transact(() => next, { rollback }), /verification failed/);
  fault.mock.restore();
  assert.equal(await readRollback(), undefined);
  assert.equal((await reopen()).snapshot.customers.length, 0);
  assert.deepEqual(published, []);
  await writer.transact(() => next, { rollback });
  assert.deepEqual(published, [current.revision + 1]);
  const restored = await reopen();
  assert.equal(restored.snapshot.customers.length, 4);
  assert.equal(restored.snapshot.counters?.exchangeSeq, 82);
  assert.equal(restored.snapshot.counters?.receiptSeqByStore['store-cmb'], 991);
  assert.deepEqual(restored.snapshot.settings.operators, current.snapshot.settings.operators);
  const copy = await readRollback();
  assert.ok(copy);
  const undo = await prepareRestore(restored, copy.bytes, copy.key);
  await commitSnapshot(restored, undo.next, { rollback: undo.rollback });
  assert.equal((await reopen()).snapshot.customers.length, 0);
});

test('a failed backup observer cannot make an already committed transaction look unpaid', async t => {
  const local = await reopen();
  t.mock.method(console, 'error', () => {});
  const writer = new RegisterWriter(local, () => {}, () => {}, () => { throw new Error('Observer failed'); });
  await writer.transact(prev => ({ ...prev, counters: { ...prev.counters!, exchangeSeq: 1001 } }));
  assert.equal(writer.unsaved, false);
  assert.equal((await reopen()).snapshot.counters?.exchangeSeq, 1001);
});

test('rotating protection invalidates the old reset and keeps historical files tied to the old key', async () => {
  const local = await reopen();
  const oldCode = issueCode();
  const owner = local.snapshot.settings.ownerOperatorId!;
  const shopId = local.protection!.shopId;
  const original = await enroll(oldCode, owner, shopId);
  const bytes = await seal({ ...local, protection: original });
  const newCode = issueCode();
  const protection = await enroll(newCode, owner, shopId);
  await assert.rejects(prepareOwnerReset({ ...local, protection }, oldCode, '294728'), /Incorrect recovery key/);
  await assert.rejects(previewRecovery(bytes, newCode), /Cannot verify/);
  assert.equal((await previewRecovery(bytes, oldCode)).shopId, shopId);
  await assert.rejects(seal({ ...local, protection: { ...protection, ownerId: 'different' } }), /owner/);
});

test('hiding an unchanged counter preserves prior backup slots and a new revision still flushes',async()=>{
  const {store}=await fixture();
  const {directory,files}=drive();
  let saved:BackupFolder={directory,id:'hide'};
  const queue=new AutomaticBackup(()=>{},async()=>saved,async f=>{saved=f;});
  try {
    queue.start(store);
    await queue.run();
    const first=saved.last;
    for (let i=0;i<288;i++) await queue.flushOnHide();
    assert.equal(saved.last,first);
    assert.equal(files.size,1);
    queue.schedule({...store,revision:10});
    await queue.flushOnHide();
    assert.equal(saved.last?.revision,10);
    assert.equal(files.size,2);
    await queue.run();
    assert.equal(files.size,3);
  } finally {queue.stop();}
});

test('read-only comparison detects equal-total changes, independent of IDB order and local logins',async()=>{
  const {store}=await fixture();
  const live=store.snapshot;
  const copy=JSON.parse(JSON.stringify(live)) as typeof live;
  copy.customers.reverse();
  copy.settings.operators=[];
  copy.settings.activeOperatorId='replacement';
  assert.deepEqual(recoveryDifferences(live,copy),[]);
  copy.variants[0].sizeLabel='UK 7/8 sample';
  copy.customers[0].loyaltyPoints++;
  copy.sales[0].receiptNo+='-other';
  copy.counters!.poSeq++;
  assert.deepEqual(recoveryDifferences(live,copy),[
    'Box sizes and stock','Invoices and payments','Customer accounts and loyalty','Document numbers',
  ]);
});

test('a valid backup from the same shop can differ at the same revision',async()=>{
  const {store,code}=await fixture();
  const file=await seal(store);
  const snapshot=structuredClone(store.snapshot);
  const balance=store.snapshot.customers[0].creditBalanceCents ?? 0;
  snapshot.customers[0].creditBalanceCents=balance+100;
  const checked=await rehearseRestore({...store,snapshot},file,code);
  assert.equal(checked.revision,checked.current);
  assert.ok(checked.differences.includes('Customer accounts and loyalty'));
  assert.equal(snapshot.customers[0].creditBalanceCents,balance+100);
});
