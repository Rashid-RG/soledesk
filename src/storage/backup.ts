import { verifyJournal } from '../domain/journal';
import { createShop } from '../data/shop';
import { matchesPin } from '../domain/pinCrypto';
import { prepareOperator, sharedSettings } from '../domain/staff';
import { mergeCounters } from '../domain/syncMerge';
import type { POSDatabaseSnapshot, StoreSettings } from '../types/pos';
import {
  COLLECTION_STORES, CURRENT_SCHEMA_VERSION, checkLimited, commitSnapshot, parseImportedSnapshot,
  type Protection, type StoredRegister,
} from './idbStore';

const utf8 = new TextEncoder();
const magic = utf8.encode('SoleDesk/1\n');
const MAX_BYTES = 64 * 1024 * 1024;
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
type BusinessData = Omit<POSDatabaseSnapshot, 'settings'> & { settings: ReturnType<typeof sharedSettings> };

export function issueCode() {
  return hex(crypto.getRandomValues(new Uint8Array(32))).toUpperCase().match(/.{8}/g)!.join('-');
}

function codeBytes(code: string) {
  const clean = code.replace(/[\s-]/g, '');
  if (!/^[0-9a-f]{64}$/i.test(clean)) throw new Error('Check the recovery key.');
  return Uint8Array.from(clean.match(/../g)!, pair => parseInt(pair, 16));
}

async function importKey(code: string) {
  return crypto.subtle.importKey('raw', codeBytes(code), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function verifier(code: string, shopId: string) {
  const bytes = utf8.encode('SoleDesk owner reset v1/' + shopId + '/' + hex(codeBytes(code)));
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function enroll(code: string, ownerId: string, shopId: string = crypto.randomUUID()): Promise<Protection> {
  return { shopId, ownerId, generation: crypto.randomUUID(), key: await importKey(code),
    resetVerifier: await verifier(code, shopId) };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Backup incomplete or totals do not match. Keep the current register and try another copy.');
}

function amount(value: number) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}

function totals(data: BusinessData) {
  const { settings, counters } = data;
  check(data.schemaVersion === CURRENT_SCHEMA_VERSION && counters && settings && !('operators' in settings));
  check(settings.stores.length && settings.stores.some(b => b.id === settings.activeStoreId));
  check(new Set(settings.stores.map(b => b.id)).size === settings.stores.length);
  check(settings.stores.every(s => s.id && s.name?.trim()) && settings.currencyCode && settings.storeName);
  for (const n of [counters.exchangeSeq, counters.poSeq, counters.transferSeq,
    ...Object.values(counters.receiptSeqByStore)]) amount(n);
  const counts = COLLECTION_STORES.map(name => {
    const rows = data[name];
    check(Array.isArray(rows));
    const ids = new Set<string>();
    for (const row of rows) {
      check(typeof row?.id === 'string' && row.id.trim() && !ids.has(row.id));
      ids.add(row.id);
    }
    return [name, rows.length];
  });
  verifyJournal(data);
  const receipts = new Set<string>();
  let salesCents = 0;
  for (const sale of data.sales) {
    check(sale.receiptNo?.trim() && !receipts.has(sale.receiptNo) && sale.items.length);
    receipts.add(sale.receiptNo);
    check(['COMPLETED', 'VOIDED', 'EXCHANGED', 'PARTIALLY_RETURNED'].includes(sale.status));
    const due = amount(sale.grandTotalCents);
    check(sale.items.reduce((sum, line) => {
      check(amount(line.qty) > 0 && amount(line.returnedQty ?? 0) <= line.qty);
      return sum + amount(line.lineTotalCents);
    }, 0) === due);
    check(sale.tenders.reduce((sum, tender) => sum + amount(tender.amountCents), 0) === due);
    if (sale.status !== 'VOIDED') salesCents += due;
  }
  const styles = new Set(data.styles.map(s => s.id));
  let stock = 0;
  for (const item of data.variants) {
    check(styles.has(item.styleId) && item.branchStock && item.branchStock[settings.activeStoreId] === item.stockQty);
    for (const quantity of Object.values(item.branchStock)) stock += amount(quantity);
  }
  const balances = data.customers.reduce((sum, c) => sum + amount(c.creditBalanceCents ?? 0), 0);
  const payments = data.creditPayments!.reduce((sum, p) => sum + amount(p.amountCents), 0);
  const credit = data.storeCredits.reduce((sum, c) => {
    check(amount(c.remainingCents) <= amount(c.originalAmountCents));
    return sum + c.remainingCents;
  }, 0);
  return { counts, salesCents: amount(salesCents), stock: amount(stock),
    balances: amount(balances), credit: amount(credit), payments: amount(payments) };
}

export interface CloudArchive {
  code:string; capsule:string; peers:Omit<import('./branchSync').Peer,'key'>[];
}
export interface Backup {
  archive?:CloudArchive;
  shopId: string;
  savedAt: string;
  revision: number;
  data: BusinessData;
  totals: ReturnType<typeof totals>;
}

export async function seal(store: StoredRegister, archive?: CloudArchive) {
  const { snapshot, revision, protection } = store;
  if (!protection) throw new Error('Set up recovery first.');
  if (snapshot.settings.ownerOperatorId !== protection.ownerId) throw new Error('Check the registered owner.');
  const data = { ...snapshot, settings: sharedSettings(snapshot.settings) };
  const payload: Backup = { archive, shopId: protection.shopId, revision, savedAt: new Date().toISOString(),
    data, totals: totals(data) };
  const plain = utf8.encode(JSON.stringify(payload));
  if (plain.length + magic.length + 28 > MAX_BYTES) throw new Error('Shop exceeds the 64 MiB backup limit.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: magic },
    protection.key, plain);
  const bytes = new Uint8Array(magic.length + iv.length + encrypted.byteLength);
  bytes.set(magic);
  bytes.set(iv, magic.length);
  bytes.set(new Uint8Array(encrypted), magic.length + iv.length);
  return bytes;
}

export async function readFile(file: File) {
  if (!file.size || file.size > MAX_BYTES) throw new Error('Select a nonempty SoleDesk backup up to 64 MiB.');
  return new Uint8Array(await file.arrayBuffer());
}

export async function inspect(bytes: Uint8Array<ArrayBuffer>, key: CryptoKey, expectedShop?: string) {
  if (bytes.length > MAX_BYTES || !magic.every((b, i) => b === bytes[i])) {
    throw new Error('Choose a protected .soledesk backup. Plain JSON cannot be verified.');
  }
  let backup: Backup;
  try {
    const start = magic.length;
    const iv = bytes.slice(start, start + 12);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: magic },
      key, bytes.subarray(start + 12));
    backup = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    throw new Error('Cannot verify this file. Check the shop, recovery key and file.');
  }
  check(typeof backup.shopId === 'string' && /^[a-f0-9-]{36}$/.test(backup.shopId));
  if (expectedShop && expectedShop !== backup.shopId) throw new Error('This backup belongs to a different shop.');
  check(amount(backup.revision) > 0 && Number.isFinite(Date.parse(backup.savedAt)));
  check(JSON.stringify(totals(backup.data)) === JSON.stringify(backup.totals));
  return backup;
}

