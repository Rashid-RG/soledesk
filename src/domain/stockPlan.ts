import { calendar } from './journal';
import type { POSDatabaseSnapshot as DB, ShoeVariant } from '../types/pos';

export const box = (v: Pick<ShoeVariant,'sizeLabel'|'euSize'>) => v.sizeLabel || (v.euSize ? 'EU ' + v.euSize : 'One Size');
export const codeKey = (s:string) => (s || '').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
export const whole = (n:number) => Number.isSafeInteger(n) && n >= 0;
export const atBranch = (db:DB, id?:string) => id ? id === db.settings.activeStoreId : db.settings.stores.length === 1;
export const offsetDay = (day:string,n:number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0,10);

export function unsafeVariants(db:DB) {
  const blocked = new Set<string>();
  const keys = new Map<string,string>();
  const reserve = (k:string,id:string) => {
    const old = keys.get(k);
    if (old !== undefined) { blocked.add(old); blocked.add(id); }
    keys.set(k,id);
  };
  for (const v of db.variants) {
    for (const code of [v.sku,v.barcode]) {
      if (!codeKey(code)) blocked.add(v.id);
      reserve('code:' + codeKey(code),v.id);
    }
    reserve(JSON.stringify([v.styleId,codeKey(v.colorway),codeKey(v.width),v.euSize || codeKey(box(v))]), v.id);
    if (!whole(v.stockQty) || v.branchStock?.[db.settings.activeStoreId] !== v.stockQty) blocked.add(v.id);
  }
  return blocked;
}

export function planStock(db:DB, days=30, cover=14, now=new Date().toISOString()) {
  if (![30,60,90].includes(days) || !whole(cover) || cover > 180) throw Error('Check the planning period.');
  const day = calendar(db.settings.timezone);
  const today = day(now);
  const start = offsetDay(today,1-days);
  const styles = new Map(db.styles.map(s=>[s.id,s]));
  const suppliers = new Map(db.suppliers.map(s=>[s.id,s]));
  const blocked = unsafeVariants(db);
  const stats = new Map(db.variants.map(v=>[v.id,{ v, sold:0, returns:0, inbound:0, last:'', arrival:'' }]));
  const issues = new Set<string>();
  const local = (storeId?:string) => {
    if (!storeId && db.settings.stores.length > 1) issues.add('Records without a branch were excluded. Check older documents.');
    return atBranch(db,storeId);
  };
  const event = (date:string,line:{variantId:string;sku:string;qty:number},kind:'sold'|'returns'|'inbound') => {
    const row = stats.get(line.variantId);
    if (!row || row.v.sku !== line.sku || !whole(line.qty) || !date) {
      issues.add('Check unmatched quantities or dates for ' + line.sku);
      blocked.add(line.variantId);
      return;
    }
    if (kind === 'inbound') { row.inbound += line.qty; return; }
    if (date > today) return;
    if (kind==='sold' && date>row.last) row.last=date;
    if (date >= start) row[kind]+=line.qty;
  };
  for (const sale of db.sales) {
    if (sale.status==='VOIDED' || !local(sale.storeId)) continue;
    const date = day(sale.createdAt);
    for (const line of sale.items) event(date,line,'sold');
  }
  // Returns are events on their own dates. Do not also subtract invoice returnedQty.
  for (const ex of db.exchanges) {
    if (!local(ex.storeId)) continue;
    const date = day(ex.createdAt);
    for (const line of ex.returnedLines) event(date,line,'returns');
    for (const line of ex.replacementLines) event(date,line,'sold');
  }
  for (const m of db.movements) {
    if (m.delta <= 0 || !local(m.storeId)) continue;
    const row = stats.get(m.variantId);
    const date = day(m.createdAt);
    if (row && date > row.arrival) row.arrival = date;
  }
  for (const po of db.purchaseOrders) {
    if (!['ORDERED','PARTIAL'].includes(po.status)) continue;
    if (!local(po.storeId)) {
      if (!po.storeId) for (const l of po.lines) blocked.add(l.variantId);
      continue;
    }
    for (const l of po.lines) event(today,{...l,qty:l.orderedQty-l.receivedQty},'inbound');
  }
  for (const t of db.stockTransfers ?? []) if (t.status==='DISPATCHED' && local(t.toStoreId))
    for (const l of t.lines) event(today,l,'inbound');

  const rows = [...stats.values()].flatMap(r => {
    const {v,sold,returns,inbound,last,arrival}=r;
    const style=styles.get(v.styleId);
    if (!style?.active) return [];
    const supplier=suppliers.get(style.supplierId);
    const lead=supplier && whole(supplier.leadTimeDays) && supplier.leadTimeDays<=365 ? supplier.leadTimeDays : 7;
    const net=sold-returns;
    const rate=Math.max(0,net)/days;
    const available=v.stockQty+inbound;
    const threshold=Math.max(v.reorderPoint, Math.ceil(rate*lead));
    const target=Math.max(threshold+1, Math.ceil(rate*(lead+cover)));
    const created=day(style.createdAt);
    const dead=v.stockQty>0 && !sold && !!created && created<start && arrival<start && last<start;
    const fast=net>=Math.ceil(days/7);
    const review=blocked.has(v.id) || !whole(v.reorderPoint) || !whole(target) || !whole(available);
    const order=review || dead || available>threshold ? 0 : target-available;
    return [{...r,style,supplier,lead,net,dead,fast,review,order,threshold,target,
      low:v.stockQty<=threshold, size:box(v), coverDays:rate>0 ? Math.floor(v.stockQty/rate) : null}];
  }).sort((a,b)=>b.order-a.order || b.net-a.net || a.v.sku.localeCompare(b.v.sku));
  return {start,today,rows,issues:[...issues]};
}

export type StockRow = ReturnType<typeof planStock>['rows'][number];
export function demand(rows:StockRow[], by:'size'|'colour') {
  const groups = new Map<string,{name:string;sold:number;returns:number;net:number;stock:number;order:number}>();
  for (const r of rows) {
    const name=by==='size'?r.size:r.v.colorway;
    const key=codeKey(name);
    const g=groups.get(key) ?? {name,sold:0,returns:0,net:0,stock:0,order:0};
    g.sold+=r.sold; g.returns+=r.returns; g.net+=r.net; g.stock+=r.v.stockQty; g.order+=r.order;
    groups.set(key,g);
  }
  return [...groups.values()].sort((a,b)=>b.net-a.net || a.name.localeCompare(b.name));
}

export function stockCsv(rows:(string|number)[][]) {
  return rows.map(row=>row.map(cell=>{
    if (typeof cell==='number') return String(cell);
    const text=/^\s*[=+@-]/.test(cell) ? "'"+cell : cell;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
