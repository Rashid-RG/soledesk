import type { POSDatabaseSnapshot } from '../types/pos';
import type { BusinessReport } from './business';
import { buildSalesCsv } from './csv';
import { payFrom, signed } from './journal';
import { financeCsv } from './financialViews';

export const exportsList = ['Profit and loss','Daily performance','Sales and VAT','Business journal','Customer balances','Customer activity','Supplier balances'] as const;
export type ExportName = typeof exportsList[number];

export function accountantCsv(name:ExportName,r:BusinessReport,db:POSDatabaseSnapshot,now:string) {
  const currency = db.settings.currencyCode;
  const rows: (string|number|null|undefined)[][] = [];
  const poMap = new Map(db.purchaseOrders.map(p=>[p.id,p]));
  switch(name) {
    case 'Sales and VAT': return buildSalesCsv(r.finance.sales,db.settings,r.finance,true);
    case 'Profit and loss': {
      rows.push(['From','Through','Time zone','Branch','Currency','Measure','Amount','Review']);
      const add = (label:string,amount:number|null,review='') => rows.push([r.from,r.to,db.settings.timezone,r.branch,
        currency,label,amount,review || (amount === null ? 'Unavailable' : '')]);
      for (const [label,value] of r.summary) add(label,value);
      for (const [label,value] of r.byCategory) add('Expense detail · '+label,value);
      for (const issue of r.issues) add('Review',null,issue);
      break;
    }
    case 'Daily performance':
      rows.push(['Business date','Time zone','Branch','Currency','Invoices','Net sales incl VAT','Net VAT',
        'Sales excl VAT','Cost of goods','Gross profit','Expenses','Net profit before levies and income tax','Status']);
      for (const d of r.daily) rows.push([d.date,db.settings.timezone,r.branch,currency,String(d.invoices),
        d.sales,d.tax,d.revenue,d.cost,d.gross,d.expenses,d.profit,d.profit===null?'Unavailable':r.issues.length?'Review period':'']);
      break;
    case 'Business journal':
      rows.push(['Business date','Recorded UTC','Branch','Entry ID','Type','Category','Purchase order','Supplier',
        'Payment source','Currency','Signed amount','Reference','Note','Operator','Reverses','Shift']);
      for (const a of r.journal) {
        const p = a.business, po = poMap.get(p.poId ?? '');
        rows.push([p.day,a.createdAt,p.storeId,a.id,p.kind,p.category,po?.poNumber,po?.supplierName,
          payFrom[p.method],currency,signed(p),p.reference,p.note,a.operatorName,p.reverses,p.shiftId]);
      }
      break;
    case 'Customer balances':
      rows.push(['As of UTC','Scope','Customer ID','Customer','Currency','Outstanding','Credit limit']);
      for (const c of r.customers) rows.push([now,'All branches',c.id,c.name,currency,c.balance,c.limit]);
      break;
    case 'Customer activity':
      rows.push(['Business date','Branch','Customer ID','Customer','Reference','Activity','Currency','Balance change']);
      for (const m of r.movements) rows.push([m.date,m.branch,m.id,m.name,m.reference,m.kind,currency,m.change]);
      break;
    case 'Supplier balances':
      rows.push(['As of UTC','Branch','Supplier ID','Supplier','Order','Currency','Received cost','Paid including opening','Due','Status']);
      for (const a of r.orders) rows.push([now,a.po.storeId,a.po.supplierId,a.po.supplierName,a.po.poNumber,
        currency,a.invalid ? null : a.received,a.due === null ? null : a.paid,a.due,
        a.invalid ? 'Check order' : a.unconfirmed ? 'Confirm previous payments' : a.due ? 'Open' : 'Settled']);
  }
  return financeCsv(rows);
}
