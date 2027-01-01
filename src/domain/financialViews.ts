import type { AuditLogEntry, ShiftSession } from '../types/pos';
import { LKR_DENOMINATIONS, formatMoney, getTenderLabel, parsePaymentCents } from './posMath';
import { financialReport, methods } from './finance';
import { calendar, validDay } from './journal';

export type Report = ReturnType<typeof financialReport>;
export type Statements = Record<string,string>;
export type Dates = {from:string;to:string};

export function offsetDate(day:string, offset:number) {
  if (!validDay(day)) return '';
  const d = new Date(day+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+offset);
  return d.toISOString().slice(0,10);
}

export function filterAudit(logs:AuditLogEntry[], zone:string, dates:Dates|undefined, action:string, operator:string, text:string) {
  const day=calendar(zone);
  const search=text.trim().toLowerCase();
  return logs.filter(a=>{
    if (action && a.action!==action || operator && a.operatorId!==operator) return false;
    if (dates) {
      const date=day(a.createdAt);
      if (!date || date<dates.from || date>dates.to) return false;
    }
    return !search || [a.operatorName,a.role,a.action,a.detail].join(' ').toLowerCase().includes(search);
  });
}

// Empty is different from an explicit zero. Never round a partial note or coin.
export function countedNotes(raw:Statements) {
  let total=0, entered=false;
  const counts:Record<string,number>={};
  for(const d of LKR_DENOMINATIONS) {
    const value=(raw[d.key] ?? '').trim();
    if(!value) continue;
    entered=true;
    if(!/^\d+$/.test(value)) return {error:'Enter whole numbers of notes and coins.'};
    const qty=Number(value);
    total+=qty*d.valueCents;
    if(!Number.isSafeInteger(total)) return {error:'Check the count. The total is too large.'};
    if(qty) counts[d.key]=qty;
  }
  return entered ? {total,counts} : {error:'Enter a count, including zero for an empty drawer.'};
}

export function drawerLines(shift:ShiftSession, report:Report) {
  const adjustments=(type:'CASH_IN'|'CASH_OUT')=>shift.adjustments.reduce((n,a)=>n+(a.type===type?a.amountCents:0),0);
  const lines:[string,number][]=[
    ['Opening cash',shift.openingFloatCents],['Cash sales after change',report.tender.CASH],
    ['Returns and exchanges',report.changes.CASH],['Cash repayments',report.repayments.CASH],
    ['Cash in',adjustments('CASH_IN')],['Cash out',-adjustments('CASH_OUT')],
  ];
  const rebuilt=lines.reduce((n,[,value])=>n+value,0);
  const rows:[string,number|undefined][]=[...lines,['Rebuilt drawer total',rebuilt]];
  const closed=shift.status==='CLOSED';
  if(closed) rows.push(['Expected at close',shift.expectedCashCents],['Counted at close',shift.closingCountedCents],
    ['Recorded variance',shift.varianceCents]);
  const check=rows.some(([,n])=>!Number.isSafeInteger(n)) || (closed &&
    (rebuilt!==shift.expectedCashCents || shift.closingCountedCents! - shift.expectedCashCents! !== shift.varianceCents));
  return {rows,rebuilt,check};
}

export function statementRows(r:Report, drafts:Statements) {
  return methods.filter(m=>!['CREDIT','STORE_CREDIT','CASH'].includes(m)).map(method=>{
    const raw=(drafts[method] ?? '').trim();
    const amount=raw.startsWith('-') ? -parsePaymentCents(raw.slice(1)) : parsePaymentCents(raw);
    const expected=r.byMethod[method]+r.repayments[method];
    const variance=amount-expected;
    const status=!raw?'Unchecked':!Number.isSafeInteger(variance)?'Check amount':variance===0?'Matched':'Difference';
    return {method,expected,amount,variance,status};
  });
}

// All user-originated labels remain text. Invalid and missing amounts stay blank.
export function financeCsv(rows:(string|number|undefined|null)[][]) {
  return rows.map(row=>row.map(value=>{
    if(value==null) return '';
    if(typeof value==='number') return Number.isSafeInteger(value) ? formatMoney(value,'').replaceAll(',','') : '';
    const safe=/^\s*[=+@-]/.test(value) ? "'"+value : value;
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}

export function providerCsv(r:Report, drafts:Statements, scope:string, currency:string) {
  return financeCsv([['Scope','Currency','Provider','Net sales','Repayments','Expected','Statement before fees','Statement less expected','Status'],
    ...statementRows(r,drafts).map(({method,expected,amount,variance,status})=>[
      scope,currency,getTenderLabel(method),r.byMethod[method],r.repayments[method],expected,amount,variance,status])]);
}

export function drawerCsv(shift:ShiftSession,r:Report,currency:string) {
  const {rows,check}=drawerLines(shift,r);
  return financeCsv([['Shift','Branch','Opened UTC','Closed UTC','Operator','Currency','Measure','Amount','Status'],
    ...rows.map(([label,value])=>[shift.id,shift.storeName || shift.storeId,shift.openedAt,shift.closedAt,
      shift.operatorName,currency,label,value,check || r.issues.length?'Review':shift.status])]);
}
