// Hosted Windows runs the installed TEST executable. The Linux rehearsal
// launches the existing smoke host with the identical embedded payload.
import {chromium} from 'playwright-core';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const windows=process.platform==='win32';
if (windows) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.SOLEDESK_DISPOSABLE,'yes');
  assert.ok(process.argv[2]);
} else assert.ok(process.env.CHROMIUM);
const version=JSON.parse(readFileSync('package.json','utf8')).version;
const url='http://127.0.0.1:48761/';
const kit=resolve(windows?'package':'build/windows/Evaluation','SoleDesk-Device-Check.html');
const host=spawn(windows?process.argv[2]:resolve('build/smoke-Evaluation'),[],{stdio:['pipe','ignore','inherit']});
let browser;
try {
  await once(host,'spawn');
  let ready=false;
  for (let i=0;i<60;i++) {
    if (host.exitCode!==null) throw Error('TEST host stopped');
    try {
      const r=await fetch(url+'release.json',{signal:AbortSignal.timeout(1500)});
      if (r.ok && (await r.json()).version===version) {ready=true;break;}
    } catch { /* Wait for loopback startup. */ }
    await delay(250);
  }
  assert.ok(ready,'Expected this build on the TEST host');
  browser=await chromium.launch(windows?{channel:'msedge'}:{executablePath:process.env.CHROMIUM});
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});
  const errors=[];
  const page=await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(20000);
  await page.clock.install();
  await page.goto(url);
  const click=label=>page.getByRole('button',{name:label,exact:true}).first().click();
  const visible=text=>page.getByText(text,{exact:true}).first().waitFor();
  await visible('Set up your shop');
  await ctx.setOffline(true);
  await page.reload();
  for (const [name,value] of [['Shop name','TEST Kandy'],['Owner name','Trial Owner'],['Owner PIN','492713'],['Confirm PIN','492713']])
    await page.getByLabel(name,{exact:true}).fill(value);
  await click('Create shop');
  await visible('Your catalog is empty');
  await click('Reports');
  await page.getByLabel('Opening float').fill('5000');
  await click('Open Shift');
  await visible('Expected Drawer Cash');
  await page.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction;
    window.probes=0;
    IDBDatabase.prototype.transaction=function(stores,...args){
      if(stores==='meta' && !args[0]){
        window.probes++;
        if(window.probes<=2) throw Error('TEST read interruption');
      }
      return original.call(this,stores,...args);
    };
    document.dispatchEvent(new Event('resume'));
  });
  await visible('Register temporarily unavailable');
  for (let i=0;i<4;i++) {
    await page.clock.fastForward(5000);
    await delay(75);
  }
  await page.getByText('Register temporarily unavailable',{exact:true}).waitFor({state:'hidden'});
  const before=await page.evaluate(()=>window.probes);
  for(let i=0;i<288;i++) await page.clock.fastForward(300000);
  assert.ok(await page.evaluate(()=>window.probes)>=before+288);
  await page.getByPlaceholder(/Counted cash/).fill('5000');
  await click('Close Register');
  await visible('No Open Register Shift');
  await page.reload();
  await visible('Sign in to open register');
  const state=await page.evaluate(async()=>{
    const read=req=>new Promise(resolve=>req.onsuccess=()=>resolve(req.result));
    const db=await read(indexedDB.open('soledesk-pos-db'));
    const tx=db.transaction(['shifts','sales']);
    const [shifts,count]=await Promise.all([read(tx.objectStore('shifts').getAll()),read(tx.objectStore('sales').count())]);
    db.close();
    return [shifts.length,shifts[0].varianceCents,shifts[0].openingFloatCents,count];
  });
  assert.deepEqual(state,[1,0,500000,0]);
  await page.goto(pathToFileURL(kit).href);
  await visible('Ready to scan');
  await click('Open receipt');
  await visible('TEST-7001');
  await click('Done');
  assert.deepEqual(errors,[]);
  console.log('PASS',process.platform,browser.version(),'embedded counter, offline recovery, 24 simulated hours, 288 probes, closed drawer, separate HTML kit');
} finally {
  await browser?.close();
  if (host.exitCode===null && host.pid) {
    // Only the disposable launcher started above and its own empty Edge profile.
    if (windows) spawnSync('taskkill.exe',['/PID',String(host.pid),'/T','/F']);
    else host.stdin.end('\n');
  }
}
