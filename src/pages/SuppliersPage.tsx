import React, { useMemo, useState } from 'react';
import { PackageCheck, Pencil, Plus, Trash2, X } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type { PurchaseOrder, PurchaseOrderLine, Supplier } from '../types/pos';
import { formatMoney, formatVariantBadge } from '../domain/posMath';

export const SuppliersPage: React.FC = () => {
  const {
    db,
    lowStockVariants,
    upsertSupplier,
    deleteSupplier,
    createPurchaseOrder,
    updatePOStatus,
    receivePOLines,
  } = usePOS();
  const sym = db.settings.currencySymbol;

  const [tab, setTab] = useState<'pos' | 'alerts' | 'suppliers'>('pos');
  const [receivingPO, setReceivingPO] = useState<PurchaseOrder | null>(null);
  const [receiveCounts, setReceiveCounts] = useState<Record<string, number>>({});
  const [showNewPO, setShowNewPO] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState(db.suppliers[0]?.id ?? '');
  const [poExpected, setPoExpected] = useState(
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
  );
  const [poNotes, setPoNotes] = useState('');
  const [poDraftQty, setPoDraftQty] = useState<Record<string, number>>({});

  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editingSupId, setEditingSupId] = useState<string | null>(null);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supLead, setSupLead] = useState('7');

  const lowByStyle = useMemo(() => {
    const map = new Map<string, typeof lowStockVariants>();
    lowStockVariants.forEach((v) => {
      const arr = map.get(v.styleId) ?? [];
      arr.push(v);
      map.set(v.styleId, arr);
    });
    return map;
  }, [lowStockVariants]);

  const openReceive = (po: PurchaseOrder) => {
    const defaults: Record<string, number> = {};
    po.lines.forEach((l) => {
      defaults[l.variantId] = Math.max(0, l.orderedQty - l.receivedQty);
    });
    setReceiveCounts(defaults);
    setReceivingPO(po);
  };

  const handleConfirmReceive = (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingPO) return;
    receivePOLines(receivingPO.id, receiveCounts);
    setReceivingPO(null);
  };

  const handleCreatePO = (e: React.FormEvent) => {
    e.preventDefault();
    const supplier = db.suppliers.find((s) => s.id === poSupplierId);
    if (!supplier) return;
    const lines: PurchaseOrderLine[] = Object.entries(poDraftQty)
      .filter(([, q]) => q > 0)
      .map(([variantId, orderedQty]) => {
        const v = db.variants.find((x) => x.id === variantId)!;
        const s = db.styles.find((st) => st.id === v.styleId)!;
        return {
          variantId,
          styleId: s.id,
          styleName: s.name,
          colorway: v.colorway,
          euSize: v.euSize,
          ...(v.sizeLabel ? { sizeLabel: v.sizeLabel } : {}),
          width: v.width,
          sku: v.sku,
          orderedQty,
          receivedQty: 0,
          unitCostCents: s.costPriceCents,
        };
      });
    if (lines.length === 0) return;

    createPurchaseOrder({
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: 'ORDERED',
      lines,
      totalCostCents: lines.reduce((s, l) => s + l.orderedQty * l.unitCostCents, 0),
      expectedDate: poExpected,
      notes: poNotes,
    });
    setShowNewPO(false);
    setPoDraftQty({});
    setPoNotes('');
  };

  const openNewSupplier = () => {
    setEditingSupId(null);
    setSupName('');
    setSupContact('');
    setSupPhone('');
    setSupEmail('');
    setSupLead('7');
    setShowAddSupplier(true);
  };

  const openEditSupplier = (sup: Supplier) => {
    setEditingSupId(sup.id);
    setSupName(sup.name);
    setSupContact(sup.contactName);
    setSupPhone(sup.phone);
    setSupEmail(sup.email);
    setSupLead(String(sup.leadTimeDays));
    setShowAddSupplier(true);
  };

  const handleAddSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim()) return;
    const existing = editingSupId ? db.suppliers.find((s) => s.id === editingSupId) : undefined;
    const sup: Supplier = {
      id: existing?.id ?? `sup-${Date.now().toString(36)}`,
      name: supName.trim(),
      contactName: supContact.trim() || 'Sales Desk',
      phone: supPhone.trim(),
      email: supEmail.trim(),
      leadTimeDays: Number.parseInt(supLead, 10) || 7,
      notes: existing?.notes ?? '',
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    upsertSupplier(sup);
    setShowAddSupplier(false);
    setEditingSupId(null);
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Suppliers & Purchase Orders
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Track low-stock size curves, issue replenishment POs, and receive shipments straight into inventory.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
            {[
              { id: 'pos' as const, label: `Purchase Orders (${db.purchaseOrders.length})` },
              { id: 'alerts' as const, label: `Reorder Alerts (${lowStockVariants.length})` },
              { id: 'suppliers' as const, label: `Suppliers (${db.suppliers.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`min-h-[36px] px-3 text-xs font-medium rounded-md whitespace-nowrap ${
                  tab === t.id ? 'bg-[#0F766E] text-white' : 'text-[#4B5563] hover:bg-[#F6F7F9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowNewPO(true)}
            className="min-h-[42px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New PO
          </button>
        </div>
      </div>

      {tab === 'pos' && (
        <div className="space-y-4">
          {db.purchaseOrders.map((po) => {
            const totalOrdered = po.lines.reduce((s, l) => s + l.orderedQty, 0);
            const totalReceived = po.lines.reduce((s, l) => s + l.receivedQty, 0);
            const canReceive = po.status === 'ORDERED' || po.status === 'PARTIAL';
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
                      {po.supplierName} · Expected {po.expectedDate} · {totalReceived}/{totalOrdered} units received
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-base font-bold font-numeric text-[#111827]">
                      {formatMoney(po.totalCostCents, sym)}
                    </span>
                    {po.status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => updatePOStatus(po.id, 'ORDERED')}
                        className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E6EC] text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
                      >
                        Mark Ordered
                      </button>
                    )}
                    {canReceive && (
                      <button
                        type="button"
                        onClick={() => openReceive(po)}
                        className="min-h-[38px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E]"
                      >
                        <PackageCheck className="w-4 h-4" />
                        Receive Shipment
                      </button>
                    )}
                  </div>
                </div>
                <div className="px-5 pb-4 border-t border-[#F1F3F5] pt-3 flex flex-wrap gap-2 text-[11px] font-numeric text-[#4B5563]">
                  {po.lines.map((l) => (
                    <span
                      key={l.variantId}
                      className="px-2 py-1 rounded bg-[#F6F7F9] border border-[#E2E6EC]"
                    >
                      {l.sku}: {l.receivedQty}/{l.orderedQty}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'alerts' && (
        <div className="space-y-4">
          {Array.from(lowByStyle.entries()).map(([styleId, vars]) => {
            const st = db.styles.find((s) => s.id === styleId);
            if (!st) return null;
            return (
              <div key={styleId} className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">{st.name}</h2>
                    <p className="text-xs text-[#6B7280]">
                      {st.brand} · {vars.length} SKU(s) at or below reorder threshold
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextDraft: Record<string, number> = {};
                      vars.forEach((v) => {
                        nextDraft[v.id] = Math.max(2, v.reorderPoint * 2 - v.stockQty);
                      });
                      setPoDraftQty(nextDraft);
                      setPoSupplierId(st.supplierId || db.suppliers[0]?.id || '');
                      setShowNewPO(true);
                    }}
                    className="min-h-[36px] px-3.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
                  >
                    Draft Reorder PO
                  </button>
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-numeric">
                  {vars.slice(0, 14).map((v) => (
                    <span
                      key={v.id}
                      className={`px-2.5 py-1 rounded border ${
                        v.stockQty === 0
                          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                          : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                      }`}
                    >
                      {v.colorway}{' '}
                      {formatVariantBadge(
                        v.euSize,
                        v.width,
                        db.settings.primarySizeScale,
                        v.sizeLabel,
                        st.productType,
                      )}
                      : {v.stockQty}/{v.reorderPoint}
                    </span>
                  ))}
                  {vars.length > 14 && (
                    <span className="px-2 py-1 text-[#6B7280]">+{vars.length - 14} more</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openNewSupplier}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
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
                      onClick={() => deleteSupplier(sup.id)}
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

      {/* Receive Shipment Modal */}
      {receivingPO && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Receive ${receivingPO.poNumber}`}
        >
          <form
            onSubmit={handleConfirmReceive}
            className="w-full max-w-xl bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">
                  Receive Shipment · {receivingPO.poNumber}
                </h2>
                <p className="text-xs text-[#6B7280]">{receivingPO.supplierName}</p>
              </div>
              <button
                type="button"
                onClick={() => setReceivingPO(null)}
                aria-label="Close receive modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 max-h-96 overflow-y-auto divide-y divide-[#F1F3F5]">
              {receivingPO.lines.map((line) => {
                const remaining = Math.max(0, line.orderedQty - line.receivedQty);
                return (
                  <div key={line.variantId} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[#111827]">
                        {line.styleName} · {line.colorway}
                      </div>
                      <div className="text-xs font-numeric text-[#6B7280]">
                        {formatVariantBadge(
                          line.euSize,
                          line.width,
                          db.settings.primarySizeScale,
                          line.sizeLabel,
                        )}{' '}
                        · Remaining {remaining} of {line.orderedQty}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={remaining}
                      value={receiveCounts[line.variantId] ?? 0}
                      onChange={(e) =>
                        setReceiveCounts((prev) => ({
                          ...prev,
                          [line.variantId]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                        }))
                      }
                      aria-label={`Receive quantity for ${line.sku}`}
                      className="w-20 min-h-[40px] px-2 text-center font-numeric font-bold rounded-lg border border-[#E2E6EC]"
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setReceivingPO(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
              >
                Post to Stock Ledger
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New PO Modal */}
      {showNewPO && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create purchase order"
        >
          <form
            onSubmit={handleCreatePO}
            className="w-full max-w-xl bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">Create Purchase Order</h2>
              <button
                type="button"
                onClick={() => setShowNewPO(false)}
                aria-label="Close new PO modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Supplier</label>
                  <select
                    value={poSupplierId}
                    onChange={(e) => setPoSupplierId(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                  >
                    {db.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Expected Delivery</label>
                  <input
                    type="date"
                    value={poExpected}
                    onChange={(e) => setPoExpected(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>
              <div className="border border-[#E2E6EC] rounded-lg max-h-60 overflow-y-auto divide-y divide-[#F1F3F5]">
                {lowStockVariants.slice(0, 20).map((v) => {
                  const st = db.styles.find((s) => s.id === v.styleId);
                  return (
                    <div key={v.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#111827]">{st?.name}</div>
                        <div className="text-[#6B7280] font-numeric">
                          {v.sku} · On hand {v.stockQty}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        value={poDraftQty[v.id] ?? 0}
                        onChange={(e) =>
                          setPoDraftQty((prev) => ({
                            ...prev,
                            [v.id]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                          }))
                        }
                        className="w-16 h-8 px-2 text-center font-numeric rounded border border-[#E2E6EC]"
                      />
                    </div>
                  );
                })}
              </div>
              <input
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Order notes for supplier…"
                className="w-full min-h-[38px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setShowNewPO(false)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold"
              >
                Issue Purchase Order
              </button>
            </div>
          </form>
        </div>
      )}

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
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-3 text-xs"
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
            <input type="number" value={supLead} onChange={(e) => setSupLead(e.target.value)} placeholder="Lead time (days)" className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddSupplier(false)} className="min-h-[38px] px-4 rounded-lg border border-[#E2E6EC]">Cancel</button>
              <button type="submit" className="min-h-[38px] px-4 rounded-lg bg-[#0F766E] text-white font-semibold">Save Supplier</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
