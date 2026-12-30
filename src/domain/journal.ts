import type { AuditLogEntry, BusinessPosting, POSDatabaseSnapshot, PurchaseOrder } from '../types/pos';
import { expectedDrawer } from './posMath';

export const categories = ['Rent','Wages','Utilities','Transport','Marketing','Repairs','Supplies','Provider fees','Other'];
export const payFrom = { BANK_TRANSFER:'Bank transfer', CARD:'Card', DRAWER:'Cash drawer', OTHER:'Other funds', OPENING:'Previously paid' };
export type Entry = AuditLogEntry & {business: BusinessPosting};
export type PostRequest =
  | {kind:'REVERSE'; target:string; note:string}
  | {kind:'EXPENSE'; category:string; amountCents:number; method:BusinessPosting['method']; day:string; note:string; reference:string}
  | {kind:'SUPPLIER_PAYMENT'|'OPENING_PAID'; poId:string; amountCents:number; method:BusinessPosting['method']; reference:string; note:string};

export function calendar(timeZone?: string) {
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat('sv-SE',{timeZone:timeZone || 'Asia/Colombo'}); }
  catch { formatter = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Colombo'}); }
  return (iso: string) => Number.isFinite(Date.parse(iso)) ? formatter.format(new Date(iso)) : '';
}

export function validDay(day:string) {
  return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
}

export function entries(db: Pick<POSDatabaseSnapshot,'auditLogs'>) {
  return db.auditLogs.filter((a): a is Entry => !!a.business);
}

export const signed = (p:BusinessPosting) => p.reverses ? -p.amountCents : p.amountCents;
const amount = (n:number) => Number.isSafeInteger(n) && n >= 0;

type Books = Pick<POSDatabaseSnapshot,'auditLogs'|'purchaseOrders'|'shifts'>;

function account(po:PurchaseOrder, rows:BusinessPosting[]) {
  const received = po.lines.reduce((n,l) => n + l.receivedQty*l.unitCostCents,0);
  const paid = rows.reduce((n,p) => n + signed(p),0);
  const openings = rows.reduce((n,p) => p.kind === 'OPENING_PAID' ? n + (p.reverses ? -1 : 1) : n,0);
  const invalid = !amount(received) || !amount(paid) || paid > received || openings < 0 || openings > 1 ||
    (po.tracksPayments && openings > 0) || po.lines.some(l => !amount(l.receivedQty) || !amount(l.unitCostCents) ||
      !amount(l.orderedQty) || l.receivedQty > l.orderedQty);
  const unconfirmed = received > 0 && !po.tracksPayments && !openings;
  return { po, received, paid, invalid:!!invalid, unconfirmed, due: invalid || unconfirmed ? null : received-paid };
}

export function payables(db:Books) {
  const groups = new Map<string,BusinessPosting[]>();
  for (const {business:p} of entries(db)) {
    if (!p.poId) continue;
    if (!groups.has(p.poId)) groups.set(p.poId,[]);
    groups.get(p.poId)!.push(p);
  }
  return db.purchaseOrders.map(po => account(po,groups.get(po.id) ?? []));
}

function check(ok: unknown, message = 'Check the business journal and linked records.'): asserts ok {
  if (!ok) throw Error(message);
}

// Business records are typed, append-only audit events. Existing v2 registers
// and portable backups already preserve this collection and every event ID.
export function verifyJournal(db:Books) {
  const rows = entries(db);
  check(!db.auditLogs.some(a => a.action?.startsWith('BOOKS_') && !a.business));
  const index = new Map(rows.map(r=>[r.id,r.business]));
  const reversed = new Set<string>();
  const orders = new Map(db.purchaseOrders.map(po=>[po.id,po]));
  const links = db.shifts.flatMap(s=>(s.adjustments ?? []).filter(a=>a.id?.startsWith('book-')).map(a=>[a.id,{s,a}] as const));
  const drawer = new Map(links);
  check(drawer.size === links.length);
  if (!rows.length && !links.length) return;
  for (const row of rows) {
    const p = row.business;
    check(row.id.startsWith('book-') && row.action === 'BOOKS_' + (p.reverses ? 'REVERSE' : p.kind) &&
      validDay(p.day) && !!p.storeId && amount(p.amountCents) && (p.amountCents > 0 || p.kind === 'OPENING_PAID') &&
      Object.hasOwn(payFrom,p.method) && (p.method === 'OPENING') === (p.kind === 'OPENING_PAID') &&
      typeof p.reference === 'string' && typeof p.note === 'string');
    check(row.role === 'manager' && !!row.operatorId && !!row.id && Number.isFinite(Date.parse(row.createdAt)));
    if (p.kind === 'EXPENSE') check(!p.poId && p.category && categories.includes(p.category) && p.note.trim());
    else {
      const po = p.poId && orders.get(p.poId);
      check((p.kind === 'SUPPLIER_PAYMENT' || p.kind === 'OPENING_PAID') && po && (!po.storeId || po.storeId === p.storeId));
    }
    if (p.reverses) {
      const original = index.get(p.reverses);
      check(original && !original.reverses && !reversed.has(p.reverses) && original.kind === p.kind &&
        original.storeId === p.storeId && original.poId === p.poId && original.category === p.category &&
        original.amountCents === p.amountCents && original.method === p.method && p.note.trim());
      reversed.add(p.reverses);
    }
    if (p.method === 'DRAWER') {
      const link = drawer.get(row.id);
      check(link && link.s.id === p.shiftId && (!link.s.storeId || link.s.storeId === p.storeId) &&
        link.a.amountCents === p.amountCents && link.a.type === (p.reverses ? 'CASH_IN' : 'CASH_OUT'));
      drawer.delete(row.id);
    } else check(!p.shiftId);
  }
  check(!drawer.size && index.size === rows.length);
  const linked = new Set(rows.map(r=>r.business.poId));
  for (const a of payables(db)) if (linked.has(a.po.id)) check(!a.invalid && !(a.unconfirmed && a.paid));
}

