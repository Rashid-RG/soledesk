import React, { useRef, useState } from 'react';
import { Store } from 'lucide-react';
import { createShop } from '../data/shop';
import { newPinError } from '../domain/pinCrypto';
import { commitSnapshot, RegisterChangedError, type StoredRegister } from '../storage/idbStore';

const field = 'mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100';

export function ShopSetup({ onCreated, onRecover }: { onRecover: () => void; onCreated: (store: StoredRegister) => void }) {
  const [shop, setShop] = useState('');
  const [owner, setOwner] = useState('');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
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
      onCreated(await commitSnapshot(null, emptyShop));
    } catch (err) {
      setError(err instanceof RegisterChangedError ? 'A shop already exists. Reload to sign in.' :
        'Could not save your shop. Check local storage and try again.');
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 flex items-center justify-center text-slate-900">
      <form onSubmit={submit} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 sm:p-9 shadow-sm">
        <div className="flex items-center gap-2 font-bold text-teal-700"><Store size={22} /> SoleDesk</div>
        <h1 className="mt-5 text-2xl font-bold tracking-tight">Set up your shop</h1>
        <p className="mt-2 text-sm text-slate-600">Start with one empty branch on this device. You can add staff, tax details and payment methods later in Settings.</p>
        <fieldset disabled={saving} className="mt-6 space-y-4 text-sm font-medium">
          <label className="block">Shop name
            <input className={field} required maxLength={100} autoComplete="organization"
              value={shop} onChange={e => setShop(e.target.value)} />
          </label>
          <label className="block">Owner name
            <input className={field} required maxLength={80} autoComplete="name"
              value={owner} onChange={e => setOwner(e.target.value)} />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label>Owner PIN
              <input className={field} type="password" required inputMode="numeric" maxLength={8}
                autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value)} />
            </label>
            <label>Confirm PIN
              <input className={field} type="password" required inputMode="numeric" maxLength={8}
                autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} />
            </label>
          </div>
          <p className="text-xs font-normal text-slate-600">Use 6 to 8 digits. Keep this PIN private. You’ll need it to sign in and manage staff.</p>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <button type="submit" className="min-h-12 w-full rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-60">
            {saving ? 'Saving shop…' : 'Create shop'}
          </button>
          <button type="button" className="w-full py-1 text-teal-800 font-semibold" onClick={onRecover}>
            Recover an existing shop
          </button>
        </fieldset>
      </form>
    </main>
  );
}
