import type { AuditLogEntry, POSDatabaseSnapshot as DB, PurchaseOrder, ShoeStyle, StockMovement, Supplier } from '../types/pos';
import { calendar, validDay } from './journal';
import { matchesStock } from './catalog';
import { atBranch, box, codeKey, unsafeVariants, whole } from './stockPlan';
import { parsePaymentCents } from './posMath';

export type BulkFields = { brand:string; supplierId:string; price:string; percent:string; cost:string; point:string };
export type StockAction =
  | { kind:'COUNT'; quantities:Record<string,number>; note:string }
  | { kind:'BULK_EDIT'; ids:string[]; fields:BulkFields }
  | { kind:'PO_CREATED'; supplierId:string; expected:string; notes:string; lines:{id:string; qty:number; cost:number}[] }
  | { kind:'PO_ORDERED'|'PO_CANCELLED'; poId:string }
  | { kind:'PO_RECEIVED'; poId:string; reference:string; quantities:Record<string,number> }
  | { kind:'SUPPLIER_SAVED'; supplier:Supplier; adding:boolean }
  | { kind:'SUPPLIER_REMOVED'; supplierId:string };

export class StockError extends Error {}
function check(ok:unknown,message:string): asserts ok {
  if (!ok) throw new StockError(message);
}

export function bulkPreview(db:DB,ids:string[],f:BulkFields) {
  check(ids.length && new Set(ids).size===ids.length,'Choose each product once.');
  check(!f.supplierId || db.suppliers.some(s=>s.id===f.supplierId),'Select an existing supplier.');
  check(!f.brand || (f.brand.trim() && f.brand.length<=80),'Check the brand.');
  check(!f.price || !f.percent,'Choose a fixed price or a percentage.');
  check(!f.point || (/^\d+$/.test(f.point) && whole(+f.point)),'Enter a whole reorder point of zero or more.');
  check(!f.percent || (/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(f.percent) && +f.percent > -100),'Check the percentage, for example 5 or -10.');
  const factor = 10000 + Math.round(Number(f.percent)*100);
  const styles = new Map(db.styles.map(s=>[s.id,s]));
  const selected = new Set(ids);
  const rows = ids.map(id=>{
    const old=styles.get(id);
    check(old?.active,'Select active products only.');
    const product=old.retailPriceCents*factor;
    if (f.percent) check(whole(product),'Price exceeds the supported range.');
    const next:ShoeStyle={...old,brand:f.brand.trim() || old.brand,supplierId:f.supplierId || old.supplierId,
      costPriceCents:f.cost ? parsePaymentCents(f.cost) : old.costPriceCents,
      retailPriceCents:f.price ? parsePaymentCents(f.price) : f.percent ? Math.round(product/10000) : old.retailPriceCents};
    check(whole(next.costPriceCents) && whole(next.retailPriceCents) && (!(f.price || f.percent) || next.retailPriceCents>0),
      'Check cost and selling price. Use LKR with up to two decimal places.');
    return {old,next};
  });
  const variants=db.variants.filter(v=>selected.has(v.styleId));
  check(variants.every(v=>!f.point || whole(v.stockQty)),'Check inventory before updating reorder points.');
  const changed=rows.filter(({old,next})=>old.brand!==next.brand || old.supplierId!==next.supplierId ||
    old.costPriceCents!==next.costPriceCents || old.retailPriceCents!==next.retailPriceCents);
  const points=variants.filter(v=>f.point && v.reorderPoint!==+f.point);
  check(changed.length || points.length,'Enter at least one change. Blank fields stay unchanged.');
  return {rows,changed,points,overrides:variants.filter(v=>v.priceOverrideCents!=null).length};
}

