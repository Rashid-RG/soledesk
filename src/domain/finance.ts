import type { ExchangeRecord, ExchangeReplacementLine, ExchangeReturnLine, POSDatabaseSnapshot, Sale, ShoeStyle, ShoeVariant, TenderMethod } from '../types/pos';
import { matchesStock } from './catalog';
import { hasMerchant } from './lankaQr';
import { computeEffectiveSsclCents, portion, refundForUnit, taxedPrice } from './posMath';

const money = (n: number | undefined): n is number => Number.isSafeInteger(n) && n! >= 0;
export const methods: TenderMethod[] = ['CASH','CARD','QR','KOKO','MINTPAY','BANK_TRANSFER','CREDIT','STORE_CREDIT'];
export function paymentMethod(method: TenderMethod | undefined, db: POSDatabaseSnapshot) {
  return method && methods.includes(method) && method !== 'CREDIT' && method !== 'STORE_CREDIT' &&
    (method !== 'QR' || hasMerchant(db.settings.lankaQrMerchantId, db.settings.lankaQrBankCode));
}

export function replacementPrice(db: POSDatabaseSnapshot, style: ShoeStyle, variant: ShoeVariant) {
  const unitPriceCents = variant.priceOverrideCents ?? style.retailPriceCents;
  const taxRateBps = style.taxRateBps ?? db.settings.defaultTaxRateBps;
  return { unitPriceCents, taxRateBps, unitCostCents: style.costPriceCents,
    ...taxedPrice(unitPriceCents, taxRateBps, db.settings.taxMode) };
}

// Repayments are recorded against the customer, without invoice allocations.
// Offset at most the invoice's remaining credit component and the current debt.
export function creditOffset(db: POSDatabaseSnapshot, sale: Sale, delta: number) {
  const balance = db.customers.find(c => c.id === sale.customerId)?.creditBalanceCents ?? 0;
  const credit = sale.tenders.reduce((n,t) => n + (t.method === 'CREDIT' ? t.amountCents : 0),0);
  const applied = db.exchanges.reduce((n,e) => n + (e.originalSaleId === sale.id ? e.creditOffsetCents ?? 0 : 0),0);
  return Math.max(0, Math.min(balance, credit - applied, -delta));
}

export function settlementAmount(e: ExchangeRecord) {
  return e.netDeltaCents + (e.creditOffsetCents ?? 0);
}

export function paidBy(e: ExchangeRecord): TenderMethod | undefined {
  return e.issuedCreditNoteId || e.type === 'RETURN_CREDIT' ? 'STORE_CREDIT' : e.settlementMethod;
}

