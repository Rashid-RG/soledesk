import React, {useState} from 'react';
import { BadgePercent, MessageCircle, ShieldCheck } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { canMarket, eligibleOffers, offers, openClaims, tiers, todayAtShop } from '../domain/customers';
import { buildWhatsAppUrl, formatMoney, parsePaymentCents } from '../domain/posMath';
import { box } from '../domain/stockPlan';
import type { Customer, Promotion, Sale, WarrantyEvent } from '../types/pos';

const field = 'block w-full bg-white mt-1 min-h-10 border border-slate-300 rounded-lg px-2 text-sm font-normal';
const submit = 'rounded-lg bg-teal-700 text-white font-semibold px-4 min-h-10 disabled:opacity-50 hover:bg-teal-800';
const audience = (p: Promotion) => p.audience === 'Everyone' ? 'Everyone' : p.audience + ' and above';

export function Promotions({day}: {day: string}) {
  const { db, saveCustomerAction } = usePOS();
  const [busy, setBusy] = useState(false);
  const list = offers(db).filter(p => p.through >= day);
  async function publish(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    if (await saveCustomerAction({kind:'OFFER', offer:{
      title:String(data.get('title')), bps:parsePaymentCents(String(data.get('discount'))),
      audience:data.get('audience') as Promotion['audience'],
      from:String(data.get('from')), through:String(data.get('through')),
    }})) form.reset();
    setBusy(false);
  }
  return <details className="bg-white rounded-xl border border-slate-200 text-xs">
    <summary className="p-4 cursor-pointer font-semibold text-sm">
      <BadgePercent className="inline size-4 text-teal-700 mr-2"/>Promotions · {list.length} current or upcoming
    </summary>
    <div className="px-4 pb-4 space-y-3">
      <p>All branches · {db.settings.timezone}. Members reach Silver at {formatMoney(2500000,db.settings.currencySymbol)} and Gold at {formatMoney(7500000,db.settings.currencySymbol)} in lifetime spend.</p>
      {list.map(p => <div key={p.id} className="flex flex-wrap items-center gap-2 bg-teal-50 p-3 rounded-lg">
        <div className="flex-1 min-w-36 break-words">
          <strong>{p.title} · {p.bps / 100}% off</strong>
          <div>{audience(p)} · {p.from === p.through ? p.from : p.from + ' – ' + p.through}</div>
        </div>
        <button className="p-2 font-semibold text-red-700" onClick={() => {
          if (window.confirm('Stop ' + p.title + ' for all new payments?')) void saveCustomerAction({kind:'STOP',id:p.id});
        }}>Stop offer</button>
      </div>)}
      <form className="grid sm:grid-cols-2 xl:grid-cols-6 gap-3 items-end font-medium" onSubmit={publish}>
        <label>Offer name<input className={field} required maxLength={50} name="title" placeholder="Avurudu sale"/></label>
        <label>Discount %<input className={field} type="number" min=".01" max="99.99" step=".01" required name="discount"/></label>
        <label>Eligible customers<select className={field} name="audience">
          <option>Everyone</option>{tiers.map(t => <option key={t} value={t}>{t} and above</option>)}
        </select></label>
        <label>Starts<input className={field} type="date" required name="from" defaultValue={day}/></label>
        <label>Ends (inclusive)<input className={field} type="date" required min={day} name="through" defaultValue={day}/></label>
        <button className={submit} disabled={busy}>Publish offer</button>
      </form>
      <p className="text-slate-600">Select one offer at checkout. It replaces the basket discount and resets points selected for redemption. Cashier approval limits still apply.</p>
    </div>
  </details>;
}

