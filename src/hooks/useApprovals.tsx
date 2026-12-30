import React, { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { ManagerPinModal } from '../components/ManagerPinModal';
import {approved,reviewChange} from '../domain/approvals';
import { canSignIn } from '../domain/staff';
import { matchesPin } from '../domain/pinCrypto';
import { checkLimited } from '../storage/idbStore';
import type { Change,RegisterWriter } from '../storage/registerWriter';
import type { HeldSale,OperatorAccount,POSDatabaseSnapshot as DB } from '../types/pos';

interface Request {
  description:string;
  verify:(pin:string)=>Promise<void>;
  finish:(ok:boolean)=>void;
}

export function useApprovals(writer:RegisterWriter,db:MutableRefObject<DB>,session:MutableRefObject<number>,
  locked:boolean,toast:(text:string,tone:'error'|'warn')=>void) {
  const [request,setRequest]=useState<Request>();
  const current=useRef<Request|undefined>(undefined);
  // A payment may be retried after a failed local save. The approval belongs
  // only to this exact draft and session. There is no reusable PIN grant.
  const checkout=useRef(new WeakMap<HeldSale,{session:number;actor:OperatorAccount;manager:OperatorAccount;body:string}>());
  const live=useRef(locked);
  live.current=locked;
  useEffect(()=>{
    if (locked) current.current?.finish(false);
    if (!request) return;
    const timer=setTimeout(()=>request.finish(false),90000);
    return ()=>clearTimeout(timer);
  },[request,locked]);

  const commit=useCallback(async(change:Change)=>{
    if (current.current) return false;
    const base=db.current, start=session.current;
    const s=base.settings, actor=s.operators.find(o=>o.id===s.activeOperatorId);
    try {
      const next=change(base);
      const log=next.auditLogs[0];
      const login=log!==base.auditLogs[0] && log?.action==='OPERATOR_SIGN_IN';
      if (!login && (live.current || !actor || !canSignIn(actor,s))) throw Error('Sign in first.');
      const review=reviewChange(base,next);
      if (review && !review.draft && log.operatorId!==actor?.id) throw Error('Operator changed.');
      let manager:OperatorAccount|undefined;
      if (review && actor) {
        if (actor.role==='manager') manager=actor;
        else {
          const prior=review.checkout && checkout.current.get(review.checkout);
          if (prior && prior.session===start && prior.actor===actor && prior.body===JSON.stringify(review.checkout))
            manager=prior.manager;
          else {
            manager=await new Promise<OperatorAccount|undefined>(resolve=>{
              let verified:OperatorAccount|undefined;
              const ticket:Request={
                description:s.storeName+' · '+actor.name+' · '+review.reason,
                async verify(pin) {
                  await checkLimited('approval','PIN',async()=>{
                    for (const op of s.operators) {
                      if (op.role==='manager' && canSignIn(op,s) && await matchesPin(op.pin,pin)) {
                        verified=op; return true;
                      }
                    }
                    return false;
                  });
                },
                finish(ok) {
                  if (current.current!==ticket) return;
                  current.current=undefined;
                  setRequest(undefined);
                  resolve(ok?verified:undefined);
                },
              };
              current.current=ticket;
              setRequest(ticket);
            });
            if (!manager) return false;
          }
        }
      }
      const approval=review && manager && actor ? approved(base,actor,manager,review.reason) : undefined;
      await writer.transact(prev=>{
        if (prev!==base || start!==session.current || (!login && live.current)) throw Error('Register changed.');
        if (!approval || review?.draft) return next;
        return {...next,auditLogs:[{...log,approval},...next.auditLogs.slice(1)]};
      });
      if (review?.draft && manager && actor) checkout.current.set(review.draft,
        {session:start,manager,actor,body:JSON.stringify(review.draft)});
      if (review?.checkout) checkout.current.delete(review.checkout);
      return true;
    } catch {
      toast('Change not saved. Check local storage and try again.','error');
      return false;
    }
  },[db,writer,session,toast]);
  const dialog=request && <ManagerPinModal title="Approve transaction" description={request.description}
    verifyPin={request.verify} onApproved={()=>request.finish(true)} onClose={()=>request.finish(false)}/>;
  return {commit,dialog};
}