// Read the original unit amounts in receipt order. Never update or infer a
// catalogue price or a tax rate for an old replacement.
export function traceInvoice(sale: Sale, exchanges: ExchangeRecord[]) {
  const items = new Map(sale.items.map(i => [i.variantId, i]));
  const counts = new Map<string, number>();
  const parts = new Map<string, {returnedTax: number; replacementTax: number | null; sscl: number | null}>();
  let valid = items.size > 0 && items.size === sale.items.length && money(sale.grandTotalCents) && money(sale.taxCents) &&
    money(sale.ssclCents ?? 0) &&
    sale.items.every(i => money(i.qty) && i.qty > 0 && money(i.lineTotalCents) && money(i.taxCents) && i.taxCents <= i.lineTotalCents) &&
    sale.items.reduce((n,i) => n + i.lineTotalCents,0) === sale.grandTotalCents &&
    sale.items.reduce((n,i) => n + i.taxCents,0) === sale.taxCents &&
    new Set(sale.tenders.map(t => t.id)).size === sale.tenders.length &&
    sale.tenders.every(t => methods.includes(t.method) && money(t.amountCents) &&
      (t.method !== 'CASH' || (money(t.receivedCents ?? t.amountCents) && money(t.changeCents ?? 0) &&
        (t.receivedCents ?? t.amountCents) - (t.changeCents ?? 0) === t.amountCents))) &&
    sale.tenders.reduce((n,t) => n + t.amountCents,0) === sale.grandTotalCents;
  if (sale.receipt) {
    const { taxMode } = sale.receipt;
    if (!['inclusive','exclusive'].includes(taxMode) ||
        sale.items.reduce((n,i) => n + i.qty * i.unitPriceCents,0) !== sale.subtotalCents ||
        sale.items.reduce((n,i) => n + i.discountCents,0) !== sale.itemDiscountCents ||
        sale.items.reduce((n,i) => n + (i.orderDiscountCents ?? 0),0) !== sale.cartDiscountCents + sale.loyaltyDiscountCents ||
        sale.items.some(i => {
          const net = i.qty * i.unitPriceCents - i.discountCents - (i.orderDiscountCents ?? 0);
          const price = taxedPrice(net,i.taxRateBps,taxMode);
          return !money(i.unitPriceCents) || !money(i.discountCents) || !money(i.orderDiscountCents) ||
            price.taxCents !== i.taxCents || price.lineTotalCents !== i.lineTotalCents;
        })) valid = false;
  }
  let credit = sale.tenders.reduce((n,t) => n + (t.method === 'CREDIT' ? t.amountCents : 0),0);
  let returned = 0, reversedTax = 0, reversedLevy = 0;
  const base = sale.grandTotalCents - sale.taxCents;
  const levy = (net: number) => base ? portion(sale.ssclCents ?? 0,net,base) : 0;
  for (const e of [...exchanges].sort((a,b) => String(a.exchangeNo).localeCompare(String(b.exchangeNo),'en',{numeric:true}))) {
    let refund = 0, tax = 0;
    credit -= e.creditOffsetCents ?? 0;
    const settlement = settlementAmount(e);
    const method = paidBy(e);
    if (!e.exchangeNo || credit < 0 || (settlement && (!method || !methods.includes(method) || method === 'CREDIT')) ||
        (method === 'STORE_CREDIT' && (!e.issuedCreditNoteId || settlement >= 0)) ||
        (e.ssclDeltaCents !== undefined && !Number.isSafeInteger(e.ssclDeltaCents)) ||
        e.originalSaleId !== sale.id || e.originalReceiptNo !== sale.receiptNo || !e.returnedLines.length ||
        parts.has(e.id) || sale.status === 'VOIDED') valid = false;
    for (const line of e.returnedLines) {
      const original = items.get(line.variantId);
      const index = counts.get(line.variantId) ?? 0;
      if (!original || !money(line.refundUnitCents) || !money(line.qty) || !line.qty || index + line.qty > original.qty ||
          (line.unitIndex !== undefined && line.unitIndex !== index)) { valid = false; continue; }
      const share = (amount: number) => Math.floor(amount / original.qty) * line.qty +
        Math.max(0, Math.min(line.qty, amount % original.qty - index));
      const lineTax = share(original.taxCents);
      if (share(original.lineTotalCents) !== line.refundUnitCents * line.qty ||
          (line.taxCents !== undefined && line.taxCents !== lineTax)) valid = false;
      refund += line.refundUnitCents * line.qty;
      tax += lineTax;
      counts.set(line.variantId, index + line.qty);
    }
    let replacement = 0, replacementTax: number | null = 0;
    for (const line of e.replacementLines) {
      replacement += line.lineTotalCents ?? line.qty * line.unitPriceCents;
      if (!money(line.qty) || !line.qty || !money(line.unitPriceCents)) valid = false;
      if (!money(line.taxCents) || !money(line.taxRateBps) || !e.taxMode) replacementTax = null;
      else {
        const priced = taxedPrice(line.unitPriceCents * line.qty, line.taxRateBps, e.taxMode);
        if (priced.taxCents !== line.taxCents || priced.lineTotalCents !== line.lineTotalCents) valid = false;
        if (replacementTax !== null) replacementTax += line.taxCents;
      }
    }
    if (!money(refund) || !money(replacement) || refund !== e.returnTotalCents || replacement !== e.replacementTotalCents ||
        e.netDeltaCents !== replacement - refund || !money(e.creditOffsetCents ?? 0) ||
        (e.creditOffsetCents ?? 0) > Math.max(-e.netDeltaCents,0)) valid = false;
    returned += refund;
    reversedTax += tax;
    const nextLevy = levy(returned - reversedTax);
    const sscl = e.ssclDeltaCents ?? (e.replacementLines.length || sale.ssclCents === undefined ? null : reversedLevy - nextLevy);
    parts.set(e.id, { returnedTax: tax, replacementTax, sscl });
    reversedLevy = nextLevy;
  }
  if (['PARTIALLY_RETURNED','EXCHANGED'].includes(sale.status) !== (exchanges.length > 0)) valid = false;
  if (sale.items.some(i => (i.returnedQty ?? 0) !== (counts.get(i.variantId) ?? 0))) valid = false;
  return { valid, parts, returned, reversedTax, reversedLevy, levy };
}

