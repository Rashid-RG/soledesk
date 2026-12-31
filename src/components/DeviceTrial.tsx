import React,{useRef,useState} from 'react';
import {mainBranch,registerDefaults} from '../data/shop';
import {snapshotReceipt} from '../domain/receipt';
import {printDocument} from '../domain/print';
import {useBarcodeScanner} from '../hooks/useBarcodeScanner';
import type {Sale,StoreSettings} from '../types/pos';
import {BoxLabel} from './BoxLabel';
import {ReceiptModal} from './ReceiptModal';

declare const __SOLE_VERSION__:string;
const branch=mainBranch('SoleDesk TEST ONLY','Test operator');
const config:StoreSettings={...registerDefaults,storeName:branch.name,storeAddress:'',storePhone:'',
  receiptFooter:'Sample only · No payment taken',activeStoreId:branch.id,stores:[branch],enabledCategories:[],
  activeOperatorId:'sample',operators:[],updatedAt:new Date().toISOString()};
const variant={colorway:'Tan',width:'Standard' as const,euSize:0,sizeLabel:'UK 7/8',sku:'TEST-78',barcode:'78000780'};
const style={name:'TEST sandal',brand:'SoleDesk',retailPriceCents:100000};
const createdAt=config.updatedAt;
const sale:Sale={id:'sample',receiptNo:'TEST-7001',createdAt,
  cashierId:'sample',cashierName:'Test operator',status:'COMPLETED',storeId:branch.id,storeName:branch.name,
  invoiceType:'SIMPLIFIED',shiftId:null,syncStatus:'SYNCED',taxCents:0,subtotalCents:200000,grandTotalCents:200000,
  itemDiscountCents:0,cartDiscountCents:0,loyaltyDiscountCents:0,loyaltyPointsEarned:0,loyaltyPointsRedeemed:0,customerId:null,
  items:[{...variant,variantId:'sample',styleId:'sample',brand:style.brand,styleName:style.name,productType:'FOOTWEAR',
    qty:2,returnedQty:0,unitPriceCents:100000,lineTotalCents:200000,discountCents:0,taxCents:0,taxRateBps:0}],
  tenders:[{id:'sample',method:'CASH',amountCents:200000,receivedCents:250000,changeCents:50000}]};
const button='px-4 py-3 rounded-lg bg-teal-700 text-white font-semibold disabled:opacity-50';
const card='rounded-xl p-4 space-y-3 border border-slate-200 bg-white';
type Paper=StoreSettings['receiptWidth'];
type Label=StoreSettings['labelPreset'];

