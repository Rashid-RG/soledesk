import type { StoredRegister, BackupFolder } from '../storage/idbStore';

export function updateBlock(store: StoredRegister, basket: boolean, writing: boolean) {
  if (writing) return 'Wait for changes to finish saving.';
  if (store.snapshot.heldSales.some(sale => sale.checkout)) return 'Review the interrupted payment first.';
  if (basket) return 'Finish or hold the current basket first.';
  if (store.snapshot.shifts.some(shift => shift.status === 'OPEN')) return 'Close all register shifts in Reports first.';
  if (!store.protection?.resetVerifier) return 'Set up the owner recovery key first.';
  return '';
}

export function checkUpdateBackup(store: StoredRegister, result: BackupFolder['last']) {
  if (!result || !store.protection || result.generation !== store.protection.generation ||
      result.revision !== store.revision) {
    throw new Error('A fresh backup could not be verified. Check your backup folder and try again.');
  }
}
