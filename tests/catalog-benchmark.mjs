// Local benchmark. Compare a previous registerSearch.ts by passing its path.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as current from '../src/domain/registerSearch.ts';
import {createSeedDatabase} from '../src/data/seedData.ts';

const seed=createSeedDatabase();
const styles=Array.from({length:1000},(_,i)=>({...seed.styles[0],id:'style-'+i,
  name:'Coast '+i,styleCode:'CST-'+i,active:i%37!==0}));
const variants=styles.flatMap((style,i)=>Array.from({length:12},(_,n)=>({
  ...seed.variants[0],id:i+'-'+n,styleId:style.id,sku:'LK-'+i+'-'+n,barcode:String(1000000+i*12+n),
  sizeLabel:['UK 6½','UK 7/8','EU 42⅔','US 9'][n%4],stockQty:(n+i)%3,
  colorway:['Tan','Black','White'][Math.floor(n/4)],priceOverrideCents:n===1?99000:undefined,
})));
const queries=['','coast','UK','UK 6.5','white UK 7/8','black EU 42⅔','CST-999 white UK 7/8',
  'tan US 9','LK-222-2','1000444','no matching shoe'];
function runner(mod) {
  const index=mod.indexRegister(styles,variants);
  return (q,available)=>mod.findProducts(index,q,'All',available);
}
const next=runner(current);
const previous=process.argv[2] && runner(await import(pathToFileURL(resolve(process.argv[2]))));
if (previous) {
  for (const q of queries) for (const salesOnly of [true,false]) {
    assert.deepEqual(next(q,salesOnly),previous(q,salesOnly));
  }
  console.log('PASS identical results for 22 search and availability combinations');
}
function bench(search) {
  const timings=[];
  for (let i=0;i<26;i++) for (const query of queries) {
    const start=performance.now();
    search(query,i%2===0);
    if (i>=6) timings.push(performance.now()-start);
  }
  timings.sort((a,b)=>a-b);
  return {queries:timings.length,medianMs:timings[110].toFixed(2),p95Ms:timings[209].toFixed(2)};
}
if (previous) console.log('Baseline',bench(previous));
console.log('Current',bench(next));
