import type { AuditLogEntry, Customer, DiscountSpec, MemberTier, POSDatabaseSnapshot as DB, Promotion, Sale, WarrantyEvent } from '../types/pos';
import { calendar, validDay } from './journal';
import { normalizeWhatsAppPhone } from './posMath';
import { offsetDay, whole } from './stockPlan';

export const tiers = ['Member', 'Silver', 'Gold'] as const;
export function tier(c: Customer): MemberTier {
  return c.lifetimeSpendCents >= 7_500_000 ? 'Gold' : c.lifetimeSpendCents >= 2_500_000 ? 'Silver' : 'Member';
}

export const todayAtShop = (db: DB, now = new Date().toISOString()) => calendar(db.settings.timezone)(now);
export class CustomerError extends Error {}

function validOffer(p: Promotion) {
  return !!p.id && !!p.title?.trim() && p.title.length <= 50 &&
    whole(p.bps) && p.bps > 0 && p.bps < 10000 && validDay(p.from) && validDay(p.through) &&
    p.from <= p.through && (p.audience === 'Everyone' || tiers.includes(p.audience));
}

export function offers(db: DB) {
  const stopped = new Set(db.auditLogs.flatMap(a => a.stoppedPromotionId ? [a.stoppedPromotionId] : []));
  return db.auditLogs.flatMap(a => a.promotion && a.role === 'manager' && validOffer(a.promotion) &&
    !stopped.has(a.promotion.id) ? [a.promotion] : []);
}

export function eligibleOffers(db: DB, c?: Customer | null, day = todayAtShop(db)) {
  return offers(db).filter(p => p.from <= day && day <= p.through &&
    (p.audience === 'Everyone' || (c && tiers.indexOf(tier(c)) >= tiers.indexOf(p.audience))))
    .sort((a,b) => b.bps - a.bps);
}

// Check at payment start. A recovered payment honours the offer on its saved basket.
export function checkoutOffer(db: DB, discount: DiscountSpec | null, customerId: string | null, at: string) {
  if (!discount?.promotionId) return;
  const customer = db.customers.find(c => c.id === customerId);
  const p = eligibleOffers(db, customer, todayAtShop(db, at)).find(p => p.id === discount.promotionId);
  if (!p || discount.type !== 'PERCENT' || discount.value !== p.bps)
    throw new CustomerError('Offer no longer available. Remove it and review the basket.');
  return p;
}

export function dueDay(db: DB, customer: Customer, now: string) {
  const days = customer.creditDays;
  if (days === undefined) return;
  if (!whole(days) || days > 365) throw new CustomerError('Review the customer credit terms.');
  return offsetDay(todayAtShop(db, now), days);
}

// The ledger records repayments at customer level. Apply them oldest first for reminders only.
// Never guess a due date for an opening balance or a historical invoice.
export function creditSchedule(db: DB, today = todayAtShop(db)) {
  const offsets = new Map<string, number>();
  for (const e of db.exchanges)
    offsets.set(e.originalSaleId, (offsets.get(e.originalSaleId) ?? 0) + (e.creditOffsetCents ?? 0));
  const payments = new Map<string, number>();
  for (const p of db.creditPayments ?? [])
    payments.set(p.customerId, (payments.get(p.customerId) ?? 0) + p.amountCents);
  const invoices = new Map<string, {sale: Sale; amount: number}[]>();
  for (const sale of db.sales) {
    if (!sale.customerId || sale.status === 'VOIDED') continue;
    const amount = sale.tenders.reduce((n,t) => n + (t.method === 'CREDIT' ? t.amountCents : 0), 0)
      - (offsets.get(sale.id) ?? 0);
    if (!amount) continue;
    if (!invoices.has(sale.customerId)) invoices.set(sale.customerId, []);
    invoices.get(sale.customerId)!.push({sale, amount});
  }
  const schedule = new Map<string, {overdue: number; undated: number; next: string; review: boolean}>();
  for (const c of db.customers) {
    const rows = invoices.get(c.id) ?? [];
    let paid = payments.get(c.id) ?? 0;
    const balance = c.creditBalanceCents ?? 0;
    const review = !whole(balance) || !whole(paid) || rows.some(r => !whole(r.amount)) ||
      rows.reduce((n,r) => n + r.amount, 0) - paid !== balance;
    let overdue = 0, undated = 0, next = '';
    if (!review) for (const {sale, amount} of rows.sort((a,b) => a.sale.createdAt.localeCompare(b.sale.createdAt))) {
      const left = Math.max(0, amount - paid);
      paid = Math.max(0, paid - amount);
      if (!left) continue;
      const date = sale.creditDueDay;
      if (!date || !validDay(date)) undated += left;
      else {
        if (date < today) overdue += left;
        if (!next || date < next) next = date;
      }
    }
    schedule.set(c.id, {overdue, undated, next, review});
  }
  return schedule;
}

