import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReceiptModal } from '../src/components/ReceiptModal';
import { useBarcodeScanner } from '../src/hooks/useBarcodeScanner';

const settings = {
  defaultTaxRateBps: 0, currencySymbol: 'Rs. ', currencyCode: 'LKR', receiptWidth: '80mm', primarySizeScale: 'EU',
  storeName: 'SoleDesk • TEST ONLY', receiptFooter: 'Device check only • No payment taken',
};
const sale = {
  receiptNo: 'TEST-260101-0012', status: 'COMPLETED', createdAt: new Date().toISOString(),
  cashierName: 'Test operator', taxCents: 0, subtotalCents: 200000, grandTotalCents: 200000,
  items: [{variantId: 'sample', styleName: 'Sample runner', colorway: 'Black', euSize: 42,
    width: 'Regular', productType: 'FOOTWEAR', qty: 2, lineTotalCents: 200000}],
  tenders: [{id: 'test', method: 'CASH', amountCents: 200000, receivedCents: 250000, changeCents: 50000}],
};

function Check() {
  const [preview, show] = useState(false);
  const [count, setCount] = useState(0);
  const [start, arm] = useState(null);
  const [result, report] = useState('');
  useBarcodeScanner(code => {
    if (code !== sale.receiptNo) {
      report('Different code. Check the scanner keyboard layout and scan the test slip again.');
      return;
    }
    setCount(n => n + 1);
    report(start ? 'Matched again after ' + Math.round((Date.now() - start) / 1000) + ' seconds.' : 'Receipt code matched.');
    arm(null);
  }, !preview);
  return <>
    <main inert={preview}>
      <small>SOLEDESK &nbsp; / &nbsp; OFFLINE TEST</small>
      <h1>Check your counter</h1>
      <p>Use sample paper only. This file has no shop database or payment connection. Refresh to reset.</p>
      <section>
        <h2>1 &nbsp; Print a sample receipt</h2>
        <p>Choose 58 mm, 80 mm or A4. Match the printer paper size, use 100% scale and turn off browser headers and footers.</p>
        <button onClick={() => show(true)}>Open receipt</button>
        <p>Check both edges and the barcode. You should see Rs. 2,500 received and Rs. 500 change. Choose Done after printing.</p>
      </section>
      <section>
        <h2>2 &nbsp; Scan the printed barcode</h2>
        <p>Set the scanner to keyboard mode with Enter at the end. Scan twice. Each scan should add one match.</p>
        <output aria-live="polite">{count} matches · {result || 'Ready to scan'}</output>
      </section>
      <section>
        <h2>3 &nbsp; Try again after sleep</h2>
        <p>Leave this file open. Start the timer, put the computer to sleep, wake it and scan the same slip. The timer measures elapsed time only.</p>
        <button disabled={!count || !!start} onClick={e => {
          e.currentTarget.blur();
          arm(Date.now());
          report('Waiting for the next scan…');
        }}>{start ? 'Timer running' : 'Start timer'}</button>
      </section>
    </main>
    {preview && <ReceiptModal settings={settings} sale={sale} onClose={() => show(false)} />}
  </>;
}
createRoot(document.getElementById('root')).render(<Check />);
