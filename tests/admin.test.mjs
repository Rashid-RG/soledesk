import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createPublicKey } from 'node:crypto';
import { activationRequest, createDevice, verifyGrant, DAY, GRACE } from '../src/domain/license.ts';
import { termStatus } from '../scripts/issuer.mjs';

async function setup(t) {
  const temp = mkdtempSync(join(tmpdir(), 'sole-admin-'));
  const root = join(temp, 'vault');
  const server = spawn(process.execPath, ['scripts/admin.mjs'], {
    env: { ...process.env, SOLEDESK_ISSUER_HOME: root }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (server.exitCode === null && !server.signalCode) {
      const ended = once(server, 'exit');
      server.kill();
      await ended;
    }
    rmSync(temp, {force:true,recursive:true});
  });
  const [output] = await once(server.stdout, 'data');
  const url = new URL(output.toString().trim().split('\n').at(-1));
  const origin = url.origin;
  const post = (action, data = {}, headers = {}) => fetch(origin + '/api/' + action, {
    method: 'POST', headers: { origin, authorization: 'Bearer ' + url.hash.slice(1),
      'content-type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
  async function api(action, data) {
    const res = await post(action, data);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    return body;
  }
  return {root, origin, post, api};
}

test('publisher requires a private local session, exact origin and explicit setup', async t => {
  const {root, origin, post, api} = await setup(t);
  assert.equal((await post('list', {}, {authorization:''})).status, 403);
  assert.equal((await post('init', {newIssuer:true}, {origin:'https://example.org'})).status, 403);
  assert.equal((await post('list', {}, {'content-type':'text/plain'})).status, 403);
  assert.equal((await post('list', {padding:'x'.repeat(33000)})).status, 413);
  assert.equal((await fetch(origin + '/issuer.pk8')).status, 403);
  assert.equal((await fetch(origin)).headers.get('cache-control'), 'no-store');
  assert.equal((await api('list')).setup, true);
  await assert.rejects(api('init',{}));
  assert.equal(existsSync(root), false);
  await api('init', {newIssuer:true});
  await assert.rejects(api('init',{newIssuer:true}));
  await assert.rejects(api('history', {shop:'../',serial:1}));
});

test('publisher verifies action, payment, delivery, history and replacement on the current revision', async t => {
  const {root,api} = await setup(t);
  await api('init',{newIssuer:true});
  const key = createPublicKey(readFileSync(join(root,'public.pem'))).export({type:'spki',format:'der'}).toString('base64');
  const shop = crypto.randomUUID();
  const old = await createDevice(false);
  const next = await createDevice(true);
  const request = (d = old) => activationRequest(d, shop, key);
  const start = { operation:'activate', name:'Demo', owner:'Alex', contact:'555-1234', plan:'monthly', text:await request() };
  const preview = await api('review',start);
  const {rates} = await api('list');
  assert.equal(preview.quote.total, rates.setup + rates.monthly);
  const approve = { ticket:preview.ticket, verified:true, paid:true };
  await assert.rejects(api('issue',{ticket:preview.ticket}),/Verify/);
  await assert.rejects(api('issue',{...approve,paid:false}),/payment/);
  assert.deepEqual((await api('list')).shops,[]);
  await api('issue',approve);
  await assert.rejects(api('issue',approve),/Review/);
  await assert.rejects(api('review',start),/changed/);
  const ref = { shop, serial:1 };
  const file = { ...ref, file:'counter.solelicense' };
  const {text} = await api('download',file);
  assert.equal((await api('download',file)).text,text);
  assert.ok(!text.includes('555-1234'));
  const grant = await verifyGrant(text,key,shop,old.publicKey);
  await assert.rejects(api('download',{ ...ref, file:'../../issuer.pk8' }));
  await assert.rejects(api('download',{ ...ref, file:'owner.soletransfer' }));
  const secret = { ...ref, file:'owner.soletransfer', separate:true };
  const voucher = (await api('download',secret)).text;
  assert.ok(!JSON.stringify(await api('list')).includes(voucher));
  const edit = {...ref,version:0,name:'New shop',owner:'Pat',contact:''};
  await api('edit',edit);
  await assert.rejects(api('edit',edit),/changed/);
  await assert.rejects(api('confirm',ref));
  await api('confirm',{ ...ref, handedOver:true });
  await assert.rejects(api('download',secret));
  const saved = (await api('list')).shops[0];
  assert.equal(saved.name,'New shop');
  assert.equal(saved.confirmed,true);
  old.serial = 1;
  const renew = { ...ref, operation:'renew', plan:'annual', text:await request() };
  await assert.rejects(api('review',{...renew,shop:crypto.randomUUID()}),/this shop/);
  await assert.rejects(api('review',{...renew,text:await request(next)}),/different counter/);
  const renewal = await api('review',renew);
  assert.equal(renewal.quote.total, rates.annual);
  const duplicate = await api('review',renew);
  const renewed = await api('issue',{...approve,ticket:renewal.ticket});
  assert.ok(renewed.until >= grant.until + 365 * DAY);
  await assert.rejects(api('issue',{...approve,ticket:duplicate.ticket}),/changed/);
  await assert.rejects(api('download',file),/latest/);
  assert.equal((await api('list')).shops[0].confirmed,false);
  for (const [serial,operation] of [[2,'cancel'],[3,'resume']]) {
    old.serial = serial;
    const review = await api('review',{shop,serial,operation,text:await request()});
    assert.equal(review.status, operation === 'cancel' ? 'cancelled' : 'active');
    await api('issue',{ticket:review.ticket,verified:true});
  }
  const replace = {shop,serial:4,operation:'replace',text:await request(next),transfer:voucher};
  await assert.rejects(api('review',{...replace,transfer:'wrong'}),/transfer file/);
  const {ticket} = await api('review',replace);
  await assert.rejects(api('issue',{ticket,verified:true}),/old counter/);
  const replaced = await api('issue',{ticket,verified:true,retired:true});
  assert.equal(replaced.until,renewed.until);
  assert.equal(replaced.subscription,grant.subscription);
  await assert.rejects(api('review',{...replace,serial:5,text:await request()}),/transfer file/);
  const retired = await api('download',{shop,serial:5,file:'retired.solelicense'});
  assert.equal((await verifyGrant(retired.text,key,shop,old.publicKey)).status,'retired');
  const records = (await api('history',{shop,serial:5})).entries;
  assert.deepEqual(records.map(r=>r.estimate.total),[0,0,0,rates.annual,rates.setup+rates.monthly]);
  assert.deepEqual(records.map(r=>r.action),['Device replaced','Resumed','Cancellation scheduled','Renewed','Activated']);
  writeFileSync(join(root,shop,'5','counter.solelicense'),'invalid');
  assert.deepEqual((await api('list')).errors,[shop]);
  await assert.rejects(api('download',{...file,serial:5}));
});

test('publisher expiry and grace follow the counter policy', () => {
  const g = {until:Date.now(),status:'active'};
  assert.equal(termStatus(g,g.until - 1),'active');
  assert.equal(termStatus(g,g.until),'grace');
  assert.equal(termStatus(g,g.until + GRACE),'expired');
  assert.equal(termStatus({...g,status:'cancelled'},g.until),'expired');
});

test('TEST rates use whole LKR and charge setup only at activation', async () => {
  const { rates, quote, validatePrices } = await import('../src/domain/pricing.ts');
  for (const plan of ['monthly', 'annual']) {
    assert.equal(quote('activate', plan).total, rates.setup + rates[plan]);
    assert.equal(quote('renew', plan).total, rates[plan]);
    for (const operation of ['cancel', 'resume', 'replace']) assert.equal(quote(operation, plan).total, 0);
  }
  for (const invalid of [{mode:'LIVE'}, {currency:'USD'}, {setup:-1}, {annual:0}, {monthly:1.5}]) {
    assert.throws(() => validatePrices({...rates,...invalid}));
  }
  assert.throws(() => quote('renew','lifetime'));
});