export function contactNumber(db: DB, phone: string) {
  if (!/^\+?[\d ()-]+$/.test(phone.trim())) return '';
  const number = normalizeWhatsAppPhone(phone, db.settings.whatsappCountryCode || '94');
  return /^[1-9]\d{8,14}$/.test(number) && (!number.startsWith('94') || number.length === 11) ? number : '';
}

export function canMarket(db: DB, c: Customer) {
  const phone = contactNumber(db, c.phone);
  return !!phone && c.marketing?.allowed === true && c.marketing.phone === phone &&
    !db.customers.some(other => other.id !== c.id && contactNumber(db, other.phone) === phone);
}

export type CustomerAction =
  | {kind: 'PROFILE'; customer: Customer; original?: Customer; consent: boolean}
  | {kind: 'OFFER'; offer: Omit<Promotion,'id'>}
  | {kind: 'STOP'; id: string}
  | {kind: 'CLAIM'; saleId: string; variantId: string; note: string}
  | {kind: 'RESOLVE'; claimId: string; status: Exclude<WarrantyEvent['status'],'Open'>; note: string};

export function openClaims(db: DB) {
  const resolved = new Set(db.auditLogs.flatMap(a => a.warranty && a.warranty.status !== 'Open' ? [a.warranty.claimId] : []));
  return db.auditLogs.flatMap(a => a.warranty?.status === 'Open' && !resolved.has(a.warranty.claimId) ? [a.warranty] : []);
}