export function materialize(backup: Backup, staff: StoreSettings) {
  const db = parseImportedSnapshot(JSON.stringify(backup.data), staff);
  check(JSON.stringify(totals({ ...db, settings: sharedSettings(db.settings) })) === JSON.stringify(backup.totals));
  return db;
}

export function auditRecovery(db: POSDatabaseSnapshot, action: string, detail: string) {
  const owner = db.settings.operators.find(o => o.id === db.settings.ownerOperatorId && o.role === 'manager');
  if (!owner) throw new Error('No registered owner.');
  const log = { id: 'aud-' + crypto.randomUUID(), operatorId: owner.id, operatorName: owner.name,
    role: owner.role, action, detail, createdAt: new Date().toISOString() };
  return { ...db, auditLogs: [log, ...db.auditLogs] };
}

// Always re-open the authenticated bytes on approval, never trust a UI preview object.
export async function prepareRestore(store: StoredRegister, bytes: Uint8Array<ArrayBuffer>, undoKey?: CryptoKey) {
  const { protection, snapshot } = store;
  if (!protection) throw new Error('Recovery is not configured.');
  const backup = await inspect(bytes, undoKey ?? protection.key, protection.shopId);
  if (snapshot.settings.network || backup.data.settings.network)
    throw Error('Linked register restore needs coordinated reconciliation. Keep both copies.');
  const next = materialize(backup, snapshot.settings);
  next.counters = mergeCounters(snapshot.counters, next.counters);
  const rollback = { key: protection.key, bytes: await seal(store) };
  await inspect(rollback.bytes, rollback.key, protection.shopId);
  return { next: auditRecovery(next, undoKey ? 'RESTORE_UNDONE' : 'BACKUP_RESTORED',
    'Replaced revision ' + store.revision + ' with backup from ' + backup.savedAt), rollback };
}

export async function previewRecovery(bytes: Uint8Array<ArrayBuffer>, code: string) {
  return inspect(bytes, await importKey(code));
}

export async function recoverEmpty(bytes: Uint8Array<ArrayBuffer>, code: string, name: string, pin: string) {
  const backup = await previewRecovery(bytes, code);
  if (backup.data.settings.network) throw Error('Linked register recovery needs coordinated reconciliation. Keep the original profiles.');
  const { settings } = await createShop(backup.data.settings.storeName, name, pin);
  settings.operators[0].assignedStoreId = backup.data.settings.activeStoreId;
  const snapshot = materialize(backup, settings);
  const protection = await enroll(code, settings.ownerOperatorId!, backup.shopId);
  // A replacement register must issue a new reset credential before another PIN recovery.
  protection.resetVerifier = null;
  return commitSnapshot(null, auditRecovery(snapshot, 'SHOP_RECOVERED', 'Recovered from ' + backup.savedAt),
    { protection });
}

