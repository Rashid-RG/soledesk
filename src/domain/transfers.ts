import type { POSDatabaseSnapshot as DB, StockTransfer, StockTransferLine, StockMovement, StoreBranch } from '../types/pos';
import { matchesStock } from './catalog';
import { box, codeKey, unsafeVariants, whole } from './stockPlan';

export class BranchError extends Error {}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BranchError(message);
}

export function checkBranches(stores: StoreBranch[]) {
  for (const key of ['id','code','receiptPrefix'] as const) {
    const values = stores.map(s => codeKey(s[key]).replace(/-+$/, ''));
    check(values.every(Boolean) && new Set(values).size === stores.length,
      'Each branch needs its own code and receipt prefix.');
  }
}

export type Dispatch = {fromStoreId:string; toStoreId:string; lines:StockTransferLine[]; note:string; token:string};
export type TransferAction = {kind:'dispatch'; input:Dispatch} | {kind:'receive'|'cancel'; id:string};

export function postTransfer(db:DB, action:TransferAction, now = new Date().toISOString()) {
  const {activeStoreId:here, stores, network} = db.settings;
  const op = db.settings.operators.find(o=>o.id === db.settings.activeOperatorId);
  check(op?.role === 'manager', 'Sign in as a manager for transfers.');
  check(!db.heldSales.some(h=>h.checkout), 'Finish payment before moving stock.');
  checkBranches(stores);
  const transfers = db.stockTransfers ?? [];
  let seq = Math.max(db.counters?.transferSeq ?? 0,transfers.length);
  let transfer: StockTransfer;
  if (action.kind === 'dispatch') {
    const {input} = action;
    const from = stores.find(b=>b.active && b.id === input.fromStoreId);
    const to = stores.find(b=>b.active && b.id === input.toStoreId);
    check(from && to && here === from.id && from.id !== to.id, 'Dispatch from this branch to another active branch.');
    check(!network || network.branches.includes(to.id), 'Link the destination register before dispatch.');
    const number = 'TRF-' + from.code + '-' + String(++seq).padStart(4,'0');
    check(whole(seq) && input.token && !transfers.some(t=>t.id === input.token || t.transferNo === number),
      'Transfer already recorded. Check the slip history.');
    transfer = {id:input.token, transferNo:number, fromStoreId:here, fromStoreName:from.name,
      toStoreId:to.id, toStoreName:to.name, lines:input.lines, note:input.note.trim(), status:'DISPATCHED',
      createdBy:op.name, createdAt:now};
  } else {
    const old = transfers.find(t=>t.id === action.id);
    check(old?.status === 'DISPATCHED', 'Transfer already handled or missing.');
    if (action.kind === 'receive') {
      check(old.toStoreId === here, 'Receive at the destination branch.');
      transfer = {...old,status:'RECEIVED',receivedBy:op.name,receivedAt:now};
    } else {
      check(!network && old.fromStoreId === here, 'Receive linked stock first and use a return transfer.');
      transfer = {...old,status:'CANCELLED'};
    }
  }
  const lines = new Map(transfer.lines.map(l=>[l.variantId,l]));
  const blocked = unsafeVariants(db);
  check(lines.size && lines.size === transfer.lines.length, 'Use a separate line for each SKU.');
  const moves:StockMovement[] = [];
  const variants = db.variants.map(v=>{
    const l = lines.get(v.id);
    if (!l) return v;
    const delta = action.kind === 'dispatch' ? -l.qty : l.qty;
    check(whole(l.qty) && l.qty > 0 && matchesStock(v,l) && !blocked.has(v.id) &&
      (!l.sizeLabel || l.sizeLabel === box(v) || l.sizeLabel === box(v)+' · '+v.width) &&
      (action.kind !== 'dispatch' || db.styles.some(s=>s.id===v.styleId && s.active)) &&
      whole(v.stockQty + delta), 'Check available stock and box size for '+v.sku+'.');
    moves.push({id:'mov-'+crypto.randomUUID(),variantId:v.id,styleId:v.styleId,storeId:here,delta,
      reason:delta<0?'TRANSFER_OUT':'TRANSFER_IN',referenceId:transfer.transferNo,
      operatorId:op.id,note:transfer.status+' · '+transfer.fromStoreName+' → '+transfer.toStoreName,createdAt:now});
    return {...v,updatedAt:now,stockQty:v.stockQty+delta,branchStock:{...v.branchStock,[here]:v.stockQty+delta}};
  });
  check(moves.length === lines.size,'One or more transfer items are missing.');
  const next: DB = {...db,variants,movements:[...moves,...db.movements],
    stockTransfers:[transfer,...transfers.filter(t=>t.id!==transfer.id)],
    counters:{receiptSeqByStore:{},exchangeSeq:db.exchanges.length,poSeq:db.purchaseOrders.length+100,...db.counters,transferSeq:seq},
    auditLogs:[{id:'aud-'+crypto.randomUUID(),operatorId:op.id,operatorName:op.name,role:op.role,
      action:'TRANSFER_'+transfer.status,detail:transfer.transferNo+' · '+transfer.status,referenceId:transfer.id,createdAt:now}, ...db.auditLogs]};
  return {next,transfer};
}
