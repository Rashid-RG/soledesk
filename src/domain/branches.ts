import type { Customer, ExchangeRecord, POSDatabaseSnapshot as DB, Sale, StockTransfer, StoreSettings } from '../types/pos';
import { check, checkBranches } from './transfers';
import { portion } from './posMath';
import { traceInvoice } from './finance';
import { whole } from './stockPlan';
import { sharedSettings } from './staff';
import { contactNumber } from './customers';

export const satellite = (s:StoreSettings) => !!s.network && s.network.main !== s.activeStoreId;
export const byId = <T extends {id:string}>(rows:T[]) => [...rows].sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
const newest = (a:{createdAt:string}, b:{createdAt:string}) => b.createdAt.localeCompare(a.createdAt);

function index<T extends {id:string}>(rows:T[]) {
  const map = new Map(rows.map(r=>[r.id,r]));
  check(map.size === rows.length && rows.every(r=>typeof r.id==='string' && r.id.trim()),'Duplicate or missing record ID.');
  return map;
}
function unique(rows:string[], what:string) {
  check(rows.every(Boolean) && new Set(rows).size === rows.length, 'Missing or duplicate '+what+'.');
}

export function startNetwork(db:DB, branch:string): DB {
  const {settings:s} = db;
  check(!satellite(s) && !db.heldSales.length && !db.shifts.some(x=>x.status==='OPEN'),
    'Close shifts and finish all baskets before linking.');
  checkBranches(s.stores);
  const branches = s.network?.branches ?? [s.activeStoreId];
  check(!branches.includes(branch) && s.stores.some(b=>b.id===branch && b.active),'Choose an unlinked branch.');
  const unlinked = (r:{storeId?:string}) => !r.storeId || !branches.includes(r.storeId);
  check(!db.sales.some(unlinked) && !db.exchanges.some(unlinked) &&
    !db.shifts.some(unlinked) && !db.purchaseOrders.some(unlinked) && !db.creditPayments?.some(unlinked) &&
    !db.stockTransfers?.some(t=>!branches.includes(t.fromStoreId) || !branches.includes(t.toStoreId)),
    'Use fresh outlets. Check trading history and transfers outside linked branches.');
  check(!db.variants.some(v=>Object.entries(v.branchStock ?? {}).some(([id,n])=>!branches.includes(id) && n!==0)),
    'New branches must start with zero stock. Use a transfer after linking.');
  check(!s.operators.some(o=>o.role==='cashier' && o.assignedStoreId && o.assignedStoreId!==s.activeStoreId),
    'Review cashier assignments before fixing this register to its branch.');
  const next={...db,settings:{...s,network:{main:s.activeStoreId,branches:[...branches,branch]}}};
  // Check the initial delivery before fixing the main device to this branch.
  const initial=branchPacket(next,branch);
  documents({...db,sales:[],exchanges:[]},initial,false);
  index(initial.customers);
  index(initial.catalog!.variants);
  index(initial.catalog!.styles);
  unique(initial.transfers.map(t=>t.transferNo),'transfer number');
  return next;
}

export function emptyForLink(db:DB) {
  return !db.settings.network && db.settings.operators.length===1 && db.settings.stores.length===1 &&
    !db.styles.length && !db.variants.length && !db.movements.length && !db.shifts.length && !db.heldSales.length &&
    !db.sales.length && !db.exchanges.length && !db.customers.length && !db.suppliers.length &&
    !db.purchaseOrders.length && !db.storeCredits.length && !db.creditPayments?.length &&
    !db.stockTransfers?.length && !db.auditLogs.some(a=>a.business || a.promotion || a.warranty);
}

function catalogSettings(s:StoreSettings) {
  const {lankaQrMerchantId,lankaQrBankCode,lankaQrMerchantName,lankaQrCity,...rest}=sharedSettings(s);
  return rest;
}

