import { RecoveryAlerts, localTime } from './OperationalReview';
import React, { useState } from 'react';
import { usePOS, type RestorePreview } from '../context/POSContext';
import { chooseFolder } from '../storage/automaticBackup';
import { issueCode, readFile } from '../storage/backup';
import { BackupSummary, field, primary, secondary } from './Recovery';
import { ManagerPinModal } from './ManagerPinModal';

export function BackupPanel({onRehearse}:{onRehearse:()=>void}) {
  const { backup, db } = usePOS();
  const { status, configured, canReset, canUndo } = backup;
  const [test,setTest]=useState<string>();
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [approveKey, setApproveKey] = useState(false);
  const [preview, setPreview] = useState<RestorePreview>();
  const [approveRestore, setApproveRestore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState(false);

  async function run(task: () => Promise<void>) {
    if(busy) return;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Check the file or folder and try again.');
      }
    } finally { setBusy(false); }
  }

  function download() {
    void run(async () => {
      const bytes = await backup.download();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      link.download = 'SoleDesk-' + new Date().toISOString().replace(/[:.]/g, '-') + '.soledesk';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    });
  }

  function review(file?: File) {
    void run(async () => {
      setUndo(!file);
      setPreview(await backup.preview(file ? await readFile(file) : undefined));
    });
  }

  return <section className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-700 space-y-4">
    <h2 className="text-lg font-semibold text-slate-900">Backups & recovery</h2>
    <div className="setup-status" aria-label="Backup steps">
      <div>1 · Recovery key<strong>{canReset?'Ready':configured?'Renew key':'Create a key'}</strong></div>
      <div>2 · Local folder<strong>{status.error?'Check folder':status.folder?'Selected':'Choose folder'}</strong></div>
      <div>3 · Verified copy<strong>{status.busy || status.pending?'Checking…':!status.last?'None yet':
        status.last.revision===backup.revision?'Current revision':'Check revision'}</strong></div>
    </div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {code ? <div className="space-y-4">
      <p>Save this private key separately from your backups. It can open your files and reset the owner PIN. It will only be shown here.</p>
      {configured && <p className="text-amber-800">Keep your previous key for older files. Activating this key replaces the previous PIN reset and starts a new backup series.</p>}
      <code className="block rounded-lg bg-slate-100 p-3 break-all font-semibold select-all">{code}</code>
      <label className="block">Confirm the last 8 characters
        <input autoComplete="off" className={field} maxLength={8} value={confirmation}
          onChange={e => setConfirmation(e.target.value.toUpperCase())} />
      </label>
      <div className="flex gap-2">
        <button className={primary} disabled={confirmation !== code.slice(-8)}
          onClick={() => setApproveKey(true)}>Activate recovery</button>
        <button className={secondary} onClick={() => setCode('')}>Cancel</button>
      </div>
      {approveKey && <ManagerPinModal title="Protect this shop" description="Confirm your current owner PIN to activate this key."
        pinLabel="Owner PIN" verifyPin={pin => backup.activate(code, pin)}
        onApproved={() => { setCode(''); setConfirmation(''); setApproveKey(false); }}
        onClose={() => setApproveKey(false)} />}
    </div> : preview ? <div className="space-y-4">
      <h3 className="font-semibold">Review before replacing records</h3>
      <p>This counter · Revision {backup.revision} · {db.purchaseOrders.length} purchase orders · {db.shifts.length} shifts</p>
      <BackupSummary value={preview.backup} />
      <p className="rounded-lg bg-amber-50 text-amber-950 p-3">
        This replaces the current {db.sales.length} invoices and {db.customers.length} customers.
        Changes after the backup will be removed. The register keeps its staff, highest document numbers and one copy for undo.
      </p>
      <div className="flex gap-2">
        <button className={primary} onClick={() => setApproveRestore(true)}>{undo ? 'Undo last restore' : 'Replace records'}</button>
        <button className={secondary} onClick={() => setPreview(undefined)}>Cancel</button>
      </div>
      {approveRestore && <ManagerPinModal title="Confirm replacement" description="Check the backup date and totals first. The counter will lock when finished."
        pinLabel="Owner PIN" verifyPin={preview.approve} onApproved={() => setApproveRestore(false)}
        onClose={() => setApproveRestore(false)} />}
    </div> : <fieldset disabled={busy} className="space-y-4">
      {!canReset && <p>Create a private key to recover your shop and reset a forgotten owner PIN. Keep the key in a safe place away from the counter.</p>}
      <RecoveryAlerts/>
      {configured && <>
        <div className="border-b pb-3 space-y-2">
          {backup.checkedAt && <p role="status">Key verified · {localTime(backup.checkedAt)} SL time</p>}
          {test===undefined ? <button className={secondary} onClick={()=>setTest('')}>Test recovery key</button> : <>
            <p>Unlock an encrypted copy in memory. No records or files will be replaced.</p>
            <input className={field} aria-label="Private recovery key" autoComplete="off" type="password"
              value={test} onChange={e=>setTest(e.target.value)}/>
            <button disabled={!test} className={primary} onClick={()=>void run(async()=>{
              const key=test;
              setTest('');
              await backup.testKey(key);
              setTest(undefined);
            })}>Verify key</button>
            <button className={secondary} onClick={()=>setTest(undefined)}>Cancel key check</button>
          </>}
        </div>
        <div className="space-y-1 bg-slate-50 p-4 rounded-lg break-words">
          <p className="font-semibold">{status.busy ? 'Saving and verifying…' : status.error ? 'Backup needs attention' :
            status.pending ? 'Checking backups…' : status.folder ? 'Automatic backups on' : 'Automatic backups off'}</p>
          {status.error && <p role="alert" className="text-red-700">{status.error}</p>}
          <p>Last verified in folder · {status.last ? localTime(status.last.verifiedAt)+' SL time' : 'No verified file yet'}</p>
          {status.last && <p>Folder revision {status.last.revision} · Counter revision {backup.revision}
            {status.last.revision<backup.revision && ' · Newer changes on this counter'}</p>}
          {status.last && <p className="text-xs">{status.folder} / {status.last.filename}</p>}
        </div>
        <p>Choose a dedicated synced folder or external drive. SoleDesk keeps seven rotating files and verifies each local write. Check your sync provider separately for the off-site copy.</p>
        <div className="flex flex-wrap gap-2">
          <button className={primary} disabled={status.busy}
            onClick={() => void run(async () => backup.save(await chooseFolder()))}>
            {status.folder ? 'Reconnect or change folder' : 'Choose backup folder'}
          </button>
          {status.folder && <button className={secondary} disabled={status.busy} onClick={() => void run(() => backup.save())}>Back up now</button>}
          <button className={secondary} onClick={download}>Download encrypted backup</button>
        </div>
        <div className="pt-4 border-t space-y-2">
          <button type="button" className={secondary} onClick={onRehearse}>Rehearse recovery without replacing records</button>
          <p>To restore on this counter, select a file and compare totals. Only the owner can approve replacement.</p>
          <label className="block font-medium">Verify a backup to restore
            <input type="file" accept=".soledesk" className={field} onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) review(file);
            }} />
          </label>
          {canUndo && <button className={secondary} onClick={() => review()}>Review undo copy</button>}
        </div>
      </>}
      <button className={canReset ? secondary : primary} onClick={() => {
        setError(''); setCode(issueCode()); setConfirmation('');
      }}>{configured ? 'Issue a new recovery key' : 'Create recovery key'}</button>
    </fieldset>}
  </section>;
}
