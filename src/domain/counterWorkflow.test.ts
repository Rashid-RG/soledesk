import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { findProducts, indexRegister, matchesBox, quickPair } from './registerSearch';
import { labelBatch, receiveScan, scanIndex } from './counterWorkflow';

function fixture() {
  const { styles, variants } = createSeedDatabase();
  const shoe = {...styles[0], name:'Beach Runner', active:true};
  const pair = {...variants[0], id:'a', styleId:shoe.id, stockQty:4, colorway:'Tan',
    sizeLabel:'UK 6.5', sku:'ABC-6H', barcode:'000123'};
  const other = {...pair, id:'b', sku:'ABC-7', barcode:'000124', colorway:'Navy', sizeLabel:'UK 7'};
  const line = {...pair, variantId:pair.id, styleName:shoe.name, orderedQty:4, receivedQty:2, unitCostCents:200000};
  return {shoe,pair,other,line};
}

test('quick add requires one box and refuses ambiguous or empty searches', () => {
  const {shoe,pair,other} = fixture();
  const index = indexRegister([shoe],[pair,other]);
  const find = (q:string) => quickPair(index,findProducts(index,q,'All',false),q);
  assert.equal(find('runner tan UK 6½'),pair);
  assert.equal(find('runner'),undefined);
  assert.equal(find('tan 7'),undefined);
  assert.equal(matchesBox(other,shoe,'tan 7'),false);
  assert.equal(matchesBox(other,shoe,'stan 7'),true);
  assert.equal(find(''),undefined);
  const sold = indexRegister([shoe],[{...pair,stockQty:0}]);
  assert.equal(quickPair(sold,findProducts(sold,'tan','All',false),'tan'),undefined);
});

test('scanning and quick add include archived identifiers in conflict checks', () => {
  const {shoe,pair,other} = fixture();
  const archived = {...other,styleId:'old',barcode:pair.sku.toLowerCase()};
  const index = indexRegister([shoe],[pair,archived]);
  assert.equal(quickPair(index,findProducts(index,'tan','All',false),'tan'),undefined);
  const resolve = scanIndex([pair, archived]);
  assert.equal(resolve('  ＡBC-6h '),undefined);
  assert.equal(resolve('000123'),pair);
  assert.equal(resolve('123'),undefined);
  assert.equal(scanIndex([pair])('  ＡBC-6h '),pair);
});

test('a partial delivery can receive only open units for the original size and SKU', () => {
  const {pair,other,line} = fixture();
  const draft = {a:'1'};
  assert.deepEqual(receiveScan(pair,[line],draft),{line,next:2});
  assert.deepEqual(draft,{a:'1'});
  for (const item of [undefined,other,{...pair,sku:'relabelled'},{...pair,sizeLabel:'UK 6'}])
    assert.ok(receiveScan(item,[line],draft).error);
  for (const a of ['2','-1','1.0','1e0',' ']) assert.ok(receiveScan(pair,[line],{a}).error);
  assert.equal(line.receivedQty,2);
});

test('A4 and thermal ranges split a SKU without dropping or repeating labels', () => {
  const queue = [{variantId:'a',copies:49},{variantId:'b',copies:6}];
  for (const preset of ['a4_grid','50x30','60x40'] as const) {
    const first = labelBatch(queue,preset,0);
    const last = labelBatch(queue,preset,1);
    assert.equal(first.end,preset==='a4_grid'?54:50);
    assert.equal(first.end,last.start);
    assert.equal(last.end,55);
    const all = [...first.labels,...last.labels];
    assert.deepEqual(all.map(l=>l.key),Array.from({length:55},(_,i)=>String(i)));
    assert.equal(all.map(l=>l.variantId).join(''),'a'.repeat(49)+'b'.repeat(6));
  }
});

test('large label queues stay bounded and invalid copies cannot partially print', () => {
  const queue = Array.from({length:12000},(_,i)=>({variantId:String(i),copies:1}));
  const last = labelBatch(queue,'50x30',9999);
  assert.equal(last.batches,240);
  assert.equal(last.labels.length,50);
  assert.equal(last.labels.at(-1)?.variantId,'11999');
  for (const copies of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER]) {
    const result = labelBatch([queue[0],{variantId:'b',copies}],'a4_grid',0);
    assert.equal(result.valid,false);
    assert.equal(result.labels.length,0);
  }
});
