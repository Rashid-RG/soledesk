import React, { useEffect, useState } from 'react';
import { onTrial } from '../updates/runtime';
import { resumeClaim } from '../storage/cloud';
import { Recovery } from '../components/Recovery';
import { ShopSetup } from '../components/ShopSetup';
import { loadLocalSnapshot, type StoredRegister } from '../storage/idbStore';

export function StorageNotice({ title, message, retry }: {
  title: string;
  message: string;
  retry: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-100 p-5">
      <section role="alert" className="max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        <button type="button" onClick={retry}
          className="mt-5 rounded-lg bg-teal-700 px-5 py-3 text-sm font-semibold text-white">
          Try again
        </button>
      </section>
    </div>
  );
}

// Acquire before reading anything and hold until unmount or browser teardown. No expiry on sleep.
export function RegisterGate({ children }: { children: (store: StoredRegister, created: boolean) => React.ReactNode }) {
  const [store, setStore] = useState<StoredRegister | null>();
  const [recover, setRecover] = useState(false);
  const [created, setCreated] = useState(false);
  const [failure, setFailure] = useState<'busy' | 'storage' | 'unsupported' | 'claim' | null>(null);

  useEffect(() => {
    let active = true;
    let release: () => void;
    const lifetime = new Promise<void>(resolve => { release = resolve; });
    async function start() {
      if (!navigator.locks) {
        setFailure('unsupported');
        return;
      }
      await navigator.locks.request('soledesk-pos-db', { ifAvailable: true }, async lock => {
        if (!active) return;
        if (!lock) {
          setFailure('busy');
          return;
        }
        const initial = await loadLocalSnapshot();
        if (!active) return;
        if (!initial && onTrial()) throw new Error('Expected the existing shop.');
        if (initial?.links?.cloud?.pending && !initial.links.cloud.retired) {
          try { setStore(await resumeClaim(initial)); }
          catch { setFailure('claim'); }
        } else setStore(initial);
        await lifetime;
      });
    }
    void start().catch(() => { if (active) setFailure('storage'); });
    return () => { active = false; release(); };
  }, []);

  if (store?.links?.cloud?.retired) return <StorageNotice title="Device replaced"
    message="This register can no longer trade. Keep the profile to reconcile any unsent sales with the owner."
    retry={()=>window.location.reload()}/>;
  if (failure==='claim') return <StorageNotice title="Waiting for device confirmation"
    message="Connect to the relay and retry from this profile. Keep your local data. Only the first approved register can trade."
    retry={()=>window.location.reload()}/>;
  if (failure) {
    const busy = failure === 'busy';
    return <StorageNotice
      title={busy ? 'Register already open' : 'Billing paused'}
      message={busy
        ? 'Use the other SoleDesk window, or close it and try again here.'
        : failure === 'unsupported'
        ? 'Open SoleDesk over HTTPS in a browser with Web Locks support, such as current Edge or Chrome.'
        : 'SoleDesk could not open local storage. Check browser storage and free space. Keep your site data. If this continues, contact support.'}
      retry={() => window.location.reload()}
    />;
  }
  if (store?.snapshot.settings.network && !store.links) {
    return <StorageNotice title="Branch recovery requires review"
      message="This copy has no register link. Reconcile with the main register before resuming sales. Keep the original profile and backup."
      retry={()=>window.location.reload()}/>;
  }
  if (store === null) {
    if (recover) return <Recovery onCancel={() => setRecover(false)} onRecovered={setStore} />;
    return <ShopSetup onRecover={() => setRecover(true)} onCreated={initial => { setCreated(true); setStore(initial); }} />;
  }
  return store ? children(store, created) : (
    <div role="status" className="flex min-h-screen items-center justify-center">Opening local store database…</div>
  );
}
