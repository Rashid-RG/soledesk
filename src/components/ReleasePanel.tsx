import React, { useEffect, useState } from 'react';
import { usePOS } from '../context/POSContext';
import { desktopCounter, usePWAInstall } from '../hooks/usePWAInstall';
import { compareRelease, latest, verifyCache, type Release } from '../updates/releases';
import { appVersion, workingRelease } from '../updates/runtime';
import { ManagerPinModal } from './ManagerPinModal';
import { primary, secondary } from './Recovery';

export function ReleasePanel() {
  const { release } = usePOS();
  const { install, isInstallable, isInstalled, hint, busy } = usePWAInstall();
  const [previous, setPrevious] = useState<Release>();
  const [target, setTarget] = useState<Release>();
  const [approval, setApproval] = useState<{ release: Release; rollback: boolean }>();
  const [status, setStatus] = useState('Checking offline files…');
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      if (!navigator.serviceWorker?.controller) throw new Error();
      const state = await workingRelease();
      await verifyCache(state.active);
      if (!mounted) return;
      setStatus('Offline files verified');
      setReady(true);
      setPrevious(state.previous);
      if (state.trial) setMessage('The last switch did not finish. The working version is still active.');
    })().catch(() => {
      if (mounted) setStatus('Offline files unavailable. Keep site data and reopen online.');
    }).finally(() => { if (mounted) setChecking(false); });
    return () => { mounted = false; };
  }, []);

  async function check() {
    setChecking(true);
    setMessage('Checking for a newer TEST version…');
    setTarget(undefined);
    try {
      const { active } = await workingRelease();
      const candidate = await latest();
      const order = compareRelease(candidate, active);
      if (order > 0) setTarget(candidate);
      setMessage(order === 0 ? 'This version is up to date.' : order < 0 ?
        'The server has an older version. This counter will keep its current version.' :
        'Available · ' + candidate.version);
    } catch (error) {
      setMessage(error instanceof Error && !(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError) ? error.message :
        'Update check unavailable. Check your connection. This app can still work offline.');
    } finally {
      setChecking(false);
    }
  }

  return <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-sm text-slate-700">
    <div>
      <h2 className="text-lg font-semibold text-slate-900">Windows counter</h2>
      <p className="font-medium mt-1">SoleDesk {appVersion}</p>
      <p role="status" className={ready ? 'text-teal-800' : 'text-slate-600'}>{status}</p>
    </div>
    {desktopCounter ? <p>Use your SoleDesk TEST shortcut every time. After installing a newer package, check for updates below to switch versions.</p> : isInstalled ? <p>Installed on this device</p> : <>
      <p>Use the same browser profile and shop address each time. Keep site data when removing a shortcut.</p>
      {isInstallable ? <button className={primary} disabled={!ready || busy} onClick={install}>Install SoleDesk</button> :
        <p>In Edge or Chrome, use the install icon in the address bar or the browser’s Apps menu.</p>}
      {hint && <p role="status">{hint}</p>}
    </>}
    <div className="border-t pt-4 space-y-3">
      <h3 className="font-semibold text-slate-900">App updates</h3>
      <p>Switch after closing the shift. SoleDesk verifies a fresh backup, restarts and asks you to sign in. Switching versions keeps the current shop records.</p>
      <button className={secondary} disabled={checking || !ready} onClick={check}>Check for updates</button>
      {message && <p role="status">{message}</p>}
      {(target || previous) && release.blocked && <p className="text-amber-900">{release.blocked}</p>}
      <div className="flex flex-wrap gap-2">
        {target && <button className={primary} disabled={!!release.blocked || checking}
          onClick={() => setApproval({release: target, rollback: false})}>Update to {target.version}</button>}
        {previous && <button className={secondary} disabled={!!release.blocked || checking}
          onClick={() => setApproval({release: previous, rollback: true})}>Roll back to {previous.version}</button>}
      </div>
    </div>
    {approval && <ManagerPinModal title={approval.rollback ? 'Roll back app' : 'Update app'}
      description={'Switch to ' + approval.release.version + ' and sign in again. Current sales and stock will be kept.'}
      pinLabel="Owner PIN" verifyPin={pin => release.apply(approval.release, approval.rollback, pin)}
      onApproved={() => setApproval(undefined)} onClose={() => setApproval(undefined)} />}
  </section>;
}
