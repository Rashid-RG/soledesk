import { issuer } from '../storage/licensing';
import { verifyRelease } from '../updates/signed';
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
  const [configure,setConfigure]=useState(false);
  const [pendingPublisher,setPendingPublisher]=useState<Release>();
  const [publisher,setPublisher]=useState('');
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
    setPendingPublisher(undefined);
    setPublisher('');
    try {
      const { active } = await workingRelease();
      const candidate = await latest();
      const order = compareRelease(candidate, active);
      if (order > 0) {
        if (!issuer && candidate.issuer) {
          setPendingPublisher(candidate);
          setMessage('To move to managed licensing, select public.pem received separately from the publisher. Evaluation rollback will be unavailable.');
          return;
        }
        await verifyRelease(candidate,issuer);
        setTarget(candidate);
      }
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

  async function trustPublisher(file:File,candidate:Release) {
    setChecking(true);
    try {
      if (file.size>2048) throw Error();
      const match=/^-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----$/.exec((await file.text()).trim());
      if (!match) throw Error();
      const key=match[1].replace(/\s/g,'');
      await verifyRelease(candidate,key);
      setPublisher(key);
      setPendingPublisher(undefined);
      setTarget(candidate);
      setMessage('Verified managed release · '+candidate.version+' · Evaluation rollback will be unavailable.');
    } catch {
      setMessage('Publisher verification failed. Check the separate public key and release.');
    } finally { setChecking(false); }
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
      {issuer && <div className="p-3 rounded-lg bg-slate-50 space-y-2">
        <strong>Automatic updates {release.automatic?'on':'off'}</strong>
        <p>Signed app releases only. Checks run while signed out with shifts closed and a backup folder connected. Linked branches require a manual switch. Rollback pauses automatic updates.</p>
        <button className={secondary} onClick={()=>setConfigure(true)}>{release.automatic?'Pause':'Enable'} automatic updates</button>
        {release.notice && <p role="status">{release.notice}</p>}
      </div>}
      {configure && <ManagerPinModal title="Automatic updates" pinLabel="Owner PIN"
        description={release.automatic?'Pause automatic installation on this counter.':'Allow verified app updates on this idle counter.'}
        verifyPin={pin=>release.configure(!release.automatic,pin)}
        onApproved={()=>setConfigure(false)} onClose={()=>setConfigure(false)}/>}
      <button className={secondary} disabled={checking || !ready} onClick={check}>Check for updates</button>
      {message && <p role="status">{message}</p>}
      {pendingPublisher && <label className="block">Publisher public key
        <input type="file" accept=".pem" disabled={checking} className="block max-w-full mt-2" onChange={e=>{
          const file=e.target.files?.[0];
          e.target.value='';
          if (file) void trustPublisher(file,pendingPublisher);
        }}/>
      </label>}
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
      pinLabel="Owner PIN" verifyPin={pin => release.apply(approval.release, approval.rollback, pin, publisher)}
      onApproved={() => setApproval(undefined)} onClose={() => setApproval(undefined)} />}
  </section>;
}
