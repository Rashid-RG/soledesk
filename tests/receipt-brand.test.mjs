import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { ReceiptModal } from '../src/components/ReceiptModal.tsx';
import { mainBranch, registerDefaults } from '../src/data/shop.ts';
import { snapshotReceipt } from '../src/domain/receipt.ts';

function printCopy(shopName, storeName, legacy = false) {
  const branch = mainBranch(storeName, 'Operator');
  const settings = { ...registerDefaults, shopName, stores: [branch], companyName: 'Editable vendor' };
  const createdAt = '2027-01-01T02:00:00Z';
  const sale = {
    receipt: legacy ? undefined : snapshotReceipt(settings, branch, createdAt),
    storeId: branch.id, storeName, createdAt, receiptNo: 'TEST-001', invoiceType: 'TAX_INVOICE',
    items: [], tenders: [], taxCents: 0, grandTotalCents: 0, subtotalCents: 0, status: 'COMPLETED',
  };
  settings.shopName = 'Renamed shop';
  branch.name = 'New location';
  const html = renderToStaticMarkup(createElement(ReceiptModal, {sale, settings, onClose() {}}));
  return new JSDOM(html).window.document.querySelector('.receipt-print-target');
}

test('printed tax copy leads with the original registered shop and ends with the RS Nextward mark', () => {
  const paper = printCopy('  Ceylon Step & Co. ', 'Kandy');
  const header = paper.firstElementChild;
  assert.equal(header.firstElementChild.textContent, 'Ceylon Step & Co.');
  assert.equal(header.children[1].textContent, 'Kandy');
  assert.match(header.textContent, /TAX INVOICE/);
  assert.doesNotMatch(paper.textContent, /Renamed shop|New location|Editable vendor/);
  assert.equal(paper.lastElementChild.lastElementChild.textContent, 'Powered by RS Nextward');
  assert.match(paper.textContent, /Thank you for shopping with us\./);
});

test('receipt keeps registered capitalization and avoids duplicate branch titles', () => {
  const header = printCopy('STEP Shoes', ' step shoes ').firstElementChild;
  assert.equal(header.firstElementChild.textContent, 'STEP Shoes');
  assert.equal(header.textContent.match(/step shoes/gi).length, 1);
});

test('legacy receipts use only their recorded identity', () => {
  assert.equal(printCopy(undefined, 'Matara', true).firstElementChild.firstElementChild.textContent, 'Matara');
  assert.equal(printCopy(undefined, '', true).firstElementChild.firstElementChild.textContent, 'Original invoice');
});
