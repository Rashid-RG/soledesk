import {calculateCartTotals,formatMoney} from './posMath';
import {canSignIn} from './staff';
import type {HeldSale,POSDatabaseSnapshot as DB,OperatorAccount} from '../types/pos';

export function discountReview(db:DB,h:HeldSale) {
  const totals=calculateCartTotals(h.items,db.settings,h.cartDiscount,h.loyaltyPointsToRedeem);
  const pct=db.settings.managerApprovalDiscountPct;
  const amount=totals.itemDiscountCents+totals.cartDiscountCents;
  if (!Number.isFinite(pct) || pct<0 || pct>100 || !Number.isSafeInteger(amount)) throw Error('Review discount settings.');
  const excess=(discount:number,base:number)=>discount*100>base*pct;
  // Test stacked line and basket discounts without counting a loyalty redemption twice.
  const pricing=h.loyaltyPointsToRedeem ? calculateCartTotals(h.items,db.settings,h.cartDiscount,0) : totals;
  if (excess(amount,totals.subtotalCents) ||
      pricing.lines.some(l=>excess(l.discountCents+l.allocatedCartDiscountCents,l.grossCents)))
    return 'Discount '+formatMoney(amount,db.settings.currencySymbol)+' · '+totals.totalPairs+
      ' items · Pay '+formatMoney(totals.grandTotalCents,db.settings.currencySymbol);
}

// Derive the approval from the transaction that would actually be posted.
export function reviewChange(db:DB,next:DB) {
  const pending=next.heldSales.find(h=>h.checkout && !db.heldSales.includes(h));
  if (pending) {
    const reason=discountReview(db,pending);
    if (reason) return {reason,draft:pending};
  }
  const entry=next.auditLogs[0];
  if (!entry || db.auditLogs===next.auditLogs || entry===db.auditLogs[0]) return;
  const money=(n:number)=>formatMoney(n,db.settings.currencySymbol);
  const e=next.exchanges[0];
  switch(entry.action) {
    case 'SALE_COMPLETED': {
      const h=db.heldSales.find(row=>row.checkout && row.id===entry.referenceId);
      if (!h) throw Error('Missing saved checkout.');
      const reason=discountReview(db,h);
      if (reason) return {reason,checkout:h};
      break;
    }
    case 'RETURN_CREDIT': case 'RETURN_REFUND': case 'SIZE_SWAP':
      return {reason:entry.detail+' · Return '+money(e.returnTotalCents)+' · Replacement '+money(e.replacementTotalCents)+
        ' · Account offset '+money(e.creditOffsetCents ?? 0)+' · '+(e.settlementMethod ?? (e.issuedCreditNoteId?'Store credit':'Even'))};
    case 'SALE_VOIDED':
      return {reason:'Void '+money(db.sales.find(s=>s.id===entry.referenceId)!.grandTotalCents)+' · '+entry.detail};
    case 'STOCK_ADJUSTED': return {reason:'Stock correction · '+entry.detail};
    case 'CASH_IN': case 'CASH_OUT': return {reason:(entry.action==='CASH_IN'?'Cash in':'Safe drop')+' · '+entry.detail};
    case 'SHIFT_CLOSED':
      if (next.shifts.find(s=>s.id===entry.referenceId)?.varianceCents!==0)
        return {reason:'Drawer variance · '+entry.detail};
  }
}

export type Approval={managerId:string;managerName:string;storeId:string;reason:string};
export function approved(db:DB,actor:OperatorAccount,manager:OperatorAccount,reason:string):Approval {
  const s=db.settings;
  if (actor.id!==s.activeOperatorId || !s.operators.includes(actor) || !canSignIn(actor,s) ||
      !s.operators.includes(manager) || manager.role!=='manager' || !canSignIn(manager,s))
    throw Error('Check staff and branch before approving.');
  return {managerId:manager.id,managerName:manager.name,storeId:s.activeStoreId,reason};
}
