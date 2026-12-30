import type {BackupStatus} from '../storage/automaticBackup';
import type {POSDatabaseSnapshot as DB} from '../types/pos';
import {unsafeVariants} from './stockPlan';
import {traceInvoice} from './finance';

export function recoveryReminders(configured:boolean,status:BackupStatus,checkedAt?:string,now=Date.now()) {
  const messages:string[]=[];
  const due=(time:string|undefined,days:number)=>{
    const age=now-Date.parse(time ?? '');
    return !Number.isFinite(age) || age< -300000 || age>=days*86400000;
  };
  if (!configured) return ['Create a recovery key in Settings and keep it off the counter.'];
  if (status.error) messages.push('Backup failed. Check folder access and free space, then back up again.');
  else if (!status.busy && !status.pending && !status.folder) messages.push('Choose a backup folder in Settings.');
  else if (due(status.last?.verifiedAt,1)) messages.push('No folder backup verified in the last 24 hours. Back up now.');
  if (due(checkedAt,30)) messages.push('Test the recovery key in Settings every 30 days.');
  return messages;
}

export function auditTrading(db:DB) {
  const issues:string[]=[];
  const unsafe=unsafeVariants(db);
  if (unsafe.size) issues.push('Check codes, size, colour and stock for '+unsafe.size+' variants.');
  const returns=new Map<string,DB['exchanges']>();
  for (const e of db.exchanges) {
    const rows=returns.get(e.originalSaleId) ?? [];
    rows.push(e);
    returns.set(e.originalSaleId,rows);
  }
  let invalid=0;
  for (const sale of db.sales) {
    if (!traceInvoice(sale,returns.get(sale.id) ?? []).valid) invalid++;
    returns.delete(sale.id);
  }
  if (invalid || returns.size) issues.push('Review '+(invalid+returns.size)+' invoice or return histories.');
  if (db.heldSales.some(h=>h.checkout)) issues.push('Review the unfinished payment before taking money again.');
  return issues;
}
