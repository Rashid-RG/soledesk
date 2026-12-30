import { matchesBox } from '../domain/registerSearch';
import React, { useRef, useState } from 'react';
import { usePOS } from '../context/POSContext';
import type { StockRow } from '../domain/stockPlan';
import type { StockAction } from '../domain/stockOperations';
import type { POSDatabaseSnapshot } from '../types/pos';
export function useStockPost() {
  const {postStock,pushToast}=usePOS();
  const lock=useRef(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function save(base:POSDatabaseSnapshot,action:StockAction,message:string) {
    if (lock.current) return false;
    lock.current=true;
    setBusy(true);
    setError('');
    try {
      await postStock(base,action,'stock-'+crypto.randomUUID());
      pushToast(message,'ok');
      return true;
    } catch (e) {
      setError(e instanceof Error?e.message:'Check the latest stock and try again.');
      return false;
    } finally { lock.current=false; setBusy(false); }
  }
  return {save,error,setError,busy};
}

export function matches(r:StockRow,query:string) {
  return matchesBox(r.v,r.style,query);
}

export function Item({r}:{r:StockRow}) {
  return <div className="min-w-[160px] break-words">
    <b>{r.style.name}</b>
    <div>{r.v.colorway} · {r.size} · {r.v.width}</div>
    <div className="stock-muted">{r.v.sku}</div>
  </div>;
}