export async function prepareOwnerReset(store: StoredRegister, code: string, pin: string) {
  const { protection, snapshot } = store;
  const { settings } = snapshot;
  const owner = settings.operators.find(o => o.id === settings.ownerOperatorId && o.role === 'manager');
  if (!protection?.resetVerifier || !owner || owner.id !== protection.ownerId) {
    throw new Error('No active owner recovery key. Keep this profile intact.');
  }
  await checkLimited('owner-recovery', 'recovery key', async () => {
    try { return await verifier(code, protection.shopId) === protection.resetVerifier; }
    catch { return false; }
  });
  if (await matchesPin(owner.pin, pin)) throw new Error('Choose a different owner PIN.');
  const updated = await prepareOperator(settings, { ...owner, assignedStoreId: settings.activeStoreId }, pin);
  const next = auditRecovery({ ...snapshot, settings: { ...settings, activeOperatorId: owner.id,
    operators: settings.operators.map(op => op.id === owner.id ? updated : op) } },
    'OWNER_PIN_RESET', 'Used the one-time owner recovery key');
  return { next, options: { protection: { ...protection, resetVerifier: null }, resetLogin: owner.id } };
}

// Exercise the actual portable recovery path without replacing records or touching undo.
export async function testRecoveryKey(store:StoredRegister,code:string) {
  const copy=await seal(store);
  await checkLimited('recovery-drill','recovery key',async()=>{
    try {
      const result=await previewRecovery(copy,code);
      return result.shopId===store.protection?.shopId && result.revision===store.revision;
    } catch { return false; }
  });
}

export function auditSnapshot(snapshot:POSDatabaseSnapshot) {
  return totals({...snapshot,settings:sharedSettings(snapshot.settings)});
}

// Compare portable records by ID, independent of IndexedDB traversal order.
// Keep comparison data local. Return only affected groups, never row contents.
export function recoveryDifferences(current: POSDatabaseSnapshot, copy: POSDatabaseSnapshot) {
  const changed: string[] = [];
  const labels: Record<typeof COLLECTION_STORES[number], string> = {
    styles:'Products', variants:'Box sizes and stock', movements:'Stock movements',
    sales:'Invoices and payments', heldSales:'Held baskets', exchanges:'Exchanges and returns',
    storeCredits:'Store credit', customers:'Customer accounts and loyalty', suppliers:'Suppliers',
    purchaseOrders:'Purchase orders', stockTransfers:'Transfers', creditPayments:'Credit payments',
    shifts:'Drawer shifts', auditLogs:'Audit history', syncOutbox:'Sync queue',
  };
  for (const name of COLLECTION_STORES) {
    const rows = current[name] ?? [];
    const saved = new Map<string,unknown>();
    for (const row of copy[name] ?? []) saved.set(row.id,row);
    if (saved.size !== rows.length || rows.some(row => !sameRecord(row, saved.get(row.id)))) {
      changed.push(labels[name]);
    }
  }
  if (!sameRecord(current.counters,copy.counters)) changed.push('Document numbers');
  if (!sameRecord(sharedSettings(current.settings),sharedSettings(copy.settings))) changed.push('Shop settings');
  return changed;
}

// Undefined optional fields disappear on backup. Keep list order within a
// record (invoice lines and tenders), but ignore object property order.
function sameRecord(a: unknown,b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length &&
    a.every((value,i) => sameRecord(value,b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string,unknown>, right = b as Record<string,unknown>;
  for (const key of Object.keys(left)) {
    if (left[key] !== undefined && (!Object.hasOwn(right,key) || !sameRecord(left[key],right[key]))) return false;
  }
  return Object.keys(right).every(key => right[key] === undefined || Object.hasOwn(left,key) && left[key] !== undefined);
}

// The rehearsal has no commit path. Exercise decryption, normalization and reconciliation
// using the supplied file and recovery key. Return only counts to the owner screen.
export async function rehearseRestore(store:StoredRegister,bytes:Uint8Array<ArrayBuffer>,code:string) {
  if (!store.protection) throw Error('Set up recovery before checking a file.');
  let backup:Backup|undefined;
  await checkLimited('recovery-drill','key or file',async()=>{
    try {
      backup=await previewRecovery(bytes,code);
      return true;
    } catch { return false; }
  });
  if (!backup || backup.shopId!==store.protection.shopId) throw Error('This backup belongs to a different shop.');
  const restored=materialize(backup,store.snapshot.settings);
  return {
    savedAt:backup.savedAt,revision:backup.revision,current:store.revision,
    differences:recoveryDifferences(store.snapshot,restored),
    invoices:restored.sales.length,units:backup.totals.stock,customers:restored.customers.length,
    pending:restored.heldSales.some(h=>!!h.checkout),linked:!!restored.settings.network,
    branch:restored.settings.activeStoreId===store.snapshot.settings.activeStoreId,
  };
}