// One authoritative writer per branch. The main register relays the complete set;
// each outlet publishes only records it owns. Local staff, shifts and vouchers stay local.
export function branchPacket(db:DB, to:string) {
  const s = db.settings, from = s.activeStoreId, main = !satellite(s);
  check(s.network?.branches.includes(to) && from!==to && (main || to===s.network.main),'Unknown branch link.');
  const own = (row:{storeId?:string}) => main || row.storeId===from;
  return {
    version:1, from, to,
    catalog:main ? {settings:catalogSettings(s),styles:byId(db.styles),variants:byId(db.variants),
      payments:byId(db.creditPayments ?? []), offers:byId(db.auditLogs.filter(a=>a.promotion || a.stoppedPromotionId))} : undefined,
    stock: main ? [] : byId(db.variants).map(v=>({id:v.id,sku:v.sku,qty:v.stockQty})),
    customers:byId(db.customers.filter(c=>main || c.registeredAtBranch===from)),
    sales:byId(db.sales.filter(own)), exchanges:byId(db.exchanges.filter(own)),
    transfers:byId((db.stockTransfers ?? []).filter(t=>main || t.fromStoreId===from ||
      (t.toStoreId===from && t.status==='RECEIVED'))),
  };
}
export type Packet = ReturnType<typeof branchPacket>;

// An offline refund can reverse points already used at the main register.
// Carry the shortfall forward so it cannot turn into a second award.
export function pointsAfter(c:Customer, change:number) {
  const total = c.loyaltyPoints - (c.pointsDebt ?? 0) + change;
  check(Number.isSafeInteger(total),'Check customer points.');
  return {loyaltyPoints:Math.max(0,total),pointsDebt:Math.max(0,-total)};
}

type Delta = {points:number; spend:number; visits:number};
function contribution(sales:Sale[], exchanges:ExchangeRecord[], branch:string) {
  const map = new Map<string,Delta>();
  const account = new Map<string,Delta>();
  for (const s of sales) {
    if (s.storeId!==branch || !s.customerId || s.status==='VOIDED') continue;
    const row = map.get(s.customerId) ?? {points:0,spend:0,visits:0};
    row.points += s.loyaltyPointsEarned;
    row.spend += s.grandTotalCents;
    row.visits++;
    account.set(s.id,row);
    map.set(s.customerId,row);
  }
  for (const e of exchanges) {
    const row = account.get(e.originalSaleId);
    if (!row) continue;
    row.points += e.pointsDelta ?? 0;
    row.spend += e.netDeltaCents;
  }
  return map;
}

function sharedCustomers(db:DB,p:Packet,atMain:boolean) {
  const branch = atMain ? p.from : p.to;
  const local = index(db.customers), incoming = index(p.customers);
  const master = atMain ? local : incoming;
  const outlet = atMain ? incoming : local;
  const old = atMain ? db : p, latest = atMain ? p : db;
  const before = contribution(old.sales,old.exchanges,branch);
  const after = contribution(latest.sales,latest.exchanges,branch);
  const result = new Map(master);
  for (const [id,c] of outlet) {
    if (c.registeredAtBranch!==branch) {
      check(!atMain && master.has(id),'Missing shared customer.');
      continue;
    }
    if (master.has(id)) {
      check(master.get(id)?.registeredAtBranch===branch && master.get(id)?.createdAt===c.createdAt,
        'Customer identity conflict.');
    } else {
      // Brand-new outlet profiles start at zero. Financial fields always come from documents.
      result.set(id,{...c,creditLimitCents:undefined,creditBalanceCents:0,creditDays:undefined,marketing:undefined,
        loyaltyPoints:0,pointsDebt:0,lifetimeSpendCents:0,visitCount:0});
    }
  }
  for (const id of new Set([...before.keys(),...after.keys()])) {
    const c=result.get(id);
    check(c,'A receipt is missing its customer.');
    const prev=before.get(id), next=after.get(id);
    const lifetimeSpendCents=c.lifetimeSpendCents+(next?.spend ?? 0)-(prev?.spend ?? 0);
    const visitCount=c.visitCount+(next?.visits ?? 0)-(prev?.visits ?? 0);
    check(whole(lifetimeSpendCents) && whole(visitCount),'Check customer totals.');
    result.set(id,{...c,visitCount,lifetimeSpendCents,...pointsAfter(c,(next?.points ?? 0)-(prev?.points ?? 0))});
  }
  return [...result.values()];
}

export function duplicatePhones(db: DB) {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const c of db.customers) {
    const number = contactNumber(db,c.phone);
    if (number && seen.has(number)) duplicates.add(number);
    seen.add(number);
  }
  return duplicates;
}

