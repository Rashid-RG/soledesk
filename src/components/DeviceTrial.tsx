import React,{useRef,useState} from 'react';
import {mainBranch,registerDefaults} from '../data/shop';
import {snapshotReceipt} from '../domain/receipt';
import {printDocument} from '../domain/print';
import {useBarcodeScanner} from '../hooks/useBarcodeScanner';
import type {Sale,StoreSettings} from '../types/pos';
import {cleanScan,recordScan,scanReady,wakeMatch} from '../domain/trialReview';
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
  const [scans,setScans]=useState(cleanScan);
  const {errors,message,started:start,seconds:elapsed}=scans;
  const [slept,setSlept]=useState(false);
  const [counted,setCounted]=useState('');
  const [drawer,setDrawer]=useState(false);
  const balanced = /^7,?000(?:\.0{1,2})?$/.test(counted.trim());
  const sheet=useRef<HTMLDivElement>(null);
  function scan(kind:'receipt'|'label'|'invalid') {
    const now=Date.now();
    setScans(old=>recordScan(old,kind,now));
    setSlept(false);setCounted('');setDrawer(false);
  }
  useBarcodeScanner(code=>{
    if (receipt && code===sale.receiptNo) scan('receipt');
    else if (printed && code===variant.barcode) scan('label');
    else scan('invalid');
  },!preview,()=>scan('invalid'));
  function reset() {
    setCounted('');setDrawer(false);
    setEdges(false);setSlept(false);setScans(cleanScan);
  }
  const wakeChecked=!!receipt && printed && edges && slept && wakeMatch(scans);
  const ready=wakeChecked && balanced && drawer;
  const scanComplete=!errors && scans.receipt>=2 && scans.label===2;
  const step=!edges?1:!scanComplete?2:!wakeChecked?3:!ready?4:5;
  function download() {
    const report={version:typeof __SOLE_VERSION__==='string'?__SOLE_VERSION__:'development',recordedAt:new Date().toISOString(),receipt:receipt??null,
      label:printed?preset:null,scans:{receipt:scans.receipt,label:scans.label},unmatched:errors,operatorConfirmedPrint:edges,
      secondsUntilRescan:elapsed??null,operatorConfirmedSleep:wakeChecked,
      drawerBalanced:balanced,operatorConfirmedDrawer:drawer && balanced,
      scope:'TEST equipment only',evidence:'Operator observations and elapsed time',commercialApproval:false,
      result:ready?'Operator checks complete':'Review required'};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const a=document.createElement('a');
    a.href=url;a.download='SoleDesk-counter-check.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <>
    <section inert={preview} className="space-y-4 text-sm text-slate-800">
      <div className="device-progress">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Equipment check</strong><span>{step-1} of 4 complete</span>
        </div>
        <ol>{['Print','Scan','Wake','Drawer'].map((name,i)=>
          <li key={name} data-done={step>i+1} aria-current={step===i+1?'step':undefined}>{name}</li>)}</ol>
        <p>{ready?'Save the report before leaving this page.':errors?'Reset and repeat both scans twice.':
          'Use a separate test drawer. Progress stays on this page until you leave or reload.'}</p>
      </div>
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
          onChange={e=>{if(!e.target.checked)reset();else setEdges(true);e.currentTarget.blur();}}/>Both prints have clear edges. I see Rs. 500 change and UK 7/8 on the box label.</label>
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">2 · Scan each sample twice</h2>
        <p>Set the scanner to keyboard mode with Enter. Scan each print exactly twice. An extra, missed or wrong read needs a fresh check.</p>
        <div className="grid grid-cols-3 gap-2 text-center bg-teal-50 p-3 rounded-lg">
          <span>Receipt · {scans.receipt}</span><span>Label · {scans.label}</span><span>Rejected · {errors}</span>
        </div>
        <output aria-live="polite">{message}</output>
        <button className="ml-3 underline" onClick={reset}>Reset checks</button>
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">3 · Check after sleep</h2>
        <p>Wait until other business apps are safely closed. Start the timer. Put Windows to sleep for at least 30 seconds. Wake it, return here and scan the receipt once.</p>
        <button className={button} disabled={!scanReady(scans) || !edges} onClick={e=>{
          e.currentTarget.blur();
          setScans({...scans,started:Date.now(),message:'Timer running. Scan the receipt once after wake.'});
        }}>{start!==undefined?'Waiting for receipt scan':'Start timer'}</button>
        {wakeMatch(scans) && <label className="flex gap-2"><input type="checkbox" checked={slept} onChange={e=>{
            setSlept(e.target.checked);setCounted('');setDrawer(false);e.currentTarget.blur();
          }}/>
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
          disabled={!wakeChecked} onChange={e=>{setDrawer(e.target.checked);e.currentTarget.blur();}}/>
          I opened and closed the test drawer, checked the latch and verified the cash count.</label>}
        <p>The timer measures elapsed time only. The report contains counts and confirmations. It omits scanned text and shop records.</p>
        <div className="flex flex-wrap gap-3 items-center">
          <button className={button} onClick={download}>Save trial report</button>
          <strong>{ready?'Operator checks complete':errors?'Review failed scans and repeat the checks.':'Checks pending'}</strong>
        </div>
      </div>
    </section>
    {preview && <ReceiptModal sample sale={{...sale,receipt:snapshotReceipt(sampleSettings,branch,createdAt)}}
      settings={sampleSettings} onClose={()=>show(false)}
      onPaperTest={mode=>{reset();setReceipt(mode);}}/>}
  </>;
}
