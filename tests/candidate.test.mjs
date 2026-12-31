import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateEvidence, checkCandidate } from '../windows/candidate.mjs';

const version = '0.7.12-test.1';
const files = { version, edition:'Evaluation', signer:'A'.repeat(64),
  setup:'setup',launcher:'app',kit:'kit',manifest:JSON.stringify({version,database:3,schema:2,issuer:''}) };

test('candidate report binds the installer, launcher, device check and embedded payload',()=>{
  const report=candidateEvidence(files);
  checkCandidate(report,files);
  assert.equal(report.commercialRelease,false);
  for (const field of ['setup','launcher','kit','manifest']) {
    assert.throws(()=>checkCandidate(report,{...files,[field]:files[field]+' '}),/changed/);
  }
  for (const patch of [{version:'0.7.12'},{channel:'main'},{signer:'B'.repeat(64)},{commercialRelease:true}]) {
    assert.throws(()=>checkCandidate({...report,...patch},files),/Incorrect/);
  }
});

test('mixed editions and non-TEST packaging fail before the evidence is emitted',()=>{
  assert.throws(()=>candidateEvidence({...files,edition:'Licensed'}),/differ/);
  assert.throws(()=>candidateEvidence({...files,version:'0.7.12'}),/Expected/);
  assert.throws(()=>candidateEvidence({...files,version:'0.7.13-test.1'}),/differ/);
});