// Shared by the owner panel and the offline HTML. No register, printer queue or customer data access.
export function DeviceTrial({paper='80mm',label='50x30',shopName}:{paper?:Paper;label?:Label;shopName?:string}) {
  const [sampleName,setSampleName]=useState('');
  const sampleSettings={...config,receiptWidth:paper,shopName:shopName || sampleName.trim() || undefined};
  const [preview,show]=useState(false);
  const [receipt,setReceipt]=useState<Paper>();
  const [preset,setPreset]=useState(label);
  const [printed,setPrinted]=useState(false);
  const [edges,setEdges]=useState(false);
  const [pair,setPair]=useState({receipt:0,label:0});
  const [errors,setErrors]=useState(0);
  const [message,setMessage]=useState('Ready to scan');
  const [start,arm]=useState<number>();
  const [elapsed,setElapsed]=useState<number>();
  const [slept,setSlept]=useState(false);
  const [counted,setCounted]=useState('');
  const [drawer,setDrawer]=useState(false);
  const balanced = /^7,?000(?:\.0{1,2})?$/.test(counted.trim());
  const sheet=useRef<HTMLDivElement>(null);
  const matched=pair.receipt>=2 && pair.label>=2;
  const reject=()=>{setErrors(n=>n+1);setMessage('Unrecognized or interrupted scan. Check keyboard mode and Enter suffix.');};
  useBarcodeScanner(code=>{
    const kind=code===sale.receiptNo?'receipt':code===variant.barcode?'label':null;
    if (!kind || (kind==='receipt'?!receipt:!printed)) {reject();return;}
    setPair(old=>({...old,[kind]:old[kind]+1}));
    setMessage(kind==='receipt'?'Receipt matched':'Box label matched');
    if (start!==undefined && kind==='receipt') {
      const seconds=Math.floor((Date.now()-start)/1000);
      if (seconds>=30) {setElapsed(seconds);arm(undefined);}
      else setMessage('Wait at least 30 seconds before scanning after wake.');
    }
  },!preview,reject);
  function reset() {
    setCounted('');setDrawer(false);
    arm(undefined);setElapsed(undefined);setEdges(false);setSlept(false);setErrors(0);
    setPair({receipt:0,label:0});setMessage('Ready to scan');
  }
  const wakeChecked=matched && edges && slept && !!elapsed && !errors;
  const ready=wakeChecked && balanced && drawer;
  function download() {
    const report={version:__SOLE_VERSION__,recordedAt:new Date().toISOString(),receipt:receipt??null,
      label:printed?preset:null,scans:pair,unmatched:errors,operatorConfirmedPrint:edges,
      secondsUntilRescan:elapsed??null,operatorConfirmedSleep:slept,
      drawerBalanced:balanced,operatorConfirmedDrawer:drawer && balanced,
      scope:'TEST equipment only',result:ready?'Operator checks complete':'Review required'};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const a=document.createElement('a');
    a.href=url;a.download='SoleDesk-counter-check.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <>
    <section inert={preview} className="space-y-4 text-sm text-slate-800">
      <div className={card}>
        <h2 className="text-lg font-semibold">1 · Print two samples</h2>
        <p>Use test paper, 100% scale and no browser headers. Nothing is sold or posted.</p>
        {shopName===undefined && <label className="block">Shop name for this sample only
          <input className="block w-full mt-1 rounded-lg border p-3" maxLength={100} autoComplete="off"
            placeholder="e.g. Ceylon Step Footwear" value={sampleName}
            onChange={e=>{setSampleName(e.target.value);setReceipt(undefined);reset();}}/>
        </label>}
        <div className="flex gap-2 flex-wrap">
          <button className={button} onClick={()=>show(true)}>Open receipt</button>
          <select className="px-2 border rounded-lg" aria-label="Test label size" value={preset}
            onChange={e=>{reset();setPrinted(false);setPreset(e.target.value as Label);}}>
            <option value="50x30">50 × 30 mm</option><option value="60x40">60 × 40 mm</option>
            <option value="a4_grid">A4 sheet</option>
          </select>
          <button className={button} onClick={()=>{
            if (sheet.current) {reset();printDocument(sheet.current,preset);setPrinted(true);}
          }}>Print test label</button>
        </div>
        <div className="hidden"><div ref={sheet}><BoxLabel s={style} v={variant} preset={preset} sym="Rs. " showPrice/></div></div>
        <label className="flex items-start gap-2"><input type="checkbox" disabled={!receipt || !printed} checked={edges}
          onChange={e=>{setEdges(e.target.checked);e.currentTarget.blur();}}/>Both prints have clear edges. I see Rs. 500 change and UK 7/8 on the box label.</label>
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">2 · Scan each sample twice</h2>
        <p>Set your scanner to keyboard mode with Enter. Check that each scan adds exactly one match.</p>
        <div className="grid grid-cols-3 gap-2 text-center bg-teal-50 p-3 rounded-lg">
          <span>Receipt · {pair.receipt}</span><span>Label · {pair.label}</span><span>Rejected · {errors}</span>
        </div>
        <output aria-live="polite">{message}</output>
        <button className="ml-3 underline" onClick={reset}>Reset checks</button>
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">3 · Check after sleep</h2>
        <p>Start the timer. Put Windows to sleep for at least 30 seconds. Wake it, return here and scan the receipt once.</p>
        <button className={button} disabled={!matched || !edges || !!start} onClick={e=>{
          e.currentTarget.blur();setElapsed(undefined);setSlept(false);setCounted('');setDrawer(false);arm(Date.now());
        }}>{start?'Waiting for receipt scan':'Start timer'}</button>
        {elapsed && <label className="flex gap-2"><input type="checkbox" checked={slept} onChange={e=>setSlept(e.target.checked)}/>
          Rescanned after {elapsed} seconds. I confirm the PC slept and one scan added one match.</label>}
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">4 · Reconcile the cash drawer</h2>
        <p>Use practice notes in an empty test drawer. Start with Rs. 5,000. Add the Rs. 2,500 received on the sample receipt and give Rs. 500 change.</p>
        <label className="block font-medium">Counted practice cash (LKR)
          <input className="block border rounded-lg p-3 w-full mt-1" inputMode="decimal" autoComplete="off"
            disabled={!wakeChecked} value={counted} onChange={e=>{setCounted(e.target.value);setDrawer(false);}}/>
        </label>
        {counted && <p role="status">{balanced?'Practice drawer balances.':'Count again. Check the starting float and change.'}</p>}
        {balanced && <label className="flex items-start gap-2"><input type="checkbox" checked={drawer}
          disabled={!wakeChecked} onChange={e=>setDrawer(e.target.checked)}/>
          I opened and closed the test drawer, checked the latch and verified the cash count.</label>}
        <p>The timer measures elapsed time only. The report contains counts and confirmations. It omits scanned text and shop records.</p>
        <div className="flex flex-wrap gap-3 items-center">
          <button className={button} onClick={download}>Save trial report</button>
          <strong>{ready?'Operator checks complete':errors?'Review failed scans and repeat the checks.':'Checks pending'}</strong>
        </div>
      </div>
    </section>
    {preview && <ReceiptModal sale={{...sale,receipt:snapshotReceipt(sampleSettings,branch,createdAt)}}
      settings={sampleSettings} onClose={()=>show(false)}
      onPaperTest={mode=>{reset();setReceipt(mode);}}/>}
  </>;
}