export function prepareAdjustment(db: POSDatabaseSnapshot, sale: Sale, lines: ExchangeReturnLine[], pairs: ExchangeReplacementLine[]) {
  const prior = traceInvoice(sale, db.exchanges.filter(e => e.originalSaleId === sale.id));
  if (!prior.valid || sale.status === 'VOIDED' || !lines.length || (sale.receipt && sale.receipt.currencyCode !== db.settings.currencyCode))
    throw Error('Check the original receipt and earlier returns before continuing.');
  const seen = new Set<string>();
  const returnedLines = lines.map(line => {
    const item = sale.items.find(i => i.variantId === line.variantId);
    const variant = db.variants.find(v => v.id === line.variantId);
    const index = item?.returnedQty ?? 0;
    if (!item || !matchesStock(variant,item) || seen.has(line.variantId) || line.qty !== 1 ||
        index !== line.unitIndex || index >= item.qty || line.refundUnitCents !== refundForUnit(item.lineTotalCents,item.qty,index))
      throw Error('Check the remaining return quantity and original stock record.');
    seen.add(line.variantId);
    return { ...line, taxCents: refundForUnit(item.taxCents,item.qty,index) };
  });
  const used = new Map<string,number>();
  const replacementLines = pairs.map(line => {
    const variant = db.variants.find(v => v.id === line.variantId);
    const style = db.styles.find(s => s.id === variant?.styleId);
    const count = (used.get(line.variantId) ?? 0) + 1;
    if (!variant || !style?.active || !matchesStock(variant,{...line,styleId:style.id}) || line.qty !== 1 ||
        count > (variant.branchStock?.[db.settings.activeStoreId] ?? variant.stockQty))
      throw Error('Check stock for the replacement items.');
    used.set(line.variantId,count);
    const price = replacementPrice(db,style,variant);
    if (!Object.values(price).every(money) || price.taxRateBps > 10000 || price.unitPriceCents !== line.unitPriceCents ||
        price.lineTotalCents !== line.lineTotalCents || price.taxCents !== line.taxCents || price.taxRateBps !== line.taxRateBps)
      throw Error('Replacement pricing changed. Select the item again.');
    return { ...line, ...price };
  });
  const returnTotalCents = returnedLines.reduce((n,l) => n + l.refundUnitCents,0);
  const replacementTotalCents = replacementLines.reduce((n,l) => n + l.lineTotalCents,0);
  const taxBack = returnedLines.reduce((n,l) => n + l.taxCents,0);
  const taxAdded = replacementLines.reduce((n,l) => n + l.taxCents,0);
  const netDeltaCents = replacementTotalCents - returnTotalCents;
  const creditOffsetCents = creditOffset(db,sale,netDeltaCents);
  const account = db.customers.find(c => c.id === sale.customerId);
  if (![returnTotalCents,replacementTotalCents,creditOffsetCents].every(money) ||
      (sale.tenders.some(t => t.method === 'CREDIT') && (!account || !money(account.creditBalanceCents ?? 0))))
    throw Error('Check the customer account and payment records.');
  const ssclDeltaCents = computeEffectiveSsclCents(replacementTotalCents - taxAdded,db.settings.ssclEnabled,db.settings.ssclRateBps) +
    prior.reversedLevy - prior.levy(prior.returned - prior.reversedTax + returnTotalCents - taxBack);
  // Reverse only the original points attributable to a refund. Even swaps keep points.
  const refund = Math.max(0,-netDeltaCents);
  const previousRefund = db.exchanges.reduce((n,e) => e.originalSaleId === sale.id ? n + Math.max(0,-e.netDeltaCents) : n,0);
  const finalFreeReturn = !sale.grandTotalCents && !replacementTotalCents &&
    sale.items.every(i => (i.returnedQty ?? 0) + Number(seen.has(i.variantId)) === i.qty) &&
    !db.exchanges.some(e => e.originalSaleId === sale.id && e.replacementTotalCents > 0);
  const share = (points: number) => finalFreeReturn ? points : sale.grandTotalCents && refund ?
    portion(points,previousRefund + refund,sale.grandTotalCents) - portion(points,previousRefund,sale.grandTotalCents) : 0;
  const pointsDelta = share(sale.loyaltyPointsRedeemed ?? 0) - share(sale.loyaltyPointsEarned ?? 0);
  if (!Number.isSafeInteger(pointsDelta) || !Number.isSafeInteger(ssclDeltaCents)) throw Error('Check the original sale totals.');
  return { returnedLines, replacementLines, returnTotalCents, replacementTotalCents, netDeltaCents,
    creditOffsetCents, ssclDeltaCents, pointsDelta, taxMode:db.settings.taxMode, used };
}

