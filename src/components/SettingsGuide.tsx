import React,{useState} from 'react';
import {ArrowUpRight,Search} from 'lucide-react';
import {usePOS} from '../context/POSContext';
import {useLanguage} from '../i18n/language';
import {appVersion} from '../updates/runtime';
import {recoveryReminders} from '../domain/readiness';

const tabs=[
  ['branches','Branches & Stores'],['trial','Shop trial'],['tax','Sri Lanka Tax & Receipts'],
  ['categories','Products & Categories'],['staff','Staff'],['app','Windows App & Backups'],['license','License'],
] as const;
export type SettingsTab=typeof tabs[number][0];
const topics:[SettingsTab,string,string,string][]=[
  ['branches','Shop name and logo','company brand heading business profile','shop-name-input'],
  ['branches','Branch address and phone','store city receipt register footer tin vat number manager prefix','store-list'],
  ['branches','Branch sync','online cloud relay outlet folder pair connect','connections'],
  ['tax','Pricing and tax','currency time zone invoice vat sscl sri lanka regional','regional'],
  ['tax','Receipt and printer','paper thermal 58mm 80mm a4 sample preview size scale footer','paper-default'],
  ['tax','Loyalty points','earn customers rewards redemption value','loyalty-default'],
  ['tax','LankaQR payments','merchant id bank qr code','qr-setup'],
  ['categories','Product categories','footwear bags accessories enabled',''],
  ['staff','Staff access','cashier operator pin manager owner permissions password',''],
  ['app','Backups and recovery','folder restore key file download verify protected data automatic',''],
  ['app','Windows app and updates','install version release rollback upgrade desktop','updates'],
  ['license','License and subscription','plan request renewal expiry pricing activate activation transfer',''],
  ['trial','Test the printer or scanner','paper barcode practice equipment labels device shop trial','devices'],
  ['trial','Practice shift review','dell shop test split payment drawer rehearsal','shift-review'],
  ['trial','Rehearse recovery','verify backup file drill without replacing records','drill'],
];

export function SettingsGuide({tab,go,dirty}:{tab:SettingsTab;go:(tab:SettingsTab)=>void;dirty:boolean}) {
  const {db,activeStore,backup,licensing}=usePOS();
  const {tr}=useLanguage();
  const [query,setQuery]=useState('');
  const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const found=topics.filter(([,name,terms])=>words.every(w=>(name+' '+terms).toLowerCase().includes(w)));
  const reminders=recoveryReminders(backup.configured,backup.status,backup.checkedAt);
  function jump(next:SettingsTab,id='') {
    go(next);
    setQuery('');
    window.requestAnimationFrame?.(()=>{
      const node=id && document.getElementById(id);
      if(node) {
        node.focus({preventScroll:true});
        node.scrollIntoView?.({block:'center'});
      } else document.querySelector('main.counter-work')?.scrollTo?.(0,0);
    });
  }
  const shortcuts:[SettingsTab,string,string,string][]=[
    ['branches','Trading branch',activeStore.code+' · '+(activeStore.address || 'Add receipt address'),'store-list'],
    ['tax','Receipt paper',db.settings.receiptWidth.toUpperCase()+' · '+db.settings.primarySizeScale.replace('_',' '),'paper-default'],
    ['app','Backup protection',!backup.canReset?'Set up recovery':backup.status.error?'Check folder':!backup.status.folder?'Choose a folder':
      backup.status.busy || backup.status.pending?'Checking…':backup.status.last?.revision!==backup.revision?'Check revision':reminders.length?'Review checks':'Checks current',''],
    ['license','Subscription',licensing.managed?licensing.status.label:'Evaluation only',''],
  ];
  return <>
    <header className="settings-title">
      <div><h1 className="font-bold">Shop settings</h1>
        <p>SoleDesk {appVersion} · RS Nextward · TEST</p>
      </div>
      <form className="settings-search" role="search" onSubmit={e=>{e.preventDefault();if(words.length && found.length) jump(found[0][0],found[0][3]);}}>
        <Search size={17}/><input type="search" aria-label="Find a setting" placeholder="Find a setting, e.g. printer" value={query}
          onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQuery('');}}/>
      </form>
    </header>
    {words.length>0 && <div className="setting-results">
      {!found.length && <p role="status">No matches. Try “address”, “staff” or “backup”.</p>}
      {found.map(([page,title,,id])=><button key={title} onClick={()=>jump(page,id)}>{title}<ArrowUpRight size={15}/></button>)}
      <button onClick={()=>setQuery('')}>Clear search</button>
    </div>}
    <nav className="settings-shortcuts" aria-label="Saved settings">
      {shortcuts.map(([page,title,value,id])=><button key={page} onClick={()=>jump(page,id)}>
        <span>{title}<ArrowUpRight size={15}/></span><strong>{value}</strong>
      </button>)}
    </nav>
    <div className="view-switch settings-switch">{tabs.map(([page,label])=>
      <button key={page} type="button" onClick={()=>jump(page)} aria-pressed={tab===page}>{tr(label)}</button>)}
    </div>
    {dirty && <p role="status" className="settings-draft">Unsaved edits · Save each edited section before leaving Settings. Switching tabs keeps your draft.</p>}
  </>;
}
