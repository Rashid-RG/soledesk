import {useEffect, useRef, useState} from 'react';
import {issuer} from '../storage/licensing';
import {pauseAutoUpdates, readAutoUpdate, readRegisterRevision} from '../storage/idbStore';
import type {AutomaticBackup} from '../storage/automaticBackup';
import type {RegisterWriter} from '../storage/registerWriter';
import {latest, compareRelease} from '../updates/releases';
import {switchRelease, workingRelease} from '../updates/runtime';
import {verifyRelease} from '../updates/signed';
import {checkUpdateBackup, updateBlock} from '../updates/safety';

export function useAutomaticUpdate(writer:RegisterWriter, backup:AutomaticBackup,
  idle:boolean, switching:React.MutableRefObject<boolean>, setMaintenance:(busy:boolean)=>void) {
  const [enabled,setEnabled]=useState(false);
  const [notice,setNotice]=useState('');
  const nextCheck=useRef(0);

  useEffect(()=>{
    if (!issuer) return;
    let disposed=false;
    void readAutoUpdate().then(value=>{if (!disposed) setEnabled(value);})
      .catch(()=>setNotice('Could not read update preference. Automatic updates are paused.'));
    return ()=>{disposed=true;};
  },[]);

  useEffect(()=>{
    if (!enabled || !issuer || !idle) return;
    let timer:number, stopped=false, activity=0;
    const schedule=()=>{
      clearTimeout(timer);
      activity++;
      timer=window.setTimeout(check,Math.max(10000,nextCheck.current-Date.now()));
    };
    async function check() {
      if (stopped || switching.current || writer.unsaved) return;
      const start=activity, store=writer.current;
      let acquired=false, restarting=false;
      try {
        const state=await workingRelease();
        if (stopped) return;
        if (state.trial || new URL(location.href).searchParams.get('update')==='interrupted') {
          await pauseAutoUpdates();
          setEnabled(false);
          setNotice('Automatic updates paused after an interrupted restart. Check the working version.');
          return;
        }
        const target=await latest();
        if (compareRelease(target,state.active)<=0) {
          setNotice('No newer release found.');
          return;
        }
        await verifyRelease(target,issuer);
        await verifyRelease(state.active,issuer); // retain a signed rollback source
        if (stopped || activity!==start || switching.current || writer.unsaved || writer.current!==store) return;
        acquired=true;
        switching.current=true;
        setMaintenance(true);
        const ready=async()=>{
          const revision=await readRegisterRevision();
          if (revision!==store.revision || writer.current!==store || writer.unsaved || writer.revoked ||
              updateBlock(store,false,false)) throw Error('Register changed.');
        };
        await ready();
        checkUpdateBackup(store,await backup.run());
        await switchRelease(target,false,store.revision,store.protection!.shopId,ready);
        restarting=true;
      } catch {
        if (!stopped || acquired) setNotice('Automatic update deferred. Check the connection, publisher signature and backup folder.');
      } finally {
        if (!stopped || acquired) nextCheck.current=Date.now()+3600000;
        if (acquired && !restarting) {
          switching.current=false;
          setMaintenance(false);
        }
        if (!stopped && !restarting) schedule();
      }
    }
    schedule();
    window.addEventListener('pointerdown',schedule);
    window.addEventListener('keydown',schedule);
    return ()=>{
      stopped=true;
      clearTimeout(timer);
      window.removeEventListener('pointerdown',schedule);
      window.removeEventListener('keydown',schedule);
    };
  },[writer,backup,enabled,idle,switching,setMaintenance]);
  return {enabled,notice,changed(value:boolean) {
    nextCheck.current=0;
    setEnabled(value);
    setNotice('');
  }};
}
