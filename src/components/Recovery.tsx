import React, { useState } from 'react';
import { newPinError } from '../domain/pinCrypto';
import { previewRecovery, readFile, recoverEmpty, type Backup } from '../storage/backup';
import type { StoredRegister } from '../storage/idbStore';

export const field = 'block mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base font-normal';
export const primary = 'rounded-lg bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50';
export const secondary = 'rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';

export function BackupSummary({ value }: { value: Backup }) {
  const { data, savedAt, totals } = value;
  return <div className="rounded-lg bg-teal-50 p-4 text-sm text-teal-950 space-y-1">
    <div className="font-semibold">Verified · {data.settings.shopName || data.settings.storeName}</div>
    <p>{new Date(savedAt).toLocaleString()} · Revision {value.revision}</p>
    <p>{data.sales.length} invoices · {data.customers.length} customers · {totals.stock} units</p>
    {data.auditLogs.some(a=>a.business) && <p>{data.auditLogs.filter(a=>a.business).length} business entries including corrections</p>}
    <p>Original invoices before returns, excluding voids · {data.settings.currencyCode} {(totals.salesCents / 100).toFixed(2)}</p>
  </div>;
}

type Props = { onCancel: () => void } & (
  { onRecovered: (store: StoredRegister) => void; reset?: never } |
  { reset: (code: string, pin: string) => Promise<void>; onRecovered?: never }
);

export function Recovery(props: Props) {
  const [code, setCode] = useState('');
  const [file, setFile] = useState<File>();
  const [review, setReview] = useState<{ bytes: Uint8Array<ArrayBuffer>; backup: Backup }>();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (!props.reset && !review) {
        if (!file) throw new Error('Select a backup.');
        const bytes = await readFile(file);
        setReview({ bytes, backup: await previewRecovery(bytes, code) });
        return;
      }
      const problem = newPinError(pin);
      if (problem) throw new Error(problem);
      if (pin !== repeat) throw new Error('The PINs do not match.');
      if (props.reset) {
        await props.reset(code, pin);
        setCode('');
        setPin('');
        setRepeat('');
        setDone(true);
      } else if (review) {
        props.onRecovered(await recoverEmpty(review.bytes, code, name, pin));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed. Keep your backup and retry.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-10 flex items-center justify-center">
    <form className="w-full max-w-lg rounded-2xl bg-white p-7 shadow-sm border border-slate-200" onSubmit={submit}>
      <h1 className="text-xl font-semibold mb-4">{props.reset ? 'Reset owner PIN' : 'Recover your shop'}</h1>
      {done ? <div className="space-y-4">
        <p>Owner PIN changed. Sign in with your new PIN and issue a new recovery key in Settings.</p>
        <button type="button" className={primary} onClick={props.onCancel}>Back to sign-in</button>
      </div> : <fieldset disabled={busy} className="space-y-4 text-sm text-slate-700">
        {!review && <>
          {props.reset ? <p>Use the private recovery key saved during setup. You can use it once to reset the owner PIN.</p>
            : <label className="block">Latest protected backup
              <input className={field} required type="file" accept=".soledesk" onChange={e => setFile(e.target.files?.[0])} />
            </label>}
          <label className="block">Recovery key
            <input className={field} type="password" autoComplete="off" required value={code}
              onChange={e => setCode(e.target.value)} />
          </label>
        </>}
        {review && <>
          <BackupSummary value={review.backup} />
          <p>Check the shop and totals. Only recover on one counter. Stop using the previous counter and reconcile any later sales before billing.</p>
          <p>Staff accounts stay on the old device. Create your owner account and set up a new recovery key after signing in.</p>
          <label className="block">New owner name
            <input className={field} required maxLength={80} value={name} onChange={e => setName(e.target.value)} />
          </label>
        </>}
        {(review || props.reset) && <div className="grid grid-cols-2 gap-3">
          <label>New owner PIN
            <input className={field} required type="password" autoComplete="new-password" inputMode="numeric"
              maxLength={8} placeholder="6–8 digits" value={pin} onChange={e => setPin(e.target.value)} />
          </label>
          <label>Confirm new PIN
            <input className={field} required type="password" autoComplete="new-password" inputMode="numeric"
              maxLength={8} value={repeat} onChange={e => setRepeat(e.target.value)} />
          </label>
        </div>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" className={primary}>{busy ? 'Checking…' : props.reset ? 'Change owner PIN' :
            review ? 'Restore shop' : 'Verify backup'}</button>
          <button type="button" className={secondary} onClick={props.onCancel}>Cancel</button>
        </div>
      </fieldset>}
    </form>
  </main>;
}
