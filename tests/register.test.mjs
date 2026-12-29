// Production React code with a disposable browser database. No Firebase SDK or network.
import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { openDB } from 'idb';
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

const { screen, fireEvent, within, waitFor } = await import('@testing-library/dom');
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
  await screen.findByText('Sign in to open register');
  const second = mount(other);
  await within(other).findByText('Register already open');
  assert.equal(within(other).queryByText('Register / Setup Shop'), null);
  second();
  first();
  await waitFor(() => assert.equal(held, false));
  const reopen = mount(other);
  await within(other).findByText('Sign in to open register');
  reopen();
  other.remove();
});

const click = async text => fireEvent.click(await screen.findByText(text));
const fill = (el, value) => fireEvent.change(el, { target: { value } });

async function readLedger() {
  const db = await openDB('soledesk-pos-db');
  try {
    const names = ['meta', 'sales', 'variants', 'customers', 'storeCredits', 'movements', 'auditLogs', 'syncOutbox'];
    const tx = db.transaction(names);
    const records = await Promise.all(names.map(async name => [name, await tx.objectStore(name).getAll()]));
    await tx.done;
    return Object.fromEntries(records);
  } finally {
    db.close();
  }
}

test('late checkout abort preserves split payment, retry and double-click save exactly once', async t => {
  const close = mount(container);
  await click('Register / Setup Shop');
  const setup = within(await screen.findByRole('dialog', { name: 'Register and set up shop' }));
  fill(setup.getByPlaceholderText(/Ceylon/), 'Disposable shop');
  await click('Continue to Owner PIN');
  for (const field of await setup.findAllByPlaceholderText('••••')) fill(field, '829481');
  await click('Complete Shop Setup & Open');
  await screen.findByText('Attach customer by phone');
  await waitFor(async () => assert.ok((await readLedger()).meta.some(row => row.setupCompleted)));
  const before = await readLedger();
  const item = before.variants.find(v => v.stockQty >= 2);
  const note = before.storeCredits[0];
  const buyer = before.customers.find(c => c.id === note.customerId);
  await click('Attach customer by phone');
  await click(buyer.name);
  const search = screen.getByPlaceholderText(/Search style/);
  fill(search, item.barcode);
  fireEvent.submit(search.closest('form'));
  await click(/^Charge /);
  await click('Store Credit');
  fill(await screen.findByPlaceholderText('CR-XXXXXX'), note.code);
  const dialog = within(screen.getByRole('dialog', { name: 'Split payment checkout' }));
  const amount = dialog.getAllByRole('textbox').find(input => input.value.includes('.'));
  fill(amount, '100.00');
  await click('Add Payment Line');
  await click('Credit Acct');
  await click('Add Payment Line');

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
  assert.deepEqual(await readLedger(), before);
  fault.mock.restore();

  const retry = screen.getByText(/^Retry Save/);
  fireEvent.click(retry);
  fireEvent.click(retry);
  await screen.findByText('New Sale');
  const after = await readLedger();
  assert.equal(after.sales.length, before.sales.length + 1);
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