function core(s:Sale) {
  return {...s,status:null,syncStatus:null,items:s.items.map(i=>({...i,returnedQty:0}))};
}

function documents(db:DB,p:Packet,atMain:boolean) {
  const accepts = (r:{storeId?:string}) => atMain ? r.storeId===p.from : r.storeId!==p.to;
  const sales = index(db.sales), exchanges = index(db.exchanges);
  const incoming = index(p.sales), adjustments = index(p.exchanges);
  for (const s of db.sales) if (accepts(s)) check(incoming.has(s.id),'Missing previously synced invoice.');
  for (const e of db.exchanges) if (accepts(e)) check(adjustments.has(e.id),'Missing previously synced return.');
  for (const s of p.sales) {
    const old=sales.get(s.id);
    if (!accepts(s)) {
      check(!atMain && old && same(core(s),core(old)), 'Invoice belongs to another register.');
      continue; // An older acknowledgement must never undo a local refund.
    }
    check(['COMPLETED','VOIDED','EXCHANGED','PARTIALLY_RETURNED'].includes(s.status) &&
      (!old || (same(core(s),core(old)) && (old.status!=='VOIDED' || s.status==='VOIDED'))),
      'Invoice conflict. Keep both copies and review '+s.receiptNo+'.');
    if (atMain) check(!s.loyaltyPointsRedeemed && !s.loyaltyDiscountCents && whole(s.loyaltyPointsEarned) &&
      !s.tenders.some(t=>t.method==='CREDIT') &&
      s.receiptNo.startsWith(db.settings.stores.find(b=>b.id===p.from)!.receiptPrefix),
      'Check the branch receipt prefix, credit and loyalty.');
    sales.set(s.id,s);
  }
  for (const e of p.exchanges) {
    const old=exchanges.get(e.id);
    check((accepts(e) || (!atMain && old)) && (!old || same(e,old)) &&
      sales.has(e.originalSaleId) && (!atMain || (sales.get(e.originalSaleId)?.storeId===p.from && !e.creditOffsetCents)),
      'Exchange conflict. Check '+e.exchangeNo+'.');
    exchanges.set(e.id,e);
  }
  unique([...sales.values()].map(s=>s.receiptNo),'invoice number');
  unique([...exchanges.values()].map(e=>e.exchangeNo),'exchange number');
  const groups = new Map<string,ExchangeRecord[]>();
  for (const e of exchanges.values()) {
    if (!groups.has(e.originalSaleId)) groups.set(e.originalSaleId,[]);
    groups.get(e.originalSaleId)!.push(e);
  }
  for (const s of sales.values()) if (accepts(s)) {
    const related=groups.get(s.id) ?? [];
    if (atMain) {
      const refunded=related.reduce((n,e)=>n+Math.max(0,-e.netDeltaCents),0);
      const reversed=related.reduce((n,e)=>n-(e.pointsDelta ?? 0),0);
      check(related.every(e=>whole(-(e.pointsDelta ?? 0))) &&
        reversed===(s.grandTotalCents ? portion(s.loyaltyPointsEarned,refunded,s.grandTotalCents) : 0),
        'Check loyalty reversal for '+s.receiptNo+'.');
    }
    check(traceInvoice(s,related).valid,'Check totals and returns for '+s.receiptNo+'.');
  }
  return {sales:[...sales.values()].sort(newest),exchanges:[...exchanges.values()].sort(newest)};
}

function transferCore(t:StockTransfer) {
  const {status,receivedBy,receivedAt,...rest} = t;
  return rest;
}

function mergeTransfers(db:DB,p:Packet,atMain:boolean) {
  const records=index(db.stockTransfers ?? []);
  index(p.transfers);
  for (const t of p.transfers) {
    const old=records.get(t.id);
    check(!old || same(transferCore(old),transferCore(t)), 'Transfer conflict for '+t.transferNo+'.');
    if (atMain) {
      check(t.fromStoreId!==t.toStoreId && db.settings.network?.branches.includes(t.toStoreId) &&
        db.settings.network.branches.includes(t.fromStoreId),'Unlinked transfer branch.');
      check((t.fromStoreId===p.from && (t.status==='DISPATCHED' || old?.status==='RECEIVED')) ||
        (t.toStoreId===p.from && old && t.status==='RECEIVED'), 'Wrong transfer branch or state.');
    } else {
      check((t.fromStoreId!==p.to || old) && (t.toStoreId!==p.to || t.status!=='RECEIVED' || old?.status==='RECEIVED'),
        'Unrecognized local transfer.');
    }
    if (old?.status==='RECEIVED' && t.status==='DISPATCHED') continue;
    check(!old || old.status==='DISPATCHED' || same(old,t),'Conflicting transfer receipt.');
    records.set(t.id,t);
  }
  unique([...records.values()].map(t=>t.transferNo),'transfer number');
  return [...records.values()].sort(newest);
}

