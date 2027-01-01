import assert from 'node:assert/strict';
import test from 'node:test';
import {createSeedDatabase} from '../data/seedData';
import {branchDraft,settingsFields,settingsPatch} from './shopSettings';
import {checkBranches} from './transfers';
import {snapshotReceipt} from './receipt';

function fixture() {
  const {settings}=createSeedDatabase();
  const branch=settings.stores[0];
  return {settings,branch,fields:settingsFields(settings,branch)};
}

test('draft preserves zero loyalty, tax precision and explicit regional choice without editing the source',()=>{
  const {settings,branch,fields}=fixture();
  const before=structuredClone(settings);
  const draft={...fields,taxPct:'8.25',loyaltyPtsPer100:'0',ssclPct:'0',currencyCode:'LKR'};
  const patch=settingsPatch(draft,branch,false,false);
  assert.equal(patch.defaultTaxRateBps,825);
  assert.equal(patch.ssclRateBps,0);
  assert.equal(patch.loyaltyPointsPerUnit,0);
  assert.equal(patch.countryCode,undefined);
  assert.equal(settingsPatch(draft,branch,true,false).countryCode,'LK');
  assert.deepEqual(settings,before);
});

test('invalid values cannot silently change the currency, tax, loyalty or time zone',()=>{
  const {branch,fields}=fixture();
  for(const invalid of [{taxPct:'100.01'},{taxPct:''},{ssclPct:'-1'},{currencyCode:'XYZ'},
    {loyaltyPtsPer100:'1.234'},{loyaltyValUnits:'0'},{timezone:'Asia/Fake'}]) {
    assert.throws(()=>settingsPatch({...fields,...invalid},branch,false,false));
  }
});

test('paired counters can only stage local LankaQR fields',()=>{
  const {branch,fields}=fixture();
  const patch=settingsPatch({...fields,taxPct:'20',lankaQrMerchantId:' 001 '},branch,true,true);
  assert.deepEqual(Object.keys(patch).sort(),['lankaQrBankCode','lankaQrCity','lankaQrMerchantId','lankaQrMerchantName']);
  assert.equal(patch.lankaQrMerchantId,'001');
});

test('draft addresses and inherited footer appear only on the sample, branch codes and prefixes stay unique',()=>{
  const {settings,branch}=fixture();
  const when='2026-12-30T21:00:00Z';
  const original=snapshotReceipt(settings,branch,when);
  const outlet=branchDraft({...branch,id:'new',code:' g-01 ',receiptPrefix:'G01',receiptFooter:' ',address:' New Road '});
  const sample=snapshotReceipt({...settings,receiptFooter:'Shop policy'},outlet,when);
  assert.equal(sample.branch.address,'New Road');
  assert.equal(sample.footer,'Shop policy');
  assert.equal(outlet.code,'G01');
  assert.equal(outlet.receiptPrefix,'G01-');
  assert.throws(()=>checkBranches([branch,{...outlet,code:branch.code}]));
  assert.throws(()=>checkBranches([branch,{...outlet,receiptPrefix:branch.receiptPrefix}]));
  assert.deepEqual(snapshotReceipt(settings,branch,when),original);
});
