import { ClaimPending, cloudPreview, recoverCloud } from '../storage/cloud';
import React, { useState } from 'react';
import { newPinError } from '../domain/pinCrypto';
import { previewRecovery, readFile, recoverEmpty, type Backup } from '../storage/backup';
import type { StoredRegister } from '../storage/idbStore';

export const field = 'block mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base font-normal';
export const primary = 'rounded-lg bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50';
export const secondary = 'rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';

export function BackupSummary({ value }: { value: Backup }) {
  const { data, savedAt, totals } = value;
  let date=new Date(savedAt).toISOString();
  try { date=new Date(savedAt).toLocaleString('en-GB',{timeZone:data.settings.timezone || 'Asia/Colombo',timeZoneName:'short'}); }
  catch { /* Use UTC for legacy backups with an unknown time zone. */ }
  return <div className="rounded-lg bg-teal-50 p-4 text-sm text-teal-950 space-y-1">
    <div className="font-semibold">Verified · {data.settings.shopName || data.settings.storeName}</div>
    <p>{date} · Revision {value.revision}</p>
    <p>{data.sales.length} invoices · {data.customers.length} customers · {totals.stock} units</p>
    <p>{data.purchaseOrders.length} purchase orders · {data.shifts.length} shifts</p>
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
  const [pending,setPending]=useState(false);
  const [cloud,setCloud]=useState(false);
  const [url,setUrl]=useState('');
  const [ticket,setTicket]=useState('');
  const [file, setFile] = useState<File>();
  const [review, setReview] = useState<{ bytes?: Uint8Array<ArrayBuffer>; checksum?:string; backup: Backup }>();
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
        if (cloud) {
          setReview(await cloudPreview(url,ticket,code));
          return;
        }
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
        props.onRecovered(cloud ? await recoverCloud(url,ticket,code,review.checksum!,name,pin) :
          await recoverEmpty(review.bytes!, code, name, pin));
      }
    } catch (err) {
      if (err instanceof ClaimPending) setPending(true);
      setError(err instanceof Error ? err.message : 'Recovery failed. Keep your backup and retry.');
    } finally {
      setBusy(false);
    }
  }

  if (pending) return <main className="min-h-screen grid place-items-center p-5 bg-slate-50">
    <section className="max-w-md space-y-4 rounded-xl bg-white p-6">
      <h1 className="font-bold">Finish device activation</h1>
      <p role="alert">{error}</p>
      <button className={primary} onClick={()=>location.reload()}>Retry activation</button>
    </section>
  </main>;
  return <main className="min-h-screen bg-slate-50 px-4 py-10 flex items-center justify-center">
    <form className="w-full min-w-0 max-w-lg rounded-2xl bg-white p-4 sm:p-7 shadow-sm border border-slate-200" onSubmit={submit}>
      <p className="text-xs font-bold text-teal-800 mb-1">SoleDesk · RS Nextward · TEST</p>
      <h1 className="text-xl font-semibold mb-4">{props.reset ? 'Reset owner PIN' : 'Recover your shop'}</h1>
      {done ? <div className="space-y-4">
        <p>Owner PIN changed. Sign in with your new PIN and issue a new recovery key in Settings.</p>
        <button type="button" className={primary} onClick={props.onCancel}>Back to sign-in</button>
      </div> : <fieldset disabled={busy} className="space-y-4 text-sm text-slate-700 min-w-0">
        {!props.reset && <div className="flex gap-3 bg-slate-50 p-3 rounded-lg">
          <span className={!review?'font-bold text-teal-800':''}>1 · Verify a copy</span>
          <span className={review?'font-bold text-teal-800':''}>2 · Check and restore</span>
        </div>}
        {!review && <>
          {!props.reset && <div className="flex gap-2 flex-wrap">
            {[false,true].map(mode=><button key={String(mode)} className={mode===cloud?primary:secondary} type="button"
              aria-pressed={mode===cloud} onClick={()=>{if(mode===cloud)return;setCloud(mode);setError('');setFile(undefined);setTicket('');setCode('');}}>
              {mode?'Cloud backup':'Local backup'}
            </button>)}
          </div>}
          {props.reset ? <p>Use the private recovery key you saved in Settings. You can use it once to reset the owner PIN.</p>
            : cloud ? <div className="space-y-3">
                <p>Use the trusted relay and one-use replacement ticket. Keep the old device stopped. Sales made after the last upload must be reconciled separately.</p>
                <label className="block">Relay URL<input className={field} required type="url" value={url}
                  onChange={e=>setUrl(e.target.value.trim())}/></label>
                <label className="block">Replacement ticket<input className={field} required type="password"
                  autoComplete="off" value={ticket} onChange={e=>setTicket(e.target.value.trim())}/></label>
              </div>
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
          {!cloud && <button type="button" className={secondary} onClick={()=>{
            setReview(undefined);setFile(undefined);setCode('');setError('');setName('');setPin('');setRepeat('');
          }}>Choose another backup</button>}
          {cloud && <div className="bg-amber-50 p-3 rounded-lg">
            <p className="font-semibold">Branch · {review.backup.data.settings.storeName}</p>
            <p>{review.backup.data.shifts.filter(s=>s.status==='OPEN').length} open shifts · {review.backup.data.heldSales.length} held baskets</p>
            <label className="block mt-2"><input type="checkbox" required/> I checked the totals and stopped the old register.</label>
          </div>}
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
            review ? (cloud?'Restore and claim device':'Restore shop') : 'Verify backup'}</button>
          <button type="button" className={secondary} onClick={props.onCancel}>Cancel</button>
        </div>
      </fieldset>}
    </form>
  </main>;
}