export function Marketing({customer, day}: {customer: Customer; day: string}) {
  const {db, activeOperator, checkCustomerSession, pushToast} = usePOS();
  const [selected, setSelected] = useState('');
  const available = eligibleOffers(db, customer, day);
  const offer = available.find(p => p.id === selected) ?? available[0];
  const allowed = canMarket(db, customer);
  const draft = offer && allowed ? `Hi ${customer.name}, ${db.settings.shopName || db.settings.storeName} is offering ${offer.bps/100}% off with ${offer.title} through ${offer.through}. Reply STOP to opt out.` : '';
  return <div className="text-xs text-slate-600">
    <MessageCircle className="inline size-4 mr-1"/>WhatsApp offers · {allowed ? 'Opted in' : 'Off'}
    {allowed && activeOperator.role === 'manager' && offer && <details className="mt-2">
      <summary className="cursor-pointer text-teal-800 font-semibold">Preview WhatsApp offer</summary>
      <select aria-label="Offer to share" className={field} value={offer.id} onChange={e => setSelected(e.target.value)}>
        {available.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <p className="p-3 my-2 bg-teal-50 rounded-lg">{draft}</p>
      <button className="inline-flex items-center text-teal-800 font-semibold min-h-9"
        onClick={async () => {
          if (!await checkCustomerSession() || !canMarket(db, customer) ||
              !eligibleOffers(db, customer).some(p => p.id === offer.id)) {
            pushToast('Reopen the customer and check consent and offer dates.', 'warn');
            return;
          }
          window.open(buildWhatsAppUrl(customer.marketing!.phone, draft), '_blank', 'noopener,noreferrer');
        }}>
        Review in WhatsApp ↗
      </button>
      <p>Send only after review. If the customer replies STOP, clear consent in Edit.</p>
    </details>}
  </div>;
}

export function WarrantyPanel({sale}: {sale: Sale}) {
  const {db, activeOperator, saveCustomerAction} = usePOS();
  const [busy, setBusy] = useState(false);
  const active = openClaims(db).filter(w => w.saleId === sale.id);
  const history = db.auditLogs.filter(a => a.warranty?.saleId === sale.id);
  const available = sale.items.filter(i => sale.status !== 'VOIDED' && i.qty > (i.returnedQty ?? 0) &&
    !active.some(w => w.variantId === i.variantId));
  if (!available.length && !history.length) return null;

  async function save(e: React.FormEvent<HTMLFormElement>, claim?: WarrantyEvent) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const note = String(data.get('note'));
    setBusy(true);
    const ok = await saveCustomerAction(claim
      ? {kind:'RESOLVE', claimId:claim.claimId, status:data.get('status') as Exclude<WarrantyEvent['status'],'Open'>, note}
      : {kind:'CLAIM', saleId:sale.id, variantId:String(data.get('item')), note});
    if (ok) form.reset();
    setBusy(false);
  }

  return <details className="rounded-lg border border-slate-200 p-3 text-xs space-y-3">
    <summary className="cursor-pointer text-sm font-semibold text-teal-800">
      <ShieldCheck className="inline size-4 mr-1"/>Warranty claims · {active.length} open
    </summary>
    <p>Check the shop warranty before approval. Record one open case per receipt item. Use the exchange steps below for any stock or payment changes.</p>
    {activeOperator.role === 'manager' && active.map(w =>
      <form key={w.claimId} className="space-y-2 rounded-lg bg-amber-50 p-3" onSubmit={e => save(e,w)}>
        <strong>{sale.items.find(i => i.variantId === w.variantId)?.sku} · {w.note}</strong>
        <label className="block">Outcome<select className={field} name="status">
          <option>Repaired</option><option>Declined</option><option>Closed</option>
        </select></label>
        <label className="block">Resolution note<input required name="note" maxLength={240} className={field} placeholder="Work done or exchange number"/></label>
        <button disabled={busy} className={submit}>Resolve claim</button>
      </form>)}
    {available.length > 0 && <form className="space-y-2" onSubmit={e => save(e)}>
      <label className="block">Receipt item<select className={field} name="item">
        {available.map(i => <option key={i.variantId} value={i.variantId}>{i.styleName} · {i.colorway} · {box(i)} · {i.sku}</option>)}
      </select></label>
      <label className="block">Fault reported<input required className={field} name="note" maxLength={240} placeholder="Describe the issue"/></label>
      <button disabled={busy} className={submit}>Open warranty claim</button>
    </form>}
    {history.map(a => <div className="border-t border-slate-200 pt-2 break-words" key={a.id}>
      <b>{a.warranty!.status} · {sale.items.find(i => i.variantId === a.warranty!.variantId)?.sku}</b> · {a.operatorName} · {todayAtShop(db,a.createdAt)}
      <div>{a.warranty!.note}</div>
    </div>)}
  </details>;
}