export function mergeBranch(db:DB,p:Packet,joining=false): DB {
  check(p.version===1 && !!p.from && !!p.to && p.from!==p.to,'Unsupported branch file.');
  const s=db.settings, atMain=!joining && !satellite(s);
  check(joining ? emptyForLink(db) : s.network?.branches.includes(p.from) && p.to===s.activeStoreId &&
    (atMain || p.from===s.network.main),'Wrong register or register already in use.');
  check(!db.heldSales.some(h=>h.checkout),'Finish payment before synchronizing.');
  const docs=documents(db,p,atMain);
  const customers=sharedCustomers(db,p,atMain);
  const stockTransfers=mergeTransfers(db,p,atMain);
  if (atMain) {
    check(!p.catalog,'An outlet cannot replace the catalogue.');
    const incoming=index(p.stock);
    const variants=db.variants.map(v=>{
      const row=incoming.get(v.id);
      if (!row) {
        check(!(v.branchStock?.[p.from] ?? 0),'Missing branch stock.');
        return v; // New SKU not yet published to this outlet.
      }
      check(v.sku===row.sku && whole(row.qty),'Check outlet quantity and SKU.');
      incoming.delete(v.id);
      return {...v,branchStock:{...v.branchStock,[p.from]:row.qty}};
    });
    check(!incoming.size,'Unknown outlet SKU.');
    return {...db,...docs,customers,stockTransfers,variants};
  }
  const catalog=p.catalog;
  check(catalog && catalog.settings.network?.main===p.from && catalog.settings.network.branches.includes(p.to),
    'The main register has not linked this branch.');
  const source=catalog.settings;
  checkBranches(source.stores);
  const store=source.stores.find(b=>b.id===p.to && b.active);
  check(store && (joining || s.currencyCode===source.currencyCode),'Check the branch and shop currency.');
  const settings:StoreSettings={...s,...source,
    lankaQrBankCode:s.lankaQrBankCode,lankaQrMerchantId:s.lankaQrMerchantId,
    lankaQrCity:s.lankaQrCity,lankaQrMerchantName:s.lankaQrMerchantName,activeStoreId:p.to,storeName:store.name,storePhone:store.phone,
    storeAddress:store.address,receiptFooter:store.receiptFooter,operators:joining ?
      s.operators.map(o=>({...o,assignedStoreId:p.to})) : s.operators,activeOperatorId:s.activeOperatorId,
    ownerOperatorId:s.ownerOperatorId,requirePinLogin:true,setupCompleted:true};
  const existing=index(db.variants);
  const styles=index(catalog.styles);
  index(catalog.variants);
  const variants=catalog.variants.map(v=>{
    const old=existing.get(v.id);
    check(styles.has(v.styleId) && (!old || (old.sku===v.sku && old.styleId===v.styleId && old.barcode===v.barcode)),
      'Check product identity for '+v.sku+'.');
    existing.delete(v.id);
    const stockQty=old?.stockQty ?? 0;
    return {...v,stockQty,branchStock:{...v.branchStock,[p.to]:stockQty}};
  });
  check(!existing.size,'A product is missing from the main catalogue.');
  const logs=index(db.auditLogs);
  for (const entry of catalog.offers) {
    check((entry.promotion || entry.stoppedPromotionId) && (!logs.has(entry.id) || same(logs.get(entry.id),entry)),
      'Offer history conflict.');
    logs.set(entry.id,entry);
  }
  const payments=index(catalog.payments);
  check((db.creditPayments ?? []).every(x=>same(payments.get(x.id),x)),'Customer repayment conflict.');
  return {...db,...docs,customers,stockTransfers,settings,styles:catalog.styles,variants,
    creditPayments:catalog.payments,auditLogs:[...logs.values()].sort(newest)};
}
