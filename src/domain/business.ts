import type { POSDatabaseSnapshot } from '../types/pos';
import { offsetDate } from './financialViews';
import { financialReport } from './finance';
import { calendar, entries, payables, signed, validDay, verifyJournal } from './journal';

export type Period = 'Day' | 'Last 7 days' | 'Month' | 'Year' | 'Custom';
export function range(period:Period, anchor:string, end:string) {
  if (!validDay(anchor)) return;
  if (period === 'Last 7 days') {
    const from=offsetDate(anchor,-6);
    return validDay(from) ? {from,to:anchor} : undefined;
  }
  if (period === 'Day') return {from:anchor,to:anchor};
  if (period === 'Year') return {from:anchor.slice(0,4)+'-01-01',to:anchor.slice(0,4)+'-12-31'};
  if (period === 'Month') {
    const month = anchor.slice(0,7);
    const date = new Date(month+'-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth()+1,0);
    return {from:month+'-01',to:date.toISOString().slice(0,10)};
  }
  if (validDay(end) && anchor <= end) return {from:anchor,to:end};
}

export function businessReport(db:POSDatabaseSnapshot, from:string, to:string, branch='ALL') {
  if (!range('Custom',from,to)) throw Error('Check the reporting dates.');
  const day = calendar(db.settings.timezone);
  const includes = (d:string) => from <= d && d <= to;
  const matches = (id?:string) => branch === 'ALL' || id === branch;
  const finance = financialReport(db,{branch,inPeriod:iso=>includes(day(iso))});
  const issues = [...finance.issues];
  try { new Intl.DateTimeFormat('en',{timeZone:db.settings.timezone}); }
  catch { issues.push('Invalid time zone. Reports use Asia/Colombo until corrected in Settings.'); }
  let verified = true;
  try { verifyJournal(db); } catch {
    issues.push('Check expense, supplier and drawer records before using these totals.');
    verified = false;
  }
  const journal = entries(db).filter(r=>matches(r.business.storeId) && includes(r.business.day))
    .sort((a,b)=>b.business.day.localeCompare(a.business.day) || b.createdAt.localeCompare(a.createdAt));
  const byCategory = new Map<string,number>();
  const trend = new Map<string,{sales:number;expenses:number;tax:number|null;cost:number|null;invoices:number}>();
  const bucket = (date:string) => {
    if (!trend.has(date)) trend.set(date,{sales:0,expenses:0,tax:0,cost:0,invoices:0});
    return trend.get(date)!;
  };
  // Attribute each event to its own shop day, including later returns at another branch.
  const addEvent = (date:string,id:string,sales:number,tax:number|null,invoice:boolean) => {
    const b=bucket(date);
    b.sales+=sales;
    if (invoice) b.invoices++;
    const cost=finance.eventCosts.get(id);
    b.cost=b.cost===null || cost==null ? null : b.cost+cost;
    b.tax=b.tax===null || tax===null ? null : b.tax+tax;
  };
  let expenses = 0, supplierPayments = 0;
  for (const {business:p} of journal) {
    if (p.kind === 'EXPENSE') {
      const value = signed(p);
      expenses += value;
      const label = p.category ?? 'Other';
      byCategory.set(label,(byCategory.get(label) ?? 0)+value);
      bucket(p.day).expenses += value;
    } else if (p.kind === 'SUPPLIER_PAYMENT') supplierPayments += signed(p);
  }
  const customers = db.customers.map(c=>({id:c.id,name:c.name,balance:c.creditBalanceCents ?? 0,limit:c.creditLimitCents}))
    .sort((a,b)=>b.balance-a.balance);
  const outstanding = customers.reduce((n,c)=>n+c.balance,0);
  const orders = payables(db).filter(a=>matches(a.po.storeId) && (a.received || a.invalid || a.paid));
  const suppliers = new Map<string,{name:string;received:number;paid:number;due:number;review:number}>();
  for (const a of orders) {
    const { supplierId:id,supplierName:name } = a.po;
    const row = suppliers.get(id) ?? {name,received:0,paid:0,due:0,review:0};
    if (!a.invalid) { row.received += a.received; row.paid += a.paid; }
    row.due += a.due ?? 0;
    if (a.due === null) row.review++;
    suppliers.set(id,row);
  }
  const payable = orders.reduce((n,a)=>n+(a.due ?? 0),0);
  const review = orders.filter(a=>a.due === null).length;
  const movements: {date:string; branch?:string; id:string; name:string; reference:string; kind:string; change:number}[]=[];
  const invoices = new Map(db.sales.map(s=>[s.id,s]));
  for (const s of finance.sales) {
    if (s.status === 'VOIDED') continue;
    const date = day(s.createdAt);
    addEvent(date,s.id,s.grandTotalCents,finance.invalidInvoiceIds.has(s.id)?null:s.taxCents,true);
    const charge = s.tenders.reduce((n,t)=>n+(t.method === 'CREDIT'?t.amountCents:0),0);
    if (charge) movements.push({date,branch:s.storeId,id:s.customerId ?? '',name:s.customerName ?? '',
      reference:s.receiptNo,kind:'On account',change:charge});
  }
  for (const e of finance.exchanges) {
    const date = day(e.createdAt);
    const part=finance.parts.get(e.id);
    addEvent(date,e.id,e.netDeltaCents,part?.replacementTax==null ? null : part.replacementTax-part.returnedTax,false);
    const s = invoices.get(e.originalSaleId);
    if (e.creditOffsetCents) movements.push({date,branch:e.storeId,id:s?.customerId ?? '',name:s?.customerName ?? '',
      reference:e.exchangeNo,kind:'Credit offset',change:-e.creditOffsetCents});
  }
  for (const p of finance.payments) movements.push({date:day(p.createdAt),branch:p.storeId,id:p.customerId,
    name:p.customerName,reference:p.reference || p.id,kind:'Repayment',change:-p.amountCents});
  const ids = new Set(customers.map(c=>c.id));
  for (const m of movements) if (!ids.has(m.id)) issues.push(m.reference+' · customer account missing');
  const payments = finance.payments.reduce((n,p)=>n+p.amountCents,0);
  const revenue = finance.tax === null ? null : finance.net - finance.tax;
  const net = !verified || finance.profit === null ? null : finance.profit - expenses;
  const afterLevy = net === null || finance.levy === null ? null : net - finance.levy;
  if (finance.cost === null) issues.push('Gross and net profit need complete historical costs and invoice details.');
  if (finance.levy === null) issues.push('Estimated SSCL is unavailable for this period.');
  if (review) issues.push(review+' received order(s) need review. Supplier totals include only confirmed balances.');
  if (![expenses,supplierPayments,finance.net,revenue,finance.cost,finance.tax,finance.profit,net,afterLevy,payments,
      outstanding,payable].every(n=>n===null || Number.isSafeInteger(n))) throw Error('Totals exceed the reporting limit. Choose a shorter period.');
  const summary: [string,number|null][] = [
    ['Original sales',finance.gross],['Returns',-finance.returned],['Replacements',finance.replaced],
    ['Net sales including VAT',finance.net],['Net VAT',finance.tax],['Sales excluding VAT',revenue],
    ['Cost of goods sold',finance.cost],['Gross profit',finance.profit],['Operating expenses',expenses],
    ['Net profit before levies and income tax',net],['Estimated SSCL',finance.levy],
    ['Estimated profit after SSCL',afterLevy],['Customer repayments',payments],['Supplier payments',supplierPayments],
  ];
  const daily=[...trend].sort(([a],[b])=>a.localeCompare(b)).map(([date,b])=>{
    const revenue=b.tax===null ? null : b.sales-b.tax;
    const gross=revenue===null || b.cost===null ? null : revenue-b.cost;
    const profit=gross===null || !verified ? null : gross-b.expenses;
    if (![b.sales,b.tax,b.cost,b.expenses,revenue,gross,profit].every(n=>n===null || Number.isSafeInteger(n)))
      throw Error('Check the daily totals before exporting.');
    return {date,...b,revenue,gross,profit};
  });
  return {from,to,branch,finance,summary,revenue,net,afterLevy,expenses,byCategory,issues,journal,verified,
    customers,outstanding,suppliers,orders,payable,review,movements,payments,supplierPayments,
    daily};
}

export type BusinessReport = ReturnType<typeof businessReport>;
