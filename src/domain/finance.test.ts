import { businessReport } from './business';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import type { CartItem, ExchangeRecord, ExchangeReplacementLine, ExchangeReturnLine, Sale } from '../types/pos';
import { enroll, issueCode, previewRecovery, seal } from '../storage/backup';
import { normalizeSnapshot } from '../storage/idbStore';
import { financialReport, prepareAdjustment, replacementPrice, settlementAmount } from './finance';
import { calculateCartTotals, expectedDrawer, installmentEstimate, formatWhatsAppReceipt, refundForUnit } from './posMath';
import { receiptTax, snapshotReceipt } from './receipt';
import { buildSalesCsv } from './csv';

function shop(total = 100000, qty = 1, tax = 0) {
  const db = normalizeSnapshot(createSeedDatabase());
  db.exchanges = [];
  db.creditPayments = [];
  db.storeCredits = [];
  db.settings = { ...db.settings, ownerOperatorId: db.settings.activeOperatorId, taxMode: 'inclusive', ssclEnabled: false };
  const v = db.variants.find(v => v.stockQty >= 2)!;
  const style = db.styles.find(s => s.id === v.styleId)!;
  const branch = db.settings.stores.find(b => b.id === db.settings.activeStoreId)!;
  const createdAt = '2026-12-29T01:23:45Z';
  const item = {
    variantId: v.id, styleId: style.id, brand: style.brand, styleName: style.name, width: v.width,
    colorway: v.colorway, euSize: v.euSize, sku: v.sku, qty, returnedQty: 0, unitCostCents: 300,
    unitPriceCents: Math.ceil(total/qty), discountCents: 0, orderDiscountCents: Math.ceil(total/qty)*qty-total,
    lineTotalCents: total, taxCents: tax, taxRateBps: tax ? 1800 : 0,
  };
  const sale: Sale = {
    id: 's', receiptNo: 'TEST-1', storeId: branch.id, storeName: 'Old name', status: 'COMPLETED',
    receipt: snapshotReceipt(db.settings,branch,createdAt), invoiceType: 'TAX_INVOICE', items: [item],
    subtotalCents: item.unitPriceCents*qty, itemDiscountCents: 0, cartDiscountCents: item.orderDiscountCents,
    loyaltyDiscountCents: 0, grandTotalCents: total, taxCents: tax, ssclCents: 0,
    loyaltyPointsEarned: 0, loyaltyPointsRedeemed: 0, customerId: null, createdAt,
    tenders: [{id:'p',method:'CASH',amountCents:total}], shiftId: 'first',
    cashierId:'owner', cashierName:'Owner', syncStatus:'PENDING',
  };
  db.sales = [sale];
  const selection = (): ExchangeReturnLine => ({
    ...item, qty: 1, unitIndex:item.returnedQty, reason:'Wrong Size', restock:true,
    refundUnitCents: refundForUnit(total,qty,item.returnedQty),
  });
  function post(pairs: ExchangeReplacementLine[] = [], restock = true) {
    const { used, ...amounts } = prepareAdjustment(db,sale,[{...selection(),restock}],pairs);
    const id = 'EX-' + (db.exchanges.length+1);
    const e: ExchangeRecord = { ...amounts, id, exchangeNo:id, originalSaleId:sale.id,
      originalReceiptNo:sale.receiptNo, type:pairs.length ? 'SIZE_SWAP' : 'RETURN_REFUND',
      operatorId:'owner', operatorName:'Owner', note:'', createdAt, shiftId:'second',
      storeId:branch.id, settlementMethod:'CASH' };
    db.exchanges.unshift(e);
    item.returnedQty++;
    sale.status = pairs.length ? 'EXCHANGED' : 'PARTIALLY_RETURNED';
    return e;
  }
  return { db, item, sale, branch, selection, post, style, v };
}

test('partial returns preserve paid cents, line VAT, SSCL and points in receipt order', () => {
  const { db, sale, post, selection } = shop(1000,3,153);
  sale.ssclCents = 11;
  sale.loyaltyPointsEarned = 10;
  const first = selection();
  assert.equal(post().returnTotalCents,334);
  assert.throws(() => prepareAdjustment(db,sale,[first],[]));
  assert.equal(post().returnTotalCents,333);
  assert.equal(post().returnTotalCents,333);
  assert.throws(() => prepareAdjustment(db,sale,[selection()],[]));
  const r = financialReport(db);
  assert.deepEqual([r.net,r.tax,r.levy,r.units,r.profit,r.difference], [0,0,0,0,0,0]);
  assert.equal(db.exchanges.reduce((n,e)=>n+e.pointsDelta!,0),-10);
  assert.deepEqual(r.issues,[]);
});

