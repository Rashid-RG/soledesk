import React, { useState } from 'react';
import { usePOS } from '../context/POSContext';
import { money, rates } from '../domain/pricing';
import { dateLabel, type Grant } from '../domain/license';
import { ManagerPinModal } from './ManagerPinModal';
import { field, primary, secondary } from './Recovery';

export function LicensePanel({ openBackups }: { openBackups: () => void }) {
  const { licensing, backup, db } = usePOS();
  const { status, shop } = licensing;
  const [pending, setPending] = useState<{ grant: Grant; text: string }>();
  const [approval, setApproval] = useState<'request' | 'apply'>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'request' | 'saved'>();
  const [reading, setReading] = useState(false);

  async function review(file: File) {
    if(reading) return;
    setPending(undefined);
    setNotice(undefined);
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
      setNotice('request');
    } else if (pending) {
      await licensing.apply(pending.text, pin);
      setPending(undefined);
      setNotice('saved');
    }
  }

  return <section className="max-w-4xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-sm text-slate-700">
    <div className="flex flex-wrap justify-between gap-3">
      <h2 className="text-lg font-semibold text-slate-900">Shop subscription</h2>
      <strong className="bg-teal-50 text-teal-900 px-3 py-1 rounded-lg">{status.label}</strong>
    </div>
    <p>{db.settings.shopName || db.settings.storeName} · One counter · RS Nextward</p>
    <div className="setup-status">
      <div>Current plan<strong>{status.grant?.plan ?? (licensing.managed ? status.label : 'Evaluation')}</strong></div>
      <div>New shifts<strong>{status.allowShift?'Allowed by license':'Blocked by license'}</strong></div>
      <div>Owner recovery<strong>{backup.canReset?'Ready':'Set up a key'}</strong></div>
    </div>
    {!licensing.managed ? <>
      <p>This evaluation build has no TEST issuer. Ask the publisher for the licensing-enabled build to activate a subscription.</p>
      <p>Try the counter with sample data. No subscription starts and no payment is taken here.</p>
      <button className={secondary} onClick={openBackups}>Review backup protection</button>
    </> :
      <>
        <div className="rounded-lg border border-teal-100 bg-teal-50 p-4 space-y-2">
          <h3 className="font-semibold text-teal-900">TEST prices · Examples only</h3>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>Monthly <b>{money(rates.monthly)}</b></span>
            <span>Annual <b>{money(rates.annual)}</b></span>
          </div>
          <p>Setup {money(rates.setup)} on first activation only. No fee for device replacement.
            Confirm the price with your publisher before paying.</p>
        </div>
        {status.grant && <p className="break-words">Plan · {status.grant.plan} · Revision {status.grant.serial}<br />
          Subscription · {status.grant.subscription}</p>}
        {status.until && <p>Term ends · {dateLabel(status.until)}</p>}
        {status.message && <p role="status" className="text-amber-900 font-semibold">{status.message}</p>}
        {shop && <p className="text-xs break-all">Shop ID · {shop}<br />Counter · {status.deviceLabel}</p>}
        {status.replacement && <p>Keep the previous counter out of use. Ask the publisher to move your remaining term using the new request and your separate owner transfer file.</p>}
        {status.grant && status.grant.status!=='retired' && <p>
          {status.grant.status==='cancelled'?'Contact the publisher to resume this subscription. There is no grace period after cancellation.':
            'Renew manually with a new counter request. Review the new term and revision before applying the file.'}
        </p>}
        {!status.grant && (
          <div className="rounded-lg bg-slate-50 p-4 space-y-2">
            <h3 className="font-semibold">{status.replacement ? 'Move your subscription' : 'Activate this counter'}</h3>
            <ol className="list-decimal pl-5 space-y-1">
              <li>{backup.canReset && shop ? 'Owner recovery is ready. Keep your recovery key private.' :
                'Create your owner recovery key, save a backup and return to License.'}</li>
              <li>Download a request and send it to your publisher. Confirm the shop ID and counter shown here.</li>
              <li>Choose the returned .solelicense file, review the dates and approve with your PIN.</li>
              <li>Confirm the revision with your publisher. Save the separate owner transfer file off this device for future replacements.</li>
            </ol>
          </div>
        )}
        {status.grant?.status==='retired' ? <button className={secondary} onClick={openBackups}>Review backups</button> :
        !backup.canReset || !shop ? <button className={primary} onClick={openBackups}>Set up owner recovery first</button> :
          <div className="border-t pt-4 space-y-3">
            <p>The request contains identifiers, public keys, a revision and a signature. No payment is taken here.</p>
            <button className={secondary} onClick={() => { setNotice(undefined); setApproval('request'); }}>Download counter request</button>
            <label className="block font-medium">Select signed license
              <input type="file" accept=".solelicense" className={field} disabled={reading} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void review(file);
              }} />
            </label>
            {pending && <div className="p-4 rounded-lg bg-slate-50 space-y-3">
              <p>Current · {status.grant?.plan ?? status.label} · Revision {status.grant?.serial ?? 0}
                {status.until && ' · '+dateLabel(status.until)}</p>
              <strong>Verified · {pending.grant.plan} · {pending.grant.status} · Revision {pending.grant.serial}</strong>
              <p>Term ends {dateLabel(pending.grant.until)}.</p>
              {pending.grant.status === 'retired' && <p>This will stop new shifts on this counter.</p>}
              <div className="flex flex-wrap gap-2">
                <button className={primary} onClick={() => setApproval('apply')}>Apply license</button>
                <button className={secondary} onClick={()=>setPending(undefined)}>Discard preview</button>
              </div>
            </div>}
            {error && <p role="alert" className="text-red-700">{error}</p>}
            {notice === 'saved' && status.grant &&
              <p>Confirm revision {status.grant.serial} with your publisher.
                {status.grant.serial === status.grant.transferSerial && ' Store your new owner transfer file separately from this counter.'}</p>}
          </div>}
            {notice && <p role="status" className="text-teal-800">{notice === 'request'
              ? 'Send only the .solerequest file to the publisher. Keep the recovery key private.'
              : status.grant?.status === 'retired' ? 'Retirement saved. Use the replacement counter.'
                : 'License saved on this counter. You can continue offline.'}</p>}
        <p className="text-xs text-slate-600">Renewal is manual. Active subscriptions have seven days of grace after the term. Cancellation ends access at the paid date. You can finish a shift and access records, backups and recovery after expiry.</p>
      </>}
    {approval && <ManagerPinModal title={approval === 'request' ? 'Authorize request' : 'Apply signed license'}
      description="Confirm the shop owner PIN for this counter." pinLabel="Owner PIN"
      verifyPin={confirm} onApproved={() => setApproval(undefined)} onClose={() => setApproval(undefined)} />}
  </section>;
}
