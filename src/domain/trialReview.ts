import type {POSDatabaseSnapshot} from '../types/pos';
import type {rehearseRestore} from '../storage/backup';
import {traceInvoice} from './finance';
import {expectedDrawer} from './posMath';

export type Drill = Awaited<ReturnType<typeof rehearseRestore>>;

// The controlled exercise has exactly one split sale. Different shop days are
// outside its scope. Never include identifiers, values or raw rows in the report.
export function trialChecks(db:POSDatabaseSnapshot,revision:number,backup?:Drill) {
  const branch=db.settings.activeStoreId;
  const local=db.shifts.filter(row=>row.storeId===branch);
  const shift=local.reduce<typeof local[number]|undefined>((latest,row)=>
    !latest || Date.parse(row.openedAt)>Date.parse(latest.openedAt)?row:latest,undefined);
  const unique=!!shift && local.every(row=>row===shift || Date.parse(row.openedAt)<Date.parse(shift.openedAt));
  const sales=shift?db.sales.filter(s=>s.shiftId===shift.id):[];
  const sale=sales.length===1?sales[0]:undefined;
  const item=sale?.items.length===1?sale.items[0]:undefined;
  const moves=sale?db.movements.filter(m=>m.reason==='SALE' && m.referenceId===sale.receiptNo):[];
  const clean=!!shift && !shift.adjustments.length && !db.creditPayments?.some(p=>p.shiftId===shift.id) &&
    !db.exchanges.some(e=>e.shiftId===shift.id || (sale && e.originalSaleId===sale.id)) &&
    !db.heldSales.some(h=>h.checkout || !h.storeId || h.storeId===branch);
  return {
    closed:unique && db.settings.currencyCode==='LKR' && shift.status==='CLOSED' &&
      !db.shifts.some(s=>s.status==='OPEN' && (!s.storeId || s.storeId===branch)) &&
      Date.parse(shift.closedAt ?? '')>=Date.parse(shift.openedAt) && shift.openingFloatCents===300000,
    invoice:!!sale && sale.storeId===branch && sale.status==='COMPLETED' && !!sale.receiptNo &&
      sale.grandTotalCents===100000 && traceInvoice(sale,[]).valid &&
      item?.productType==='FOOTWEAR' && item.qty===1 && item.returnedQty===0 &&
      db.sales.filter(s=>s.receiptNo===sale.receiptNo || s.id===sale.id).length===1,
    tender:!!sale && sale.tenders.length===2 &&
      sale.tenders.some(t=>t.method==='CASH' && t.amountCents===40000) &&
      sale.tenders.some(t=>t.method==='CARD' && t.amountCents===60000),
    stock:!!item && moves.length===1 && moves[0].storeId===branch && moves[0].variantId===item.variantId &&
      moves[0].styleId===item.styleId && moves[0].delta===-1 && db.variants.some(v=>v.id===item.variantId),
    drawer:!!shift && clean && shift.varianceCents===0 && shift.closingCountedCents===340000 &&
      shift.expectedCashCents===340000 && expectedDrawer(shift,db)===340000,
    backup:!!backup && backup.current===revision && backup.revision===revision && backup.branch &&
      !backup.differences.length && !backup.pending && !backup.linked,
  };
}

export type ScanStage = {receipt:number;label:number;errors:number;started?:number;seconds?:number;message:string};
export const cleanScan:ScanStage={receipt:0,label:0,errors:0,message:'Ready to scan'};

export function recordScan(state:ScanStage,kind:'receipt'|'label'|'invalid',now:number):ScanStage {
  const fail=(message:string)=>({...state,errors:state.errors+1,started:undefined,seconds:undefined,message});
  if(kind==='invalid') return fail('Unrecognized or interrupted scan. Check keyboard mode and Enter suffix.');
  if(state.started!==undefined) {
    const seconds=Math.floor((now-state.started)/1000);
    if(kind!=='receipt') return fail('Expected one receipt scan after wake.');
    if(seconds<30) return fail('Wait at least 30 seconds before scanning after wake.');
    return {...state,started:undefined,seconds,receipt:state.receipt+1,message:'Receipt matched after timer'};
  }
  if(state[kind]>=2) return fail('Extra scan detected. Check for duplicate reads.');
  return {...state,[kind]:state[kind]+1,message:kind==='receipt'?'Receipt matched':'Box label matched'};
}

export function scanReady(s:ScanStage) {
  return s.receipt===2 && s.label===2 && s.errors===0 && s.started===undefined && s.seconds===undefined;
}

export function wakeMatch(s:ScanStage) {
  return s.receipt===3 && s.label===2 && s.errors===0 && s.started===undefined && (s.seconds??0)>=30;
}