test('basket discount allocation conserves every cent with a free last item and mixed VAT', () => {
  const { db, item, v } = shop();
  const cart: CartItem[] = [1,1,1,1,0].map((price,i) => ({...item, productType:'FOOTWEAR',
    variantId:String(i), unitPriceCents:price, barcode:v.barcode, discount:null, taxRateBps:i%2 ? 1800 : 0}));
  for (let discount = 0; discount <= 4; discount++) {
    const result = calculateCartTotals(cart,db.settings,{type:'FIXED',value:discount});
    assert.equal(result.grandTotalCents,4-discount);
    assert.equal(result.lines.reduce((n,l)=>n+l.allocatedCartDiscountCents,0),discount);
    assert.ok(result.lines.every(l=>l.lineTotalCents >= 0 && l.allocatedCartDiscountCents <= l.grossCents));
  }
  const result = calculateCartTotals(cart.slice(0,2).map(l=>({...l,unitPriceCents:10000})),
    {...db.settings,taxMode:'exclusive'}, {type:'PERCENT',value:1000});
  assert.deepEqual([result.taxCents,result.grandTotalCents],[1620,19620]);
});

test('exchange uses override price, exclusive VAT, historical cost and a signed difference', () => {
  const {db, sale, item, post, style, v, selection} = shop(11800,1,1800);
  db.settings.taxMode = 'exclusive';
  v.priceOverrideCents = 12000;
  style.taxRateBps = 1800;
  style.costPriceCents = 7000;
  const pair = {...item,...replacementPrice(db,style,v)};
  assert.throws(()=>prepareAdjustment(db,sale,[selection()],[{...pair,lineTotalCents:12000}]));
  const e = post([pair]);
  assert.equal(e.netDeltaCents,2360);
  style.costPriceCents = 20000;
  style.taxRateBps = 0;
  const r = financialReport(db);
  assert.deepEqual([r.net,r.tax,r.units,r.profit,r.byMethod.CASH,r.difference],[14160,2160,1,5000,14160,0]);
  assert.deepEqual(r.issues,[]);
  const second = financialReport(db,{shift:'second'});
  assert.deepEqual([second.net,second.tax],[2360,360]);
});

