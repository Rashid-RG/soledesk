import { useLanguage, LanguagePicker } from '../i18n/language';
import type {StoreSettings} from '../types/pos';
import React, { useRef, useState } from 'react';
import { issuer } from '../storage/licensing';
import { DAY, TRIAL } from '../domain/license';
import { appVersion } from '../updates/runtime';
import { createShop } from '../data/shop';
import { newPinError } from '../domain/pinCrypto';
import { commitSnapshot, RegisterChangedError, type StoredRegister } from '../storage/idbStore';

const field = 'mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100';

export function ShopSetup({ onCreated, onRecover }: { onRecover: () => void; onCreated: (store: StoredRegister) => void }) {
  const {tr} = useLanguage();
  const [shop, setShop] = useState('');
  const [owner, setOwner] = useState('');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [scale,setScale]=useState<StoreSettings['primarySizeScale']>('EU');
  const [paper,setPaper]=useState<StoreSettings['receiptWidth']>('80mm');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const problem = !shop.trim() || !owner.trim() ? 'Enter your shop name and your name.'
      : newPinError(pin) ?? (pin !== confirmation ? 'The PINs do not match.' : '');
    setError(problem);
    if (problem) return;
    pending.current = true;
    setSaving(true);
    try {
      const emptyShop = await createShop(shop, owner, pin);
      emptyShop.settings.primarySizeScale=scale;
      emptyShop.settings.receiptWidth=paper;
      onCreated(await commitSnapshot(null, emptyShop));
    } catch (err) {
      setError(err instanceof RegisterChangedError ? 'A shop already exists. Reload to sign in.' :
        'Could not save your shop. Check local storage and try again.');
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 flex items-center justify-center text-slate-900">
      <form onSubmit={submit} className="w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:grid md:grid-cols-[2fr_3fr]">
        <div className="bg-teal-950 p-6 sm:p-9 text-white flex flex-col">
          <div className="flex items-center gap-3 text-xl font-bold">
            <img src="/icon.svg" alt="" className="h-11 w-11" /> SoleDesk
            <span className="rounded bg-teal-800 px-2 py-1 text-xs text-teal-100">TEST</span>
          </div>
          <p className="mt-5 text-sm text-teal-100">{issuer ? TRIAL / DAY + '-day trial · One counter' : 'Evaluation only · No activation'}</p>
          <ol className="hidden md:block my-8 space-y-5 text-sm text-teal-100">
            <li><b className="block text-white">1. Create your shop</b>Use sample data only. Sign in with your owner PIN.</li>
            <li><b className="block text-white">2. Protect your records</b>In Settings → Windows App &amp; Backups, save your recovery key and verify a backup.</li>
            <li><b className="block text-white">3. {issuer ? 'Activate this counter' : 'Explore the register'}</b>
              {issuer ? 'Send the request from Settings → License to your publisher. Keep your key private.' : 'Ask your publisher for a licensed TEST installer before activation.'}</li>
          </ol>
          <button type="button" disabled={saving} className="mt-4 md:mt-auto text-left font-semibold text-sm underline underline-offset-4" onClick={onRecover}>
            {tr("Recover an existing shop")}
          </button>
          <p className="mt-2 text-xs text-teal-100">Replacing a counter? Restore a protected backup instead of creating another shop.</p>
          <p className="mt-6 hidden md:block text-xs text-teal-200">RS Nextward · {appVersion}</p>
        </div>
        <div className="p-6 sm:p-9">
        <LanguagePicker />
        <h1 className="text-2xl font-bold tracking-tight">{tr("Set up your shop")}</h1>
        <p className="mt-2 text-sm text-slate-600">{tr("Start with one empty branch on this device. You can add staff, tax details and payment methods later in Settings.")}</p>
        <fieldset disabled={saving} className="mt-6 space-y-4 text-sm font-medium">
          <label className="block">{tr("Shop name")}
            <input className={field} required maxLength={100} autoComplete="organization"
              value={shop} onChange={e => setShop(e.target.value)} />
          </label>
          <label className="block">{tr("Owner name")}
            <input className={field} required maxLength={80} autoComplete="name"
              value={owner} onChange={e => setOwner(e.target.value)} />
          </label>
          <details className="rounded-lg bg-teal-50 p-3 text-sm text-teal-950">
            <summary className="cursor-pointer">Sri Lanka · LKR · Colombo · {scale.replace('_',' ')} · {paper.toUpperCase()}</summary>
            <div className="grid grid-cols-2 gap-3 mt-3">
              <label>{tr("Default sizes")}<select className={field} value={scale} onChange={e=>setScale(e.target.value as typeof scale)}>
                <option>EU</option><option>UK</option><option value="US_M">US men</option><option value="US_W">US women</option>
              </select></label>
              <label>{tr("Receipt paper")}<select className={field} value={paper} onChange={e=>setPaper(e.target.value as typeof paper)}>
                <option>80mm</option><option>58mm</option><option value="a4">A4</option>
              </select></label>
            </div>
            <p className="mt-2 font-normal">Original box labels such as UK 6½ and 7/8 stay on the product. Check tax settings with the owner before trading.</p>
          </details>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label>{tr("Owner PIN")}
              <input className={field} type="password" required inputMode="numeric" maxLength={8}
                autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value)} />
            </label>
            <label>{tr("Confirm PIN")}
              <input className={field} type="password" required inputMode="numeric" maxLength={8}
                autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} />
            </label>
          </div>
          <p className="text-xs font-normal text-slate-600">{tr("Use 6 to 8 digits. Keep this PIN private. You’ll need it to sign in and manage staff.")}</p>
          {error && <p role="alert" className="text-red-700">{tr(error)}</p>}
          <button type="submit" className="min-h-12 w-full rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-60">
            {saving ? 'Saving shop…' : tr('Create shop')}
          </button>
        </fieldset>
        </div>
      </form>
    </main>
  );
}
