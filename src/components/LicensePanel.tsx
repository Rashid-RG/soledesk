import React, { useState } from 'react';
import { usePOS } from '../context/POSContext';
import { dateLabel, type Grant } from '../domain/license';
import { ManagerPinModal } from './ManagerPinModal';
import { field, primary, secondary } from './Recovery';

export function LicensePanel({ openBackups }: { openBackups: () => void }) {
  const { licensing, backup, db } = usePOS();
  const { status, shop } = licensing;
  const [pending, setPending] = useState<{ grant: Grant; text: string }>();
  const [approval, setApproval] = useState<'request' | 'apply'>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reading, setReading] = useState(false);

  async function review(file: File) {
    setPending(undefined);
    setNotice('');
    setError('');
    setReading(true);
    try {
      if (!file.size || file.size > 8192) throw new Error('Select a counter.solelicense file up to 8 KiB.');
      const text = await file.text();
      setPending({ text, grant: await licensing.review(text) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the license.');
    } finally { setReading(false); }
  }

  async function confirm(pin: string) {
    if (approval === 'request') {
      const request = await licensing.request(pin);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([request], {type: 'application/json'}));
      link.download = 'SoleDesk-' + shop!.slice(0, 8) + '.solerequest';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      setNotice('Send only the .solerequest file to the publisher. Keep the recovery key private.');
    } else if (pending) {
      await licensing.apply(pending.text, pin);
      setPending(undefined);
      setNotice('License saved on this counter. You can continue offline.');
    }
  }

  return <section className="max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-sm text-slate-700">
    <div className="flex flex-wrap justify-between gap-3">
      <h2 className="text-lg font-semibold text-slate-900">Shop subscription</h2>
      <strong className="bg-teal-50 text-teal-900 px-3 py-1 rounded-lg">{status.label}</strong>
    </div>
    <p>{db.settings.shopName || db.settings.storeName} · One counter</p>
    {!licensing.managed ? <p>This evaluation build has no TEST issuer. Ask the publisher for the licensing-enabled build to activate a subscription.</p> :
      <>
        {status.grant && <p className="break-words">Plan · {status.grant.plan} · Revision {status.grant.serial}<br />
          Subscription · {status.grant.subscription}</p>}
        {status.until && <p>Term ends · {dateLabel(status.until)}</p>}
        {status.message && <p role="status" className="text-amber-900 font-semibold">{status.message}</p>}
        {shop && <p className="text-xs break-all">Shop ID · {shop}<br />Counter · {status.deviceLabel}</p>}
        {status.replacement && <p>Keep the previous counter out of use. Ask the publisher to move your remaining term using the new request and your separate owner transfer file.</p>}
        {!backup.canReset || !shop ? <button className={primary} onClick={openBackups}>Set up owner recovery first</button> :
          <div className="border-t pt-4 space-y-3">
            <p>For activation, renewal or cancellation, send the publisher a counter request. It contains IDs and public keys only. No payment is taken here.</p>
            <button className={secondary} onClick={() => { setNotice(''); setApproval('request'); }}>Download counter request</button>
            <label className="block font-medium">Select signed license
              <input type="file" accept=".solelicense" className={field} disabled={reading} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void review(file);
              }} />
            </label>
            {pending && <div className="p-4 rounded-lg bg-slate-50 space-y-3">
              <strong>Verified · {pending.grant.plan} · {pending.grant.status} · Revision {pending.grant.serial}</strong>
              <p>Term ends {dateLabel(pending.grant.until)}.</p>
              {pending.grant.status === 'retired' && <p>This will stop new shifts on this counter.</p>}
              <button className={primary} onClick={() => setApproval('apply')}>Apply license</button>
            </div>}
            {error && <p role="alert" className="text-red-700">{error}</p>}
            {notice && <p role="status" className="text-teal-800">{notice}</p>}
          </div>}
        <p className="text-xs text-slate-600">Renewal is manual. Active subscriptions have seven days of grace after the term. Cancellation ends access at the paid date. You can finish a shift and access records, backups and recovery after expiry.</p>
      </>}
    {approval && <ManagerPinModal title={approval === 'request' ? 'Authorize request' : 'Apply signed license'}
      description="Confirm the shop owner PIN for this counter." pinLabel="Owner PIN"
      verifyPin={confirm} onApproved={() => setApproval(undefined)} onClose={() => setApproval(undefined)} />}
  </section>;
}
