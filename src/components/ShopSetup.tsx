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
  const [address,setAddress]=useState('');
  const [phone,setPhone]=useState('');
  const pinProblem=newPinError(pin);
  const identity=!!shop.trim() && !!owner.trim();
  const secure=!pinProblem && pin===confirmation;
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
      const branch=emptyShop.settings.stores[0];
      emptyShop.settings.storeAddress=branch.address=address.trim();
      emptyShop.settings.storePhone=branch.phone=phone.trim();
      onCreated(await commitSnapshot(null, emptyShop));
    } catch (err) {
      setError(err instanceof RegisterChangedError ? 'A shop already exists. Reload to sign in.' :
        'Could not save your shop. Check local storage and try again.');
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <main className="welcome-screen">
      <form className="welcome-card" onSubmit={submit} onChange={()=>setError('')}>
        <aside>
          <div className="setup-brand"><img src="/icon.svg" alt=""/><div>SoleDesk<small>RS Nextward</small></div></div>
          <p className="edition-label">{issuer ? TRIAL / DAY + '-day trial · One counter' : 'Evaluation only · No activation'}</p>
          <ol className="welcome-guide" aria-label="New shop checklist">
            <li data-done={identity}><b>{identity?'✓':'1'}</b><span>Shop and owner<small>{identity?shop.trim():'Use the name for your receipts'}</small></span></li>
            <li><b>2</b><span>Paper and sizes<small>{paper.toUpperCase()} · {scale.replace('_',' ')} · LKR</small></span></li>
            <li data-done={secure}><b>{secure?'✓':'3'}</b><span>Protect your sign-in<small>{secure?'PINs match':'Use a private owner PIN'}</small></span></li>
          </ol>
          <div className="welcome-existing">
            <strong>Moving to a new counter?</strong>
            <p>Use your protected backup and recovery key to keep the original shop.</p>
            <button type="button" disabled={saving} onClick={onRecover}>{tr("Recover an existing shop")}</button>
          </div>
          <small>TEST · {appVersion} · Use sample data only</small>
        </aside>
        <div className="welcome-form">
        <LanguagePicker />
        <h1 className="text-2xl font-bold tracking-tight">{tr("Set up your shop")}</h1>
        <p className="mt-2 text-sm text-slate-600">{tr("Start with one empty branch on this device. You can add staff, tax details and payment methods later in Settings.")}</p>
        <fieldset disabled={saving} className="mt-4 space-y-3 text-sm font-medium min-w-0">
          <div className="welcome-pair">
          <label className="block">{tr("Shop name")}
            <input className={field} required maxLength={100} autoComplete="organization"
              value={shop} onChange={e => setShop(e.target.value)} />
          </label>
          <label className="block">{tr("Owner name")}
            <input className={field} required maxLength={80} autoComplete="name"
              value={owner} onChange={e => setOwner(e.target.value)} />
          </label>
          </div>
          <details className="rounded-lg bg-teal-50 p-3 text-sm text-teal-950">
            <summary className="cursor-pointer">Receipt details · Sri Lanka · LKR · Colombo · {scale.replace('_',' ')} · {paper.toUpperCase()}</summary>
            <div className="welcome-pair mt-3">
              <label>Receipt address (optional)<input className={field} maxLength={180} value={address} onChange={e=>setAddress(e.target.value)}/></label>
              <label>Shop phone (optional)<input className={field} type="tel" maxLength={32} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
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
          {!error && pin && pinProblem && pin.length>=6 && <p className="text-xs text-amber-800">{tr(pinProblem)}</p>}
          {!error && confirmation && !secure && pin!==confirmation && <p className="text-xs text-amber-800">{tr('The PINs do not match.')}</p>}
          <p className="setup-next">After setup, open <b>Shop trial</b> to protect your records and check your printer.</p>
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
