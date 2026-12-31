import test from 'node:test';
import assert from 'node:assert/strict';
import { recentPairs, cashSuggestions } from '../src/domain/counterShortcuts.ts';
import { indexRegister } from '../src/domain/registerSearch.ts';
import { readLanguage, translate } from '../src/i18n/language.tsx';
import { readFileSync } from 'node:fs';

test('recent pairs exclude other branches, voids, returns, ambiguity and unavailable stock', () => {
  const styles = [{ id:'shoe', active:true }];
  const box = {id:'a', styleId:'shoe', sku:'S7', barcode:'777', stockQty:1, priceOverrideCents:329900};
  const line = {variantId:'a', styleId:'shoe', sku:'S7', qty:2, returnedQty:1, unitPriceCents:90000};
  const sale = {storeId:'main', status:'PARTIALLY_RETURNED', items:[line]};
  const get = (changes = {}, variants = [box], catalog = styles) =>
    recentPairs([{...sale, ...changes}], 'main', indexRegister(catalog, variants));
  assert.deepEqual(get({items:[line,line]}),[box]);
  assert.deepEqual(get({storeId:'outlet'}),[]);
  assert.deepEqual(get({status:'VOIDED'}),[]);
  assert.deepEqual(get({items:[{...line, returnedQty:2}]}),[]);
  assert.deepEqual(get({},[{...box,stockQty:0}]),[]);
  assert.deepEqual(get({},[box,{...box,id:'new'}]),[]);
  assert.deepEqual(get({},[box],[{id:'shoe',active:false}]),[]);
  assert.deepEqual(get({},[{...box,id:'new'}]),[]);
});

test('LKR cash buttons offer convenient totals, with exact tender still separate', () => {
  for (const due of [1,100000,749999,800000,900001,Number.MAX_SAFE_INTEGER]) {
    const choices = cashSuggestions(due);
    assert.equal(new Set(choices).size,6);
    assert.ok(choices.every(value => value > 0 && Number.isSafeInteger(value * 100)));
  }
  assert.ok(cashSuggestions(749999).includes(7500));
  assert.ok(cashSuggestions(800000).includes(10000));
});

test('default English works without storage and both offline languages cover the dictionary', () => {
  assert.equal(readLanguage(),'en');
  const messages = JSON.parse(readFileSync(new URL('../src/i18n/messages.json', import.meta.url)));
  for (const key of Object.keys(messages)) {
    assert.equal(translate('en',key),key);
    assert.match(translate('si',key), /[\u0D80-\u0DFF]/u,key);
    assert.match(translate('ta',key), /[\u0B80-\u0BFF]/u,key);
  }
  assert.equal(translate('ta','constructor'),'constructor');
  assert.equal(translate('si','UK 6½ / 7/8'),'UK 6½ / 7/8');
});