test('split sale, later branch refund and cash repayment reconcile without inflating sales', () => {
  const {db,sale,post,branch} = shop();
  sale.tenders = [{id:'a',method:'CASH',amountCents:40000,receivedCents:50000,changeCents:10000},
    {id:'b',method:'CARD',amountCents:60000}];
  const e = post();
  e.storeId = 'other';
  db.creditPayments = [{id:'repay',method:'CASH',amountCents:30000,customerId:'buyer',
    customerName:'Buyer',note:'',operatorName:'Owner',createdAt:sale.createdAt,storeId:'other',shiftId:'second'}];
  const other = financialReport(db,{branch:'other'});
  assert.equal(financialReport(db,{branch:branch.id}).net,100000);
  assert.deepEqual([other.net,other.repayments.CASH,other.difference],[-100000,30000,0]);
  const r = financialReport(db);
  assert.deepEqual([r.net,r.byMethod.CASH,r.byMethod.CARD,r.difference],[0,-60000,60000,0]);
  const filtered = financialReport(db,{invoices:[sale]});
  assert.equal(filtered.net,0);
  assert.deepEqual(filtered.payments,[]);
  const csv = buildSalesCsv(r.sales,db.settings,r).split('\r\n');
  const rows = csv.map(row=>row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
  assert.equal(rows.length,4);
  assert.ok(rows.every(row=>row.length===rows[0].length));
  const values = (label:string) => rows.slice(1).map(row=>Number(row[rows[0].indexOf(label)]));
  assert.deepEqual(values('Grand Total'),[1000,-1000,0]);
  assert.deepEqual(values('Account repayment'),[0,0,300]);
  assert.deepEqual(values('Cash'),[400,-1000,0]);
});

test('credit sale reduces outstanding debt before cash refund or voucher', () => {
  const {db,sale,post} = shop();
  sale.customerId = db.customers[0].id;
  db.customers[0].creditBalanceCents = 70000;
  sale.tenders[0].method = 'CREDIT';
  const e = post();
  assert.equal(e.creditOffsetCents,70000);
  assert.equal(settlementAmount(e),-30000);
  const shift = {...db.shifts[0],id:'second',openingFloatCents:50000,adjustments:[]};
  assert.equal(expectedDrawer(shift,db),20000);
  const r = financialReport(db);
  assert.deepEqual([r.net,r.byMethod.CREDIT,r.byMethod.CASH,r.difference],[0,30000,-30000,0]);
  e.type = 'RETURN_CREDIT';
  e.issuedCreditNoteId = 'cr';
  db.storeCredits.push({id:'cr',sourceExchangeId:e.id,code:'TEST',customerId:sale.customerId,originalAmountCents:30000,
    remainingCents:30000,status:'ACTIVE',redemptions:[],createdAt:e.createdAt,updatedAt:e.createdAt});
  assert.equal(expectedDrawer(shift,db),50000);
  const vouchers = financialReport(db);
  assert.deepEqual([vouchers.byMethod.STORE_CREDIT,vouchers.difference],[-30000,0]);
  assert.deepEqual(vouchers.issues,[]);
});

test('damaged returns leave cost expensed, voids contribute no sales, VAT or tenders', () => {
  const {db,post} = shop();
  post([],false);
  assert.equal(financialReport(db).profit,-300);
  const other = shop(11800,1,1800);
  other.sale.status = 'VOIDED';
  const r = financialReport(other.db);
  assert.deepEqual([r.gross,r.units,r.tax,r.byMethod.CASH,r.difference],[0,0,0,0,0]);
  assert.ok(buildSalesCsv(r.sales,other.db.settings,r).includes('VOIDED'));
});

test('changed shop settings never relabel a receipt, legacy missing replacement tax stays unknown', () => {
  const {db, sale, branch, post, style, v, item} = shop(11800,1,1800);
  const original = formatWhatsAppReceipt(sale,db.settings);
  db.settings.defaultTaxRateBps = 1200;
  db.settings.taxLabel = 'New label';
  db.settings.shopName = 'Different shop';
  branch.vatNumber = 'Different VAT';
  assert.equal(formatWhatsAppReceipt(sale,db.settings),original);
  assert.match(receiptTax(sale),/18%/);
  assert.match(receiptTax({...sale,items:[item,{...item,taxRateBps:0}]}),/18% \/ 0%/);
  const e = post([{...item,...replacementPrice(db,style,v)}]);
  delete e.taxMode;
  delete e.replacementLines[0].taxCents;
  delete sale.receipt;
  const prior = JSON.stringify(db);
  const r = financialReport(db);
  assert.equal(r.tax,null);
  assert.equal(r.profit,null);
  assert.ok(r.issues.length);
  assert.doesNotMatch(formatWhatsAppReceipt(sale,db.settings),/Different|New label|12%/);
  assert.equal(JSON.stringify(db),prior);
});

test('inconsistent history blocks another refund and flags a missing settlement without changing records', () => {
  const {db, sale, post, selection} = shop(20000,2);
  const e = post();
  e.returnedLines[0].refundUnitCents++;
  delete e.settlementMethod;
  const prior = JSON.stringify(db);
  assert.throws(()=>prepareAdjustment(db,sale,[selection()],[]));
  const r = financialReport(db);
  assert.ok(r.issues.length);
  assert.equal(r.difference,-10000);
  assert.equal(r.tax,null);
  assert.equal(JSON.stringify(db),prior);
});

test('protected backup round trip preserves original receipts and partial return cents', async () => {
  const {db,post} = shop(1000,3,153);
  post();
  const code = issueCode();
  const protection = await enroll(code,db.settings.activeOperatorId);
  const saved = await previewRecovery(await seal({snapshot:db,revision:30,protection}),code);
  assert.deepEqual(saved.data.sales,JSON.parse(JSON.stringify(db.sales)));
  assert.deepEqual(saved.data.exchanges,JSON.parse(JSON.stringify(db.exchanges)));
  assert.equal(saved.totals.salesCents,1000);
  assert.equal(financialReport(db).net,666);
});

test('installment examples and penny tax refunds conserve cents', () => {
  assert.equal(installmentEstimate(1000,''),'3.34 + 3.33 + 3.33');
  assert.equal(installmentEstimate(1001,''),'3.34 + 3.34 + 3.33');
  for (let qty = 1; qty <= 20; qty++) {
    for (let total = 0; total <= 500; total++) {
      const tax = Math.round(total * 18 / 118);
      let sum = 0, vat = 0;
      for (let i = 0; i < qty; i++) {
        const paid = refundForUnit(total,qty,i);
        const refundTax = refundForUnit(tax,qty,i);
        assert.ok(paid >= refundTax);
        sum += paid;
        vat += refundTax;
      }
      assert.equal(sum,total);
      assert.equal(vat,tax);
    }
  }
});

test('new invoices reject inconsistent discounts, cash change and tax even when payments add up', () => {
  for (const change of [
    (s:Sale) => { s.cartDiscountCents++; },
    (s:Sale) => { s.tenders[0].changeCents = 1; },
    (s:Sale) => { s.taxCents++; s.items[0].taxCents++; },
  ]) {
    const {db,sale,selection} = shop(11800,1,1800);
    change(sale);
    assert.throws(()=>prepareAdjustment(db,sale,[selection()],[]));
    assert.ok(financialReport(db).issues.length);
  }
});

test('legacy invoices retain recorded VAT without assuming present costs and SSCL', () => {
  const {db,sale,post} = shop(11800,1,1800);
  delete sale.receipt;
  delete sale.ssclCents;
  delete sale.items[0].unitCostCents;
  db.settings.defaultTaxRateBps = 1200;
  const before = JSON.stringify(db);
  const r = financialReport(db);
  assert.deepEqual([r.tax,r.levy,r.profit],[1800,null,null]);
  assert.equal(JSON.stringify(db),before);
  post();
  assert.equal(financialReport(db).tax,0);
});
test('sales, returns, VAT and costs stay in their own business periods',()=>{
  const {db,post} = shop(11800,1,1800);
  const e = post();
  e.createdAt = '2026-12-31T18:30:00Z';
  const before = JSON.stringify(db);
  const december = businessReport(db,'2026-12-01','2026-12-31');
  const january = businessReport(db,'2027-01-01','2027-01-31');
  assert.deepEqual([december.revenue,december.finance.cost,december.net],[10000,300,9700]);
  assert.deepEqual([january.revenue,january.finance.cost,january.net],[-10000,-300,-9700]);
  assert.equal(january.finance.tax,-1800);
  const csv = buildSalesCsv(january.finance.sales,db.settings,january.finance,true);
  assert.ok(csv.endsWith(',-3.00,-97.00'));
  assert.equal(january.finance.eventCosts.get(e.id),-300);
  assert.equal(JSON.stringify(db),before);
  delete db.sales[0].items[0].unitCostCents;
  assert.equal(businessReport(db,'2026-12-01','2026-12-31').net,null);
});

test('daily performance keeps VAT and returned cost on the right day and branch',()=>{
  const {db,sale,post}=shop(11800,1,1800);
  db.settings.timezone='Asia/Colombo';
  sale.createdAt='2026-12-31T18:29:59Z';
  const e=post();
  e.createdAt='2026-12-31T18:30:00Z';
  e.storeId='other';
  const before=JSON.stringify(db);
  const r=businessReport(db,'2026-12-31','2027-01-01');
  assert.deepEqual(r.daily.map(d=>[d.date,d.invoices,d.sales,d.tax,d.revenue,d.cost,d.profit]),[
    ['2026-12-31',1,11800,1800,10000,300,9700],
    ['2027-01-01',0,-11800,-1800,-10000,-300,-9700],
  ]);
  assert.equal(r.net,0);
  assert.equal(businessReport(db,r.from,r.to,'other').daily[0].profit,-9700);
  assert.equal(JSON.stringify(db),before);
});

test('daily profit keeps damaged returns expensed and does not invent missing original costs',()=>{
  const {db,post}=shop();
  post([],false);
  const day='2026-12-29';
  assert.equal(businessReport(db,day,day).daily[0].profit,-300);
  delete db.sales[0].items[0].unitCostCents;
  assert.equal(businessReport(db,day,day).daily[0].profit,null);
});

test('one unverifiable invoice leaves the other days usable and the period profit unavailable',()=>{
  const {db,sale}=shop();
  const other=structuredClone(sale);
  other.id='other';
  other.createdAt='2026-12-30T03:00:00Z';
  other.receiptNo='TEST-2';
  other.grandTotalCents++;
  db.sales.push(other);
  const r=businessReport(db,'2026-12-29','2026-12-30');
  assert.equal(r.net,null);
  assert.deepEqual(r.daily.map(d=>d.profit),[99700,null]);
  assert.deepEqual(r.daily.map(d=>d.revenue),[100000,null]);
});