export interface Scope {
  branch?: string;
  shift?: string;
  invoices?: Sale[];
  inPeriod?: (createdAt: string) => boolean;
}

function blank() {
  return Object.fromEntries(methods.map(m => [m, 0])) as Record<TenderMethod, number>;
}

// Reports select sales and adjustments by the event's own branch and shift.
// Invoice searches instead follow all linked returns, including later shifts.
export function financialReport(db: POSDatabaseSnapshot, scope: Scope = {}) {
  const invoiceIds = scope.invoices && new Set(scope.invoices.map(s => s.id));
  const selected = (row: {storeId?: string; shiftId?: string | null; createdAt: string}) =>
    (!scope.inPeriod || scope.inPeriod(row.createdAt)) &&
    (!scope.branch || scope.branch === 'ALL' || row.storeId === scope.branch) && (!scope.shift || row.shiftId === scope.shift);
  const sales = db.sales.filter(s => invoiceIds ? invoiceIds.has(s.id) : selected(s));
  const exchanges = db.exchanges.filter(e => invoiceIds ? invoiceIds.has(e.originalSaleId) : selected(e));
  const payments = invoiceIds ? [] : (db.creditPayments ?? []).filter(selected);
  const originals = new Map(db.sales.map(s => [s.id,s]));
  const related = new Map<string,ExchangeRecord[]>();
  const issues = new Set<string>();
  const parts = new Map<string, {returnedTax:number;replacementTax:number|null;sscl:number|null}>();
  const affected = new Set([...sales.map(s=>s.id), ...exchanges.map(e=>e.originalSaleId)]);
  for (const e of db.exchanges) {
    if (!affected.has(e.originalSaleId)) continue;
    if (!related.has(e.originalSaleId)) related.set(e.originalSaleId,[]);
    related.get(e.originalSaleId)!.push(e);
  }
  let taxKnown = true, costKnown = true, levyKnown = true;
  const invalid = new Set<string>();
  const eventCosts = new Map<string,number|null>();
  for (const id of affected) {
    const s = originals.get(id);
    const audit = s && traceInvoice(s,related.get(id) ?? []);
    if (!s || !audit?.valid) {
      issues.add((s?.receiptNo ?? id) + ' · check original amounts and return quantities');
      invalid.add(id);
      taxKnown = costKnown = levyKnown = false;
      continue;
    }
    for (const [key,part] of audit.parts) parts.set(key,part);
  }
  const tender = blank(), changes = blank(), repayments = blank(), byMethod = blank();
  const sizes = new Map<string,number>();
  const byInvoice = new Map<string,number>();
  let gross = 0, returned = 0, replaced = 0, tax = 0, levy = 0, units = 0, cost = 0;
  function addItem(id: string, i: {sizeLabel?:string; euSize:number}, qty: number, unitCost: number | undefined, stockQty = qty) {
    const label = i.sizeLabel || (i.euSize > 0 ? 'EU ' + i.euSize : 'One Size');
    sizes.set(label,(sizes.get(label) ?? 0) + qty);
    units += qty;
    const change = stockQty * (unitCost ?? 0);
    if (stockQty && !money(unitCost) || !Number.isSafeInteger(change)) {
      costKnown = false;
      eventCosts.set(id,null);
    } else {
      cost += change;
      if (eventCosts.get(id) !== null) eventCosts.set(id,(eventCosts.get(id) ?? 0)+change);
    }
  }
  for (const s of sales) {
    if (s.status === 'VOIDED') continue;
    gross += s.grandTotalCents;
    byInvoice.set(s.id,s.grandTotalCents);
    tax += s.taxCents;
    if (s.ssclCents === undefined) levyKnown = false;
    else levy += s.ssclCents;
    if (invalid.has(s.id)) eventCosts.set(s.id,null);
    for (const line of s.items) addItem(s.id,line,line.qty,line.unitCostCents);
    for (const t of s.tenders) if (methods.includes(t.method)) tender[t.method] += t.amountCents;
  }
  for (const e of exchanges) {
    const original = originals.get(e.originalSaleId);
    const part = parts.get(e.id);
    if (!part) eventCosts.set(e.id,null);
    if (!part || part.replacementTax === null) {
      issues.add(e.exchangeNo + ' · incomplete historical tax details');
      taxKnown = false;
    } else tax += part.replacementTax - part.returnedTax;
    if (part?.sscl == null) levyKnown = false;
    else levy += part.sscl;
    returned += e.returnTotalCents;
    replaced += e.replacementTotalCents;
    byInvoice.set(e.originalSaleId,(byInvoice.get(e.originalSaleId) ?? 0) + e.netDeltaCents);
    for (const line of e.returnedLines) {
      const item = original?.items.find(i => i.variantId === line.variantId);
      addItem(e.id,item ?? line,-line.qty,item?.unitCostCents,line.restock ? -line.qty : 0);
    }
    for (const line of e.replacementLines) addItem(e.id,line,line.qty,line.unitCostCents);
    const amount = settlementAmount(e);
    const method = paidBy(e);
    changes.CREDIT -= e.creditOffsetCents ?? 0;
    if (amount && method && methods.includes(method)) changes[method] += amount;
    else if (amount) issues.add(e.exchangeNo + ' · check settlement method');
    if (e.issuedCreditNoteId && !db.storeCredits.some(c => c.id === e.issuedCreditNoteId &&
        c.originalAmountCents === -amount && (!c.sourceExchangeId || c.sourceExchangeId === e.id)))
      issues.add(e.exchangeNo + ' · check issued voucher');
  }
  for (const p of payments) {
    if (methods.includes(p.method) && !['CREDIT','STORE_CREDIT'].includes(p.method) && money(p.amountCents) && p.amountCents > 0) repayments[p.method] += p.amountCents;
    else issues.add(p.id + ' · check account payment');
  }
  const net = gross - returned + replaced;
  for (const m of methods) byMethod[m] = tender[m] + changes[m];
  const difference = net - methods.reduce((n,m) => n + byMethod[m],0);
  if (difference) issues.add('Net sales and recorded settlements differ');
  const topSizes = [...sizes.entries()].filter(([,n]) => n>0).sort((a,b) => b[1]-a[1]).slice(0,6);
  return { sales, exchanges, payments, parts, byInvoice, gross, returned, replaced, net, units, topSizes,
    tax: taxKnown ? tax : null, levy: levyKnown ? levy : null,
    invalidInvoiceIds:invalid, eventCosts, cost: costKnown ? cost : null,
    profit: taxKnown && costKnown ? net - tax - cost : null, tender, changes, repayments, byMethod,
    difference, issues:[...issues] };
}
