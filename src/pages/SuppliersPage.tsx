import { useLanguage } from '../i18n/language';
import React, { useState } from 'react';
import { PackageCheck, Pencil, Plus, Trash2, X } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type { PurchaseOrder, Supplier } from '../types/pos';
import { formatMoney } from '../domain/posMath';
import { atBranch, box, stockCsv } from '../domain/stockPlan';
import { downloadCsv } from '../domain/csv';
import { PurchaseEditor, ReceiveEditor } from '../components/PurchaseEditor';
import { StockPlanner } from '../components/StockPlanner';
import { useStockPost } from '../components/StockCommon';

export const SuppliersPage = ({openDelivery}:{openDelivery:(id:string)=>void}) => {
  const {tr} = useLanguage();
  const {db,activeStore}=usePOS();
  const {save,error,busy,setError}=useStockPost();
  const [filter,setFilter]=useState('');
  const [outstanding,setOutstanding]=useState(false);
  const [localOnly,setLocalOnly]=useState(false);
  const [partialOnly,setPartialOnly]=useState(false);
  const orders=db.purchaseOrders.filter(po=>
    (!localOnly || atBranch(db,po.storeId)) && (!partialOnly || po.status==='PARTIAL') &&
    (!outstanding || po.status==='ORDERED' || po.status==='PARTIAL') &&
    [po.poNumber,po.supplierName,po.notes,...po.lines.map(l=>l.sku)].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));
  const exportOrder=(po:PurchaseOrder)=>downloadCsv(po.poNumber+'.csv',stockCsv([
    ['Order','Supplier','Branch','Expected','Style','SKU','Colour','Box size','Width','Ordered','Received','Outstanding','Unit cost '+db.settings.currencyCode,'Notes'],
    ...po.lines.map(l=>[po.poNumber,po.supplierName,db.settings.stores.find(s=>s.id===po.storeId)?.code ?? '',po.expectedDate,
      l.styleName,l.sku,l.colorway,box(l),l.width,l.orderedQty,l.receivedQty,po.status==='CANCELLED'?0:l.orderedQty-l.receivedQty,(l.unitCostCents/100).toFixed(2),po.notes]),
  ]));
  const sym = db.settings.currencySymbol;

  const [tab, setTab] = useState<'pos' | 'alerts' | 'suppliers'>('pos');
  const [receivingPO, setReceivingPO] = useState<PurchaseOrder | null>(null);
  const [showNewPO,setShowNewPO]=useState(false);
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editingSupId, setEditingSupId] = useState<string | null>(null);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supLead, setSupLead] = useState('7');

  const openNewSupplier = () => {
    setEditingSupId(null);
    setSupName('');
    setSupContact('');
    setSupPhone('');
    setSupEmail('');
    setSupLead('7');
    setError('');
    setShowAddSupplier(true);
  };

  const openEditSupplier = (sup: Supplier) => {
    setEditingSupId(sup.id);
    setSupName(sup.name);
    setSupContact(sup.contactName);
    setSupPhone(sup.phone);
    setSupEmail(sup.email);
    setSupLead(String(sup.leadTimeDays));
    setError('');
    setShowAddSupplier(true);
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim()) return;
    const existing = editingSupId ? db.suppliers.find((s) => s.id === editingSupId) : undefined;
    const sup: Supplier = {
      id: existing?.id ?? `sup-${Date.now().toString(36)}`,
      name: supName.trim(),
      contactName: supContact.trim() || 'Sales Desk',
      phone: supPhone.trim(),
      email: supEmail.trim(),
      leadTimeDays: Number(supLead),
      notes: existing?.notes ?? '',
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    if (!await save(db,{kind:'SUPPLIER_SAVED',supplier:sup,adding:!editingSupId},'Supplier saved')) return;
    setShowAddSupplier(false);
    setEditingSupId(null);
  };

  return (
    <div className="workspace-page p-3 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            {tr("Suppliers & Purchase Orders")}
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Check low stock, order more and record deliveries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="view-switch">
            {[
              { id: 'pos' as const, label: tr('Purchase Orders') + ` (${db.purchaseOrders.length})` },
              { id: 'alerts' as const, label: tr('Reorder alerts') },
              { id: 'suppliers' as const, label: tr('Suppliers') + ` (${db.suppliers.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-pressed={tab === t.id}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!db.suppliers.length} onClick={() => setShowNewPO(true)}
            className="min-h-[42px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {tr("New PO")}
          </button>
        </div>
      </div>

      {tab === 'pos' && (
        <div className="space-y-4">
          {!db.suppliers.length && <button className="stock-primary" onClick={openNewSupplier}>{tr("Add your first supplier")}</button>}
          <div className="stock-row">
            <input className="stock-input min-w-0 flex-1" aria-label={tr('Find purchase orders')} placeholder={tr('PO number, supplier or SKU')} value={filter} onChange={e=>setFilter(e.target.value)}/>
            <label><input type="checkbox" checked={outstanding} onChange={e=>setOutstanding(e.target.checked)}/> {tr("Awaiting delivery")}</label>
            <label><input type="checkbox" checked={localOnly} onChange={e=>setLocalOnly(e.target.checked)}/> {tr('This branch')}</label>
            <label><input type="checkbox" checked={partialOnly} onChange={e=>setPartialOnly(e.target.checked)}/> {tr('Partially received')}</label>
            {(filter || localOnly || partialOnly || outstanding) && <button className="stock-button"
              onClick={() => {setFilter('');setLocalOnly(false);setPartialOnly(false);setOutstanding(false);}}>{tr('Clear filters')}</button>}
          </div>
          {!orders.length && <p>No matching purchase orders.</p>}
          {orders.map((po) => {
            const totalOrdered = po.lines.reduce((s, l) => s + l.orderedQty, 0);
            const totalReceived = po.lines.reduce((s, l) => s + l.receivedQty, 0);
            const local=atBranch(db,po.storeId);
            const canReceive = local && (po.status === 'ORDERED' || po.status === 'PARTIAL');
            const branch=db.settings.stores.find(s=>s.id===po.storeId)?.code ?? (local?activeStore.code:'Check original branch');
            return (
              <div key={po.id} className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
                <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-base font-bold font-numeric text-[#111827]">
                        {po.poNumber}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          po.status === 'RECEIVED'
                            ? 'text-[#15803D]'
                            : po.status === 'ORDERED' || po.status === 'PARTIAL'
                              ? 'text-[#B45309]'
                              : 'text-[#6B7280]'
                        }`}
                      >
                        {po.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      {canReceive && totalOrdered > 0 && <progress className="block h-2 my-2 w-full accent-teal-700"
                        aria-label={po.poNumber} value={totalReceived} max={totalOrdered}/>}
                      {branch} · {po.supplierName} · Expected {po.expectedDate} · {totalReceived}/{totalOrdered} units received
                      {canReceive && <strong className="block mt-1 text-teal-800">{totalOrdered-totalReceived} units outstanding</strong>}
                    </p>
                  </div>

                  <div className="stock-row">
                    <span className="text-base font-bold font-numeric text-[#111827]">
                      {formatMoney(po.totalCostCents, sym)}
                    </span>
                    <button className="stock-button" onClick={()=>exportOrder(po)}>Export order</button>
                    {local && ['DRAFT','ORDERED'].includes(po.status) && !totalReceived && <button className="stock-button" disabled={busy}
                      onClick={()=>{if (window.confirm('Cancel '+po.poNumber+'? The order will remain in the history.')) void save(db,{kind:'PO_CANCELLED',poId:po.id},'Order cancelled');}}>Cancel order</button>}
                    {local && po.status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => save(db,{kind:'PO_ORDERED',poId:po.id},'Order issued')}
                        className="min-h-[44px] px-3.5 rounded-lg border border-[#E2E6EC] text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
                      >
                        Mark Ordered
                      </button>
                    )}
                    {canReceive && (
                      <button
                        type="button"
                        onClick={() => setReceivingPO(po)}
                        className="min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
                      >
                        <PackageCheck className="w-4 h-4" />
                        {tr("Receive Shipment")}
                      </button>
                    )}
                  </div>
                </div>
                <div className="px-5 pb-4 border-t border-[#F1F3F5] pt-3 flex flex-wrap gap-2 text-[11px] font-numeric text-[#4B5563]">
                  {po.notes && <p className="w-full">{po.notes}</p>}
                  {db.auditLogs.filter(a=>a.delivery && a.referenceId===po.id).map(a=>
                    <div key={a.id} className="stock-row justify-between w-full text-teal-800">
                      <span>{a.detail} · {a.operatorName}</span>
                      {a.delivery?.storeId===activeStore.id && <button className="stock-button"
                        onClick={()=>openDelivery(a.id)}>Labels for {a.delivery.reference}</button>}
                    </div>)}
                  {po.lines.map((l) => (
                    <span
                      key={l.variantId}
                      className="px-2 py-1 rounded bg-[#F6F7F9] border border-[#E2E6EC]"
                    >
                      {l.sku} · {l.colorway} · {box(l)} · {l.width} · {l.receivedQty}/{l.orderedQty}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && !showAddSupplier && <p role="alert" className="stock-warning">{error}</p>}
      {tab==='alerts' && <StockPlanner alerts/>}

      {tab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openNewSupplier}
              className="min-h-[44px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
            >
              + Add Supplier
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {db.suppliers.map((sup) => (
              <div key={sup.id} className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-[#111827]">{sup.name}</h3>
                    <p className="text-xs text-[#6B7280]">Contact: {sup.contactName}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-numeric text-[#4B5563] mr-1">
                      {sup.leadTimeDays}d lead
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditSupplier(sup)}
                      aria-label={`Edit ${sup.name}`}
                      className="p-1.5 rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:text-[#0F766E]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={()=>{if(window.confirm('Remove '+sup.name+'?')) void save(db,{kind:'SUPPLIER_REMOVED',supplierId:sup.id},'Supplier removed');}}
                      aria-label={`Delete ${sup.name}`}
                      className="p-1.5 rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FECACA]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs font-numeric text-[#4B5563]">
                  {sup.phone} · {sup.email}
                </p>
                {sup.notes && <p className="text-xs text-[#6B7280] pt-1">{sup.notes}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {showNewPO && <PurchaseEditor close={()=>setShowNewPO(false)}/>}
      {receivingPO && <ReceiveEditor po={receivingPO} close={()=>setReceivingPO(null)}/>}
      {/* Add Supplier Modal */}
      {showAddSupplier && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add supplier"
        >
          <form
            onSubmit={handleAddSupplier}
            className="w-full max-h-[94dvh] overflow-y-auto max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between pb-2">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingSupId ? 'Edit Supplier' : 'New Supplier'}
              </h2>
              <button type="button" onClick={() => setShowAddSupplier(false)} className="p-1 text-[#6B7280]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input required value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Company name" className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
            <input value={supContact} onChange={(e) => setSupContact(e.target.value)} placeholder="Contact person" className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
            <input value={supPhone} onChange={(e) => setSupPhone(e.target.value)} placeholder="Phone" className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
            <input value={supEmail} onChange={(e) => setSupEmail(e.target.value)} placeholder="Email" className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
             {error && <p className="stock-warning" role="alert">{error}</p>}
            <label className="stock-label">Lead time in days<input type="number" required min={0} max={365} step={1} value={supLead} onChange={(e) => setSupLead(e.target.value)} placeholder="Lead time (days)" className="stock-input" /></label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddSupplier(false)} className="min-h-[44px] px-4 rounded-lg border border-[#E2E6EC]">{tr("Cancel")}</button>
              <button type="submit" className="min-h-[44px] px-4 rounded-lg bg-[#0F766E] text-white font-semibold">{tr("Save Supplier")}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
