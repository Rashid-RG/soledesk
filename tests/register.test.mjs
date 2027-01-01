// Production React code with a disposable browser database. No Firebase SDK or network.
import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { openDB } from 'idb';
import { createSeedDatabase } from '../src/data/seedData.ts';
import { seal } from '../src/storage/backup.ts';
import { normalizeSnapshot } from '../src/storage/idbStore.ts';
import { hashPin } from '../src/domain/pinCrypto.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { window } = new JSDOM('<div id="root"></div>', { url: 'https://sole.test/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
  Node: window.Node, Element: window.Element, getComputedStyle: window.getComputedStyle });
Object.defineProperty(globalThis, 'navigator', { value: window.navigator });
Object.defineProperty(window.navigator, 'onLine', { value: false });
window.matchMedia = () => ({ matches: false });
window.indexedDB = indexedDB;
let held = false;
navigator.locks = {
  async request(name, options, callback) {
    assert.equal(name, 'soledesk-pos-db');
    assert.equal(options.ifAvailable, true);
    if (held) return callback(null);
    held = true;
    try { await callback({ name }); } finally { held = false; }
  },
};

const { screen, fireEvent, within, waitFor, configure } = await import('@testing-library/dom');
configure({ asyncUtilTimeout: 5000 });
const temp = await mkdtemp(join(tmpdir(), 'soledesk-'));
const outfile = join(temp, 'register.cjs');
after(async () => {
  window.close();
  await rm(temp, { recursive: true, force: true });
});
await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import App from './src/App';
      export function mount(node) {
        const root = createRoot(node);
        root.render(<App />);
        return () => root.unmount();
      }
    `,
    loader: 'tsx', resolveDir: process.cwd(),
  },
  bundle: true, platform: 'browser', format: 'cjs', outfile,
  loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'offline',
    setup(builder) {
      builder.onResolve({ filter: /firebase\/(auth|client)$/ }, args => ({ path: args.path, namespace: 'offline' }));
      builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
        contents: 'module.exports = { testConnection: async () => false, onAuthStateChanged: (_, cb) => { cb(null); return () => {} } }',
      }));
    },
  }],
});

const { mount } = createRequire(import.meta.url)(outfile);
const container = document.getElementById('root');

test('an unavailable database pauses billing without opening sample data', async t => {
  t.mock.method(indexedDB, 'open', () => { throw new Error('Storage unavailable'); });
  const close = mount(container);
  try {
    await screen.findByText('Billing paused');
    assert.equal(screen.queryByText(/Demo PINs/), null);
    assert.equal(screen.queryByText('Register / Setup Shop'), null);
  } finally {
    close();
  }
});

test('a second window is blocked until the first releases the register', async () => {
  const other = document.body.appendChild(document.createElement('div'));
  const first = mount(container);
  await screen.findByText('Set up your shop');
  const second = mount(other);
  await within(other).findByText('Register already open');
  assert.equal(within(other).queryByText('Register / Setup Shop'), null);
  second();
  first();
  await waitFor(() => assert.equal(held, false));
  const reopen = mount(other);
  await within(other).findByText('Set up your shop');
  reopen();
  other.remove();
});

const click = async text => fireEvent.click(await screen.findByText(text));
const fill = (el, value) => fireEvent.change(el, { target: { value } });

async function readLedger() {
  const db = await openDB('soledesk-pos-db');
  try {
    const names = ['meta', 'heldSales', 'sales', 'variants', 'customers', 'storeCredits', 'exchanges', 'creditPayments', 'movements', 'auditLogs', 'syncOutbox'];
    const tx = db.transaction(names);
    const records = await Promise.all(names.map(async name => [name, await tx.objectStore(name).getAll()]));
    await tx.done;
    return Object.fromEntries(records);
  } finally {
    db.close();
  }
}

async function enterPin(pin) {
  for (const digit of pin) await click(digit);
  await click('Unlock Counter');
}

test('registration saves only one owner and one empty branch, rejects defaults and retries atomically', async t => {
  const close = mount(container);
  await screen.findByText('Set up your shop');
  fill(screen.getByLabelText('Shop name'), 'Disposable shop');
  fill(screen.getByLabelText('Owner name'), 'Test owner');
  fill(screen.getByLabelText('Owner PIN'), '123456');
  fill(screen.getByLabelText('Confirm PIN'), '123456');
  await click('Create shop');
  await screen.findByText(/repeated or consecutive/);
  fill(screen.getByLabelText('Owner PIN'), '829481');
  await click('Create shop');
  await screen.findByText(/PINs do not match/);
  fill(screen.getByLabelText('Confirm PIN'), '829481');
  const put = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'auditLogs') throw new DOMException('Full', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await click('Create shop');
  await screen.findByText(/Could not save your shop/);
  assert.equal((await readLedger()).meta.length, 0);
  fault.mock.restore();
  await click('Create shop');
  await screen.findByText('Your catalog is empty');
  const db = await openDB('soledesk-pos-db');
  const settings = await db.get('meta', 'settings');
  assert.equal(settings.operators.length, 1);
  assert.equal(settings.operators[0].id, settings.ownerOperatorId);
  assert.match(settings.operators[0].pin, /^pbkdf2-sha256/);
  assert.equal(settings.stores.length, 1);
  assert.equal(settings.invoiceMode, 'SIMPLIFIED');
  assert.equal(settings.defaultTaxRateBps, 0);
  assert.equal(settings.lankaQrMerchantId, '');
  for (const name of db.objectStoreNames) {
    if (!['meta', 'auditLogs'].includes(name)) assert.equal(await db.count(name), 0, name);
  }
  assert.equal(await db.count('auditLogs'), 1);
  db.close();
  close();
});

test('a failed sign-in audit write leaves the counter locked and can be retried', async t => {
  const close = mount(container);
  t.after(close);
  await screen.findByText('Sign in to open register');
  const before = await readLedger();
  const put = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'auditLogs') throw new DOMException('Full', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await enterPin('829481');
  await screen.findByText(/Sign-in was not saved/);
  assert.equal(screen.queryByText('Settings'), null);
  assert.deepEqual(await readLedger(), before);
  fault.mock.restore();
  await enterPin('829481');
  await screen.findByText('Your catalog is empty');
});

test('drawer needs an explicit count and previewing regional settings never writes them', async t => {
  const close = mount(container);
  t.after(close);
  await screen.findByText('Sign in to open register');
  await enterPin('829481');
  await screen.findByText('Your catalog is empty');
  const before = await readLedger();
  await click('Reports');
  const field = await screen.findByLabelText('Opening float');
  const open = screen.getByRole('button', {name:'Open Shift'});
  assert.equal(field.value, '');
  for (const invalid of ['', ' ', '-1', '1.234', 'Rs. 100']) {
    fill(field, invalid);
    assert.equal(open.disabled, true);
  }
  fill(field, '0');
  assert.equal(open.disabled, false);
  await click('Settings');
  await click('Sri Lanka Tax & Receipts');
  await click('Preview Sri Lanka Profile');
  await click('Use these values in form');
  await click('Register');
  await screen.findByText('Your catalog is empty');
  assert.deepEqual(await readLedger(), before);

  await click('Settings');
  await click('Sri Lanka Tax & Receipts');
  fill(await screen.findByLabelText('Loyalty earn per 100'), '0');
  const put = IDBObjectStore.prototype.put;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'meta' && args[1] === 'settings') throw new DOMException('Full', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await click('Save Tax & Receipt Defaults');
  await screen.findByText(/Settings were not saved/);
  assert.equal(screen.queryByText('Store settings saved'), null);
  assert.equal(screen.getByLabelText('Loyalty earn per 100').value, '0');
  assert.deepEqual(await readLedger(), before);
  fault.mock.restore();
  await click('Save Tax & Receipt Defaults');
  await waitFor(async () => {
    const settings = (await readLedger()).meta.find(row => row.operators);
    assert.equal(settings.defaultTaxRateBps, 0);
    assert.equal(settings.invoiceMode, 'SIMPLIFIED');
    assert.equal(settings.loyaltyPointsPerUnit, 0);
  });
  await click('Register');
  await click('Settings');
  await click('Sri Lanka Tax & Receipts');
  assert.equal((await screen.findByLabelText('Loyalty earn per 100')).value, '0');
});

test('owner approval protects staff changes and locking ends the settings session', async () => {
  const close = mount(container);
  await screen.findByText('Sign in to open register');
  assert.equal(screen.queryByText('Create shop'), null);
  assert.equal(screen.queryByText('Settings'), null);
  await enterPin('829481');
  await click('Settings');
  await click('Staff');
  await click('Add Staff');
  fill(await screen.findByLabelText('Staff name'), 'Test cashier');
  fill(screen.getByLabelText('Staff PIN'), '731089');
  fill(await screen.findByLabelText('Confirm staff PIN'), '731088');
  await click('Save Operator');
  await screen.findByText(/PINs do not match/);
  fill(screen.getByLabelText('Confirm staff PIN'), '731089');
  await click('Save Operator');
  fill(await screen.findByLabelText('Owner PIN'), '554433');
  await click('Approve');
  await screen.findByText(/Incorrect PIN/);
  assert.equal((await readLedger()).meta.find(row => row.operators).operators.length, 1);
  fill(screen.getByLabelText('Owner PIN'), '829481');
  await click('Approve');
  await screen.findByLabelText('Edit Test cashier');
  await click('Lock and switch staff');
  await screen.findByText('Sign in to open register');
  assert.equal(screen.queryByText('Add Staff'), null);
  await click('Test cashier');
  await enterPin('731089');
  await click('Settings');
  await screen.findByText(/Ask the owner/);
  assert.equal(screen.queryByText('Staff'), null);
  await click('Customers');
  await screen.findByText('Customers & Loyalty');
  assert.equal(screen.queryByText('Owner dashboard'), null);
  assert.equal(screen.queryByText('Export CSV'), null);
  await click('Suppliers');
  await screen.findByText(/Sign in as a manager to manage suppliers/);
  close();
});

test('restore rejects a cashier PIN, retains local staff and locks after owner approval', async t => {
  const close = mount(container);
  t.after(close);
  await screen.findByText('Sign in to open register');
  await click('Test owner');
  await enterPin('829481');
  await click('Settings');
  await click('Windows App & Backups');
  await click('Create recovery key');
  const code = container.querySelector('code').textContent;
  fill(screen.getByLabelText('Confirm the last 8 characters'), code.slice(-8));
  await click('Activate recovery');
  fill(await screen.findByLabelText('Owner PIN'), '829481');
  await click('Approve');
  await screen.findByText('Choose backup folder');
  const before = await readLedger();
  const local = before.meta.find(row => row.operators);
  const backup = normalizeSnapshot(createSeedDatabase());
  const protection = before.meta.find(row => row.resetVerifier);
  backup.settings = { ...backup.settings,
    operators: local.operators, ownerOperatorId: local.ownerOperatorId, activeOperatorId: local.activeOperatorId,
  };
  const bytes = await seal({ snapshot: backup, protection, revision: 1 });
  const input = screen.getByLabelText('Verify a backup to restore');
  const submitFile = data => fireEvent.change(input, {
    target: { files: [{ size: data.byteLength, arrayBuffer: async () => data.buffer }] },
  });
  submitFile(new TextEncoder().encode(JSON.stringify(backup)));
  await screen.findByText(/Plain JSON cannot be verified/);
  assert.equal(screen.queryByText('Replace records'), null);
  submitFile(bytes);
  await click('Replace records');
  fill(await screen.findByLabelText('Owner PIN'), '731089');
  await click('Approve');
  await screen.findByText(/Incorrect PIN/);
  assert.deepEqual((await readLedger()).sales, before.sales);
  fill(screen.getByLabelText('Owner PIN'), '829481');
  await click('Approve');
  await screen.findByText('Sign in to open register');
  const restored = await readLedger();
  assert.equal(restored.sales.length, backup.sales.length);
  assert.deepEqual(restored.meta.find(row => row.operators).operators, local.operators);
  assert.equal(screen.queryByText(createSeedDatabase().settings.operators[0].name), null);
  await enterPin('829481');
  await click('Settings');
  await click('Windows App & Backups');
  await click('Review undo copy');
  await click('Undo last restore');
  fill(await screen.findByLabelText('Owner PIN'), '829481');
  await click('Approve');
  await screen.findByText('Sign in to open register');
  assert.deepEqual((await readLedger()).sales, before.sales);
  await click('Forgot owner PIN?');
  fill(await screen.findByLabelText('Recovery key'), code);
  fill(screen.getByLabelText('New owner PIN'), '285714');
  fill(screen.getByLabelText('Confirm new PIN'), '285714');
  await click('Change owner PIN');
  await click('Back to sign-in');
  await screen.findByText('Sign in to open register');
  assert.equal(screen.queryByText('Forgot owner PIN?'), null);
  await enterPin('285714');
  await screen.findByText('Your catalog is empty');
});

test('late checkout abort preserves split payment, retry and double-click save exactly once', async t => {
  // An existing pre-registration shop has its own PIN, starter accounts, and stock.
  const seed = createSeedDatabase();
  const db = await openDB('soledesk-pos-db');
  await db.delete('meta', 'protection');
  await db.delete('meta', 'rollback');
  const settings = { ...seed.settings, setupCompleted: true, requirePinLogin: false,
    operators: seed.settings.operators.map((op, i) => i ? op : { ...op, pin: hashPin('4851') }) };
  await db.put('meta', settings, 'settings');
  await db.put('meta', seed.counters, 'counters');
  for (const name of ['styles', 'variants', 'customers', 'storeCredits', 'sales', 'shifts']) {
    const tx = db.transaction(name, 'readwrite');
    await Promise.all(seed[name].map(row => tx.store.put(row)));
    await tx.done;
  }
  db.close();
  const close = mount(container);
  await screen.findByText('Sign in to open register');
  assert.equal(screen.queryByText('Register / Setup Shop'), null);
  assert.equal(screen.queryByText(seed.settings.operators[1].name), null);
  assert.equal(screen.queryByText(seed.settings.operators[2].name), null);
  await enterPin('4851');
  await screen.findByText('Attach customer by phone');
  const before = await readLedger();
  assert.equal(before.sales.length, seed.sales.length);
  const migrated = before.meta.find(row => row.operators);
  assert.equal(migrated.ownerOperatorId, 'op-mgr');
  assert.match(migrated.operators[0].pin, /^pbkdf2-sha256/);
  const item = before.variants.find(v => v.stockQty >= 2);
  const note = before.storeCredits[0];
  const buyer = before.customers.find(c => c.id === note.customerId);
  await click('Attach customer by phone');
  await click(buyer.name);
  const search = screen.getByPlaceholderText(/Search style/);
  fill(search, item.barcode);
  fireEvent.submit(search.closest('form'));
  await click(/^Charge /);
  assert.equal(screen.queryByText('LankaQR'), null);
  await click('Store Credit');
  fill(await screen.findByPlaceholderText('CR-XXXXXX'), note.code);
  const dialog = within(screen.getByRole('dialog', { name: 'Split payment checkout' }));
  const amount = dialog.getAllByRole('textbox').find(input => input.value.includes('.'));
  fill(amount, '100.00');
  await click('Add Payment Line');
  await click('Credit Acct');
  await click('Add Payment Line');

  const staged = await readLedger();
  assert.equal(staged.heldSales.filter(h => h.checkout).length, 1);
  assert.deepEqual(staged.sales, before.sales);
  // Fail after earlier stores have already received writes within the same transaction.
  const put = IDBObjectStore.prototype.put;
  let failed = false;
  const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'syncOutbox' && !failed) {
      failed = true;
      throw new DOMException('Simulated quota error', 'QuotaExceededError');
    }
    return put.apply(this, args);
  });
  await click(/^Complete Sale/);
  await screen.findByText(/Sale not saved/);
  assert.equal(failed, true);
  assert.equal(screen.queryByText('New Sale'), null);
  assert.equal(screen.queryByText(/^Completed CMB-/), null);
  assert.deepEqual(await readLedger(), staged);
  fault.mock.restore();

  const retry = screen.getByText(/^Retry Save/);
  fireEvent.click(retry);
  fireEvent.click(retry);
  await screen.findByText('New Sale');
  const after = await readLedger();
  assert.equal(after.sales.length, before.sales.length + 1);
  assert.equal(after.heldSales.some(h => h.checkout), false);
  const sale = after.sales.find(row => !before.sales.some(old => old.id === row.id));
  assert.equal(after.variants.find(v => v.id === item.id).stockQty, item.stockQty - 1);
  assert.equal(after.movements.filter(m => m.referenceId === sale.receiptNo).length, 1);
  assert.equal(after.auditLogs.filter(a => a.referenceId === sale.id).length, 1);
  assert.equal(after.syncOutbox.filter(m => m.docId === sale.id).length, 1);
  const seq = db => db.meta.find(row => row.receiptSeqByStore).receiptSeqByStore[sale.storeId];
  assert.equal(seq(after), seq(before) + 1);
  const updated = after.customers.find(c => c.id === buyer.id);
  assert.equal(updated.creditBalanceCents, (buyer.creditBalanceCents ?? 0) + sale.grandTotalCents - 10000);
  assert.equal(updated.loyaltyPoints, buyer.loyaltyPoints + sale.loyaltyPointsEarned);
  assert.equal(after.storeCredits[0].remainingCents, note.remainingCents - 10000);
  assert.equal(after.storeCredits[0].redemptions.length, 1);

  close();
  await waitFor(() => assert.equal(held, false));
  const reopen = mount(container);
  await screen.findByText('Sign in to open register');
  assert.deepEqual(await readLedger(), after);
  reopen();
});

test('failed account return rolls back stock, credit and voucher, retry commits once', async t => {
  const close = mount(container);
  try {
    await screen.findByText('Sign in to open register');
    await enterPin('4851');
    await screen.findByText('Attach customer by phone');
    const before = await readLedger();
    const sale = before.sales.find(s => s.receipt && s.tenders.some(t => t.method === 'CREDIT'));
    const buyer = before.customers.find(c => c.id === sale.customerId);
    const debt = sale.tenders.find(t => t.method === 'CREDIT').amountCents;
    await click('Exchanges');
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(sale.receiptNo) }));
    fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
    await screen.findByText(/Reduce the customer's outstanding account/);
    await click('Void Sale');
    const reason = await screen.findByLabelText('Void reason');
    fill(reason, '   ');
    assert.equal(screen.getByText('Confirm Void').disabled, true);
    fill(reason, 'Duplicate');
    assert.equal(screen.getByText('Confirm Void').disabled, false);
    const search = screen.getByLabelText('Search receipts');
    fill(search, 'missing-9999999');
    await screen.findByText(/No receipts match/);
    assert.equal(screen.queryByText('Confirm Void'), null);
    assert.equal(screen.queryByText('Process Return & Issue Credit'), null);
    fill(search, '');
    assert.equal(screen.queryByText('View Receipt'), null);
    const select = async () => fireEvent.click(await screen.findByRole('button', {name: new RegExp(sale.receiptNo)}));
    await select();
    assert.equal((await screen.findAllByRole('checkbox'))[0].checked, false);
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fill(screen.getByLabelText('Filter receipts by branch'), sale.storeId);
    await screen.findByText('Select a receipt to start an exchange');
    assert.equal(screen.queryByText('View Receipt'), null);
    assert.deepEqual(await readLedger(), before);
    await select();
    fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
    const submit = await screen.findByText('Process Return & Issue Credit');
    const put = IDBObjectStore.prototype.put;
    const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
      if (this.name === 'syncOutbox') throw new DOMException('Simulated quota error', 'QuotaExceededError');
      return put.apply(this, args);
    });
    fireEvent.click(submit);
    await screen.findByText(/Change not saved/);
    assert.deepEqual(await readLedger(), before);
    fault.mock.restore();
    fireEvent.click(submit);
    fireEvent.click(submit);
    await screen.findByText(/^Processed EX-/);
    const after = await readLedger();
    const posted = after.exchanges.filter(e => e.originalSaleId === sale.id);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].creditOffsetCents, debt);
    assert.equal(after.customers.find(c => c.id === buyer.id).creditBalanceCents, buyer.creditBalanceCents - debt);
    const voucher = after.storeCredits.filter(v => v.sourceExchangeId === posted[0].id);
    assert.equal(voucher.length, 1);
    assert.equal(voucher[0].remainingCents, 10000);
    const invoice = after.sales.find(s => s.id === sale.id);
    assert.deepEqual(invoice.receipt, sale.receipt);
    assert.deepEqual(invoice.tenders, sale.tenders);
    assert.equal(invoice.items[0].returnedQty, 1);
    assert.deepEqual(after.sales.filter(s => s.id !== sale.id), before.sales.filter(s => s.id !== sale.id));
  } finally { close(); }
});

test('a scanner sale interrupted before commit reopens for review without posting a payment', async () => {
  const close = mount(container);
  await screen.findByText('Sign in to open register');
  await enterPin('4851');
  await screen.findByText('Attach customer by phone');
  const before = await readLedger();
  const item = before.variants.find(v => v.stockQty >= 2);
  for (const key of ['9', '9']) fireEvent.keyDown(window, { key });
  fireEvent.blur(window);
  for (const key of [...item.barcode, 'Enter']) fireEvent.keyDown(window, { key });
  await click(/^Charge /);
  await click('Add Payment Line');
  close();
  await waitFor(() => assert.equal(held, false));
  const reopen = mount(container);
  await screen.findByText('Sign in to open register');
  await enterPin('4851');
  await screen.findByText('Check interrupted payment');
  const interrupted = await readLedger();
  assert.deepEqual(interrupted.sales, before.sales);
  assert.deepEqual(interrupted.variants, before.variants);
  assert.equal(interrupted.heldSales.filter(h => h.checkout).length, 1);
  await click('Review payment');
  assert.equal(screen.queryByText(/^Cash received · Finish sale/), null);
  await click('Add Payment Line');
  await click(/^Complete Sale/);
  await screen.findByText('New Sale');
  const after = await readLedger();
  assert.equal(after.sales.length, before.sales.length + 1);
  assert.equal(after.heldSales.some(h => h.checkout), false);
  assert.equal(after.variants.find(v => v.id === item.id).stockQty, item.stockQty - 1);
  reopen();
  await waitFor(() => assert.equal(held, false));
});

test('cash shortcut keeps change on a failed write and a double retry posts just once', async t => {
  const close = mount(container);
  try {
    await screen.findByText('Sign in to open register');
    await enterPin('4851');
    await screen.findByText('Attach customer by phone');
    const before = await readLedger();
    const item = before.variants.find(v => v.stockQty > 0);
    let clock = 1000;
    const scan = (code, pauseAt, delay) => {
      [...code, 'Enter'].forEach((key, i) => {
        clock += i === pauseAt ? delay : 5;
        const event = new window.KeyboardEvent('keydown', { key });
        Object.defineProperty(event, 'timeStamp', { value: clock });
        fireEvent(window, event);
      });
    };
    scan('x' + item.barcode, 1, 350);
    await screen.findByText(/Scan interrupted/);
    assert.equal(screen.queryByText('Subtotal (1 item)'), null);
    scan(item.barcode, 3, 150);
    await screen.findByText('Subtotal (1 item)');
    await click(/^Charge /);
    const amount = await screen.findByLabelText(/^Cash received/);
    const due = Number(amount.value);
    fill(amount, '1.00');
    assert.equal(screen.queryByText(/^Cash received · Finish sale/), null);
    fill(amount, (due + 50).toFixed(2));
    const staged = await readLedger();
    const put = IDBObjectStore.prototype.put;
    const fault = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
      if (this.name === 'syncOutbox') throw new DOMException('Storage full', 'QuotaExceededError');
      return put.apply(this, args);
    });
    const finish = screen.getByText(/^Cash received · Finish sale/);
    fireEvent.click(finish);
    fireEvent.click(finish);
    await screen.findByText(/Sale not saved/);
    assert.deepEqual(await readLedger(), staged);
    fault.mock.restore();
    const retry = screen.getByText(/^Retry Save/);
    fireEvent.click(retry);
    fireEvent.click(retry);
    await screen.findByText('New Sale');
    const after = await readLedger();
    assert.equal(after.sales.length, before.sales.length + 1);
    const sale = after.sales.find(row => !before.sales.some(old => old.id === row.id));
    assert.equal(sale.tenders.length, 1);
    assert.equal(sale.tenders[0].changeCents, 5000);
    assert.equal(sale.tenders[0].receivedCents, sale.grandTotalCents + 5000);
    assert.equal(after.variants.find(v => v.id === item.id).stockQty, item.stockQty - 1);
    assert.equal(after.movements.filter(m => m.referenceId === sale.receiptNo).length, 1);
    assert.equal(after.heldSales.some(h => h.checkout), false);
  } finally { close(); }
  await waitFor(() => assert.equal(held, false));
});

test('starter-only legacy profiles preserve records and cannot reopen registration', async t => {
  const db = await openDB('soledesk-pos-db');
  await db.put('meta', createSeedDatabase().settings, 'settings');
  db.close();
  const before = await readLedger();
  const close = mount(container);
  t.after(close);
  await screen.findByText('Existing register found');
  assert.equal(screen.queryByText('Create shop'), null);
  assert.equal(screen.queryByText('Unlock Counter'), null);
  assert.deepEqual(await readLedger(), before);
});