export function applyCustomer(db: DB, action: CustomerAction, id: string, now = new Date().toISOString()): DB {
  const op = db.settings.operators.find(o => o.id === db.settings.activeOperatorId);
  if (!id || db.auditLogs.some(a => a.id === id)) throw new CustomerError('Check the latest saved change.');
  if (!op || db.heldSales.some(h => h.checkout)) throw new CustomerError('Finish payment and sign in first.');
  const remote = db.settings.network && db.settings.network.main!==db.settings.activeStoreId;
  if (remote && (action.kind==='OFFER' || action.kind==='STOP' ||
      (action.kind==='PROFILE' && (action.original || action.consent))))
    throw new CustomerError('Manage existing customers and promotions at the main register.');
  const manager = op.role === 'manager' && !remote;
  if (op.role!=='manager' && action.kind !== 'PROFILE' && action.kind !== 'CLAIM')
    throw new CustomerError('Ask a manager to save this change.');
  const log: AuditLogEntry = {id, operatorId: op.id, operatorName: op.name, role: op.role,
    createdAt: now, action: 'CUSTOMER_' + action.kind, detail: '', referenceId: id};
  let customers = db.customers;
  if (action.kind === 'PROFILE') {
    const c = action.customer;
    const old = customers.find(row => row.id === c.id);
    if (!c.id || old !== action.original || !c.name.trim() || !c.phone.trim())
      throw new CustomerError('Check the name and phone or reopen this profile.');
    const creditLimitCents = manager ? c.creditLimitCents : old?.creditLimitCents;
    const creditDays = manager ? c.creditDays : old?.creditDays;
    if ((creditLimitCents !== undefined && !whole(creditLimitCents)) ||
        (creditDays !== undefined && (!whole(creditDays) || creditDays > 365)))
      throw new CustomerError('Check the credit limit and payment terms.');
    const phone = contactNumber(db, c.phone);
    if (db.settings.network && phone && customers.some(row=>row.id!==c.id && contactNumber(db,row.phone)===phone))
      throw new CustomerError('This number is already registered. Look up the customer first.');
    if (action.consent && (!phone || customers.some(row => row.id !== c.id && contactNumber(db, row.phone) === phone)))
      throw new CustomerError('Offers require a valid, unique WhatsApp number. Check the phone or clear consent.');
    const unchanged = old?.marketing && old.marketing.phone === phone && old.marketing.allowed === action.consent;
    const next: Customer = {...c, creditDays, creditLimitCents, pointsDebt:old?.pointsDebt,
      registeredAtBranch:old?.registeredAtBranch ?? (remote ? db.settings.activeStoreId : undefined),
      marketing: unchanged ? old.marketing : {phone, allowed: action.consent === true, at: now, operatorId: op.id},
      creditBalanceCents: old?.creditBalanceCents ?? 0, lifetimeSpendCents: old?.lifetimeSpendCents ?? 0,
      loyaltyPoints: old?.loyaltyPoints ?? 0, visitCount: old?.visitCount ?? 0,
      createdAt: old?.createdAt ?? now, updatedAt: now};
    customers = old ? customers.map(row => row === old ? next : row) : [next, ...customers];
    log.referenceId = c.id;
    log.detail = (old ? 'Updated' : 'Added') + ' customer · WhatsApp offers ' + (action.consent ? 'allowed' : 'off') +
      (unchanged ? ' (unchanged)' : '') + ' · credit limit in cents ' + (creditLimitCents ?? 'unset') + ' · days ' + (creditDays ?? 'unset');
  } else if (action.kind === 'OFFER') {
    const p = {...action.offer, title: action.offer.title.trim(), id};
    if (!validOffer(p) || p.through < todayAtShop(db, now)) throw new CustomerError('Check the offer name, percentage and dates.');
    log.promotion = p;
    log.detail = 'Published ' + p.title + ' · ' + (p.bps / 100) + '%';
  } else if (action.kind === 'STOP') {
    const p = offers(db).find(p => p.id === action.id);
    if (!p) throw new CustomerError('This offer is no longer active.');
    log.stoppedPromotionId = p.id;
    log.detail = 'Stopped ' + p.title;
  } else {
    const note = action.note.trim();
    if (!note || note.length > 240) throw new CustomerError('Enter a short description.');
    const active = openClaims(db);
    if (action.kind === 'CLAIM') {
      const {saleId, variantId} = action;
      const sale = db.sales.find(s => s.id === saleId);
      const line = sale?.items.find(i => i.variantId === variantId);
      if (!sale || (db.settings.network && sale.storeId!==db.settings.activeStoreId) || sale.status === 'VOIDED' || !line || line.qty <= (line.returnedQty ?? 0) ||
          active.some(w => w.saleId === saleId && w.variantId === variantId))
        throw new CustomerError('Check the receipt, returned items and existing claims.');
      log.warranty = {claimId: id, saleId, variantId, status: 'Open', note};
    } else {
      const claim = active.find(w => w.claimId === action.claimId);
      if (!claim || !['Repaired','Declined','Closed'].includes(action.status)) throw new CustomerError('Check the claim status.');
      log.warranty = {...claim, status: action.status, note};
    }
    log.referenceId = log.warranty.saleId;
    log.detail = 'Warranty · ' + log.warranty.status;
  }
  return {...db, customers, auditLogs: [log, ...db.auditLogs]};
}