export function applyStock(db:DB, base:DB, action:StockAction, token:string, now=new Date().toISOString()) {
  const storeId=db.settings.activeStoreId;
  const operatorId=db.settings.activeOperatorId;
  const op=db.settings.operators.find(o=>o.id===operatorId);
  const store=db.settings.stores.find(s=>s.id===storeId);
  check(store?.active && op?.role==='manager' && operatorId===base.settings.activeOperatorId && storeId===base.settings.activeStoreId,
    'Sign in as a manager at the original branch.');
  check(!db.heldSales.some(h=>h.checkout),'Review the interrupted checkout first.');
  check(token && !db.auditLogs.some(a=>a.id===token),'Already posted. Check the history before continuing.');
  // The register writer retains the same immutable arrays until a collection changes.
  check(base.styles===db.styles && base.variants===db.variants && base.suppliers===db.suppliers &&
    base.purchaseOrders===db.purchaseOrders && base.movements===db.movements,
    'Stock or purchasing records changed. Reopen and review before posting.');
  const result={...db};
  const audit:AuditLogEntry={id:token,operatorId,operatorName:op.name,role:op.role,createdAt:now,
    action:action.kind,detail:'',referenceId:token};
  const variants=new Map(db.variants.map(v=>[v.id,v]));
  const styles=new Map(db.styles.map(s=>[s.id,s]));
  const blocked=unsafeVariants(db);
  const checked=(id:string)=>{
    const v=variants.get(id);
    const style=v && styles.get(v.styleId);
    check(v && style?.active && !blocked.has(id),'Check the stock, branch, SKU and box label for '+(v?.sku ?? id)+' in Inventory.');
    return {v,style};
  };
  const movements:StockMovement[]=[];
  const quantities=new Map<string,number>();
  const move=(id:string,delta:number,reason:StockMovement['reason'],referenceId:string,note:string)=>{
    const {v}=checked(id);
    check(!quantities.has(id) && whole(v.stockQty+delta),'Check stock quantities for '+v.sku);
    quantities.set(id,v.stockQty+delta);
    movements.push({id:'mov-'+crypto.randomUUID(),variantId:id,styleId:v.styleId,storeId,operatorId,
      delta,reason,referenceId,note,createdAt:now});
  };

  if (action.kind==='COUNT') {
    const note=action.note.trim();
    const lines=Object.entries(action.quantities).map(([id,counted])=>{
      const {v,style}=checked(id);
      check(whole(counted) && whole(style.costPriceCents) && Number.isSafeInteger((counted-v.stockQty)*style.costPriceCents),
        'Check quantities and costs for '+v.sku);
      if (counted!==v.stockQty) move(id,counted-v.stockQty,'MANUAL_ADJUST',token,
        'Count '+v.stockQty+' → '+counted+' · '+note);
      return {variantId:id,sku:v.sku,description:[style.name,v.colorway,box(v),v.width].join(' · '),
        expected:v.stockQty,counted,unitCostCents:style.costPriceCents};
    });
    check(lines.length && note.length<=160 && (!movements.length || note),'Enter a count and explain any differences.');
    audit.stockCount={storeId,note,lines};
    audit.detail=store.code+' · '+lines.length+' counted · '+movements.length+' differences · '+note;
  } else if (action.kind==='BULK_EDIT') {
    const {changed,points}=bulkPreview(db,action.ids,action.fields);
    const updates=new Map(changed.map(({next})=>[next.id,{...next,updatedAt:now}]));
    const changedPoints=new Set(points.map(v=>v.id));
    if (updates.size) result.styles=db.styles.map(s=>updates.get(s.id) ?? s);
    if (points.length) result.variants=db.variants.map(v=>changedPoints.has(v.id)?
      {...v,reorderPoint:Number(action.fields.point),updatedAt:now}:v);
    audit.detail='All branches · '+changed.map(({old,next})=>old.styleCode+' '+[old.brand,old.supplierId,old.costPriceCents,old.retailPriceCents].join('/')+
      ' → '+[next.brand,next.supplierId,next.costPriceCents,next.retailPriceCents].join('/')).join(', ')+
      (points.length?' · Reorder → '+action.fields.point+' from '+points.map(v=>v.sku+' '+v.reorderPoint).join(', '):'');
  } else if (action.kind==='SUPPLIER_SAVED') {
    const s=action.supplier;
    check(s.id && s.name.trim() && whole(s.leadTimeDays) && s.leadTimeDays<=365,'Check supplier name and lead time (0–365 days).');
    check(action.adding!==db.suppliers.some(x=>x.id===s.id),'Supplier changed. Reopen the directory.');
    result.suppliers=action.adding?[s,...db.suppliers]:db.suppliers.map(x=>x.id===s.id?s:x);
    audit.referenceId=s.id;
    audit.detail=s.name;
  } else if (action.kind==='SUPPLIER_REMOVED') {
    const id=action.supplierId;
    const s=db.suppliers.find(s=>s.id===id);
    check(s && !db.purchaseOrders.some(p=>p.supplierId===id) && !db.styles.some(p=>p.supplierId===id),
      'Keep suppliers linked to products, orders or balances.');
    result.suppliers=db.suppliers.filter(x=>x.id!==id);
    audit.referenceId=id;
    audit.detail=s.name;
  } else if (action.kind==='PO_CREATED') {
    const supplier=db.suppliers.find(s=>s.id===action.supplierId);
    check(supplier && validDay(action.expected) && action.lines.length,'Select a supplier, delivery date and items.');
    const ids=new Set<string>();
    const lines=action.lines.map(({id,qty,cost})=>{
      const {v,style}=checked(id);
      check(!ids.has(id) && whole(qty) && qty>0 && whole(cost) && whole(qty*cost),'Check order quantity and unit cost for '+v.sku);
      ids.add(id);
      return {variantId:id,styleId:style.id,styleName:style.name,sku:v.sku,colorway:v.colorway,width:v.width,
        euSize:v.euSize,sizeLabel:v.sizeLabel,orderedQty:qty,receivedQty:0,unitCostCents:cost};
    });
    const totalCostCents=lines.reduce((n,l)=>n+l.orderedQty*l.unitCostCents,0);
    const year=calendar(db.settings.timezone)(now).slice(0,4);
    const poSeq=Math.max(db.counters?.poSeq ?? 100,105+db.purchaseOrders.length)+1;
    const poNumber='PO-'+year+'-'+String(poSeq).padStart(3,'0');
    check(whole(totalCostCents) && whole(poSeq) && !db.purchaseOrders.some(p=>p.poNumber===poNumber || p.id===token),
      'Check the order total and purchase order sequence.');
    const po:PurchaseOrder={id:token,storeId,poNumber,tracksPayments:true,status:'ORDERED',createdAt:now,updatedAt:now,
      supplierId:supplier.id,supplierName:supplier.name,lines,totalCostCents,expectedDate:action.expected,notes:action.notes.trim()};
    result.counters={receiptSeqByStore:{},exchangeSeq:db.exchanges.length,transferSeq:db.stockTransfers?.length ?? 0,...db.counters,poSeq};
    result.purchaseOrders=[po,...db.purchaseOrders];
    audit.detail=poNumber+' · '+supplier.name+' · '+store.code;
  } else {
    const po=db.purchaseOrders.find(p=>p.id===action.poId);
    check(po && atBranch(db,po.storeId),'Open the order at its original branch.');
    check(po.lines.length && new Set(po.lines.map(l=>l.variantId)).size===po.lines.length &&
      po.lines.every(l=>whole(l.orderedQty) && l.orderedQty>0 && whole(l.receivedQty) && l.receivedQty<=l.orderedQty && whole(l.unitCostCents)) &&
      whole(po.totalCostCents) && po.totalCostCents===po.lines.reduce((n,l)=>n+l.orderedQty*l.unitCostCents,0),
      'Check the original order quantities and costs.');
    const updated={...po,updatedAt:now};
    audit.referenceId=po.id;
    audit.detail=po.poNumber;
    if (action.kind==='PO_RECEIVED') {
      check(po.status==='ORDERED' || po.status==='PARTIAL','Only outstanding orders can be received.');
      const reference=action.reference.trim();
      check(reference && reference.length<=80,'Enter the supplier delivery note or a unique receipt reference.');
      check(!db.auditLogs.some(a=>a.delivery?.supplierId===po.supplierId && codeKey(a.delivery.reference)===codeKey(reference)),
        'Delivery already recorded for this supplier. Check receipt history.');
      const pending=new Set(Object.keys(action.quantities));
      const items:{variantId:string;sku:string;qty:number}[]=[];
      updated.lines=po.lines.map(l=>{
        const id=l.variantId;
        if (!pending.delete(id)) return l;
        const qty=action.quantities[id];
        check(whole(qty) && qty<=l.orderedQty-l.receivedQty,'Check remaining quantity for '+l.sku);
        if (!qty) return l;
        const {v}=checked(id);
        check(matchesStock(v,l) && box(v)===box(l),'Original size or SKU changed for '+l.sku);
        items.push({variantId:id,sku:l.sku,qty});
        move(id,qty,'PO_RECEIVE',po.poNumber,'Delivery '+reference);
        return {...l,receivedQty:l.receivedQty+qty};
      });
      check(items.length && !pending.size,'Receive at least one unit and only items on this order.');
      updated.status=updated.lines.every(l=>l.receivedQty===l.orderedQty)?'RECEIVED':'PARTIAL';
      audit.delivery={storeId,supplierId:po.supplierId,reference,items};
      audit.detail+=' · '+reference+' · '+items.reduce((n,i)=>n+i.qty,0)+' units · '+updated.status;
    } else {
      const cancel=action.kind==='PO_CANCELLED';
      check((po.status==='DRAFT' || (cancel && po.status==='ORDERED')) && po.lines.every(l=>!l.receivedQty),
        'Only unreceived orders can be cancelled or issued.');
      updated.status=cancel?'CANCELLED':'ORDERED';
    }
    result.purchaseOrders=db.purchaseOrders.map(p=>p===po?updated:p);
  }
  if (movements.length) {
    result.movements=[...movements,...db.movements];
    result.variants=db.variants.map(v=>quantities.has(v.id)?{...v,updatedAt:now,stockQty:quantities.get(v.id)!,
      branchStock:{...v.branchStock,[storeId]:quantities.get(v.id)!}}:v);
  }
  result.auditLogs=[audit,...db.auditLogs];
  return result;
}