export function postBusiness(db:POSDatabaseSnapshot, input:PostRequest, ownerId:string, storeId:string,
  id:string, now:string, shiftId?:string):POSDatabaseSnapshot {
  const owner = db.settings.operators.find(o=>o.id === ownerId);
  check(owner && owner.role === 'manager' && ownerId === db.settings.ownerOperatorId &&
    ownerId === db.settings.activeOperatorId && storeId === db.settings.activeStoreId, 'Sign in as the owner at this branch.');
  check(!db.auditLogs.some(a=>a.id === id),'This entry was already saved.');
  const today = calendar(db.settings.timezone)(now);
  check(!db.heldSales.some(h=>h.checkout),'Finish or review the checkout before recording a payment.');
  const note = input.note.trim();
  check(note.length <= 200 && today,'Check the date and note.');
  let p:BusinessPosting;
  const prior = entries(db);
  if (input.kind === 'REVERSE') {
    const original = prior.find(a=>a.id === input.target)?.business;
    check(note && original && original.storeId === storeId && !original.reverses &&
      !prior.some(a=>a.business.reverses === input.target),'Choose an unreversed entry at this branch and give a reason.');
    p = {...original,day:today,note,reverses:input.target};
  } else {
    const reference = input.reference.trim();
    check(reference.length <= 80 && amount(input.amountCents) && (input.amountCents > 0 || input.kind === 'OPENING_PAID'),
      'Enter a valid amount with up to two decimal places.');
    const common = {storeId,reference,note,method:input.method,amountCents:input.amountCents};
    if (input.kind === 'EXPENSE') {
      check(validDay(input.day) && input.day <= today && note && categories.includes(input.category),
        'Choose a category, enter a description and check the expense date.');
      p = {...common,kind:input.kind,category:input.category,day:input.day};
    } else {
      const a = payables(db).find(a=>a.po.id === input.poId);
      check(a && !a.invalid && (!a.po.storeId || a.po.storeId === storeId) && a.received > 0,
        'Check the received order and active branch.');
      check(input.kind === 'OPENING_PAID' ? a.unconfirmed && input.amountCents <= a.received :
        a.due !== null && input.amountCents <= a.due,'Check previous payments and the outstanding amount.');
      p = {...common,kind:input.kind,poId:input.poId,day:today};
    }
  }
  let shifts = db.shifts;
  if (p.method === 'DRAWER') {
    const shift = shifts.find(s=>s.id === shiftId && s.status === 'OPEN' && (!s.storeId || s.storeId === storeId));
    check(shift && p.day === today,'Use the open shift and today’s date for drawer transactions.');
    check(p.reverses || expectedDrawer(shift,db) >= p.amountCents,'The expected drawer cash is too low.');
    p.shiftId = shift.id;
    shifts = shifts.map(s => s !== shift ? s : {...s,adjustments:[...s.adjustments,{
      id, type:p.reverses ? 'CASH_IN' : 'CASH_OUT',amountCents:p.amountCents,
      reason:(p.reverses ? 'Reversal · ' : '') + (p.category ?? 'Supplier payment') + ' · ' + id,
      createdAt:now,operatorName:owner.name,
    }]});
  }
  const row:Entry = {id,operatorId:owner.id,operatorName:owner.name,role:owner.role,
    createdAt:now,action:'BOOKS_' + (p.reverses ? 'REVERSE' : p.kind),
    detail:'Owner dashboard · ' + (p.category ?? 'Supplier account'), referenceId:p.reverses ?? p.poId, business:p};
  const result = {...db,shifts,auditLogs:[row,...db.auditLogs]};
  verifyJournal(result);
  return result;
}
