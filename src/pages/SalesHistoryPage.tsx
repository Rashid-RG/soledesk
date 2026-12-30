import React, { useMemo, useState } from 'react';
import {
  Ban,
  Download,
  FileText,
  MessageCircle,
  Printer,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { financialReport } from '../domain/finance';
import { receiptTime } from '../domain/receipt';
import { usePOS } from '../context/POSContext';
import {
  buildWhatsAppUrl,
  formatMoney,
  formatWhatsAppReceipt,
  getTenderLabel,
} from '../domain/posMath';
import { buildSalesCsv, downloadCsv } from '../domain/csv';
import type { Sale, SaleStatus, TenderMethod } from '../types/pos';
import { ReceiptModal } from '../components/ReceiptModal';
import { ManagerPinModal } from '../components/ManagerPinModal';

export const SalesHistoryPage: React.FC = () => {
  const { db, activeOperator, voidSale, verifyManagerPin, pushToast } = usePOS();
  const sym = db.settings.currencySymbol;

  const [query, setQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SaleStatus | 'CREDIT'>('ALL');
  const [methodFilter, setMethodFilter] = useState<'ALL' | TenderMethod>('ALL');
  const [viewingSale, setViewingSale] = useState<Sale | null>(null);
  const [voidingSale, setVoidingSale] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [pendingPinVoid, setPendingPinVoid] = useState<{ sale: Sale; reason: string } | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return db.sales.filter((s) => {
      if (branchFilter !== 'ALL' && s.storeId !== branchFilter) return false;
      if (statusFilter === 'CREDIT') {
        if (!s.tenders.some((t) => t.method === 'CREDIT')) return false;
      } else if (statusFilter !== 'ALL' && s.status !== statusFilter) {
        return false;
      }
      if (methodFilter !== 'ALL' && !s.tenders.some((t) => t.method === methodFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        s.receiptNo.toLowerCase().includes(q) ||
        (s.customerName ?? '').toLowerCase().includes(q) ||
        (s.customerPhone ?? '').toLowerCase().includes(q) ||
        s.cashierName.toLowerCase().includes(q) ||
        s.items.some((it) => it.styleName.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q))
      );
    });
  }, [db.sales, query, branchFilter, statusFilter, methodFilter]);

  const report = useMemo(() => financialReport(db, { invoices: filtered }), [db, filtered]);
  const voidedCount = filtered.filter((s) => s.status === 'VOIDED').length;

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidingSale || !voidReason.trim()) return;
    if (activeOperator.role === 'manager') {
      if (!await voidSale(voidingSale.id, voidReason.trim())) return;
      setVoidingSale(null);
      setVoidReason('');
    } else {
      setPendingPinVoid({ sale: voidingSale, reason: voidReason.trim() });
      setVoidingSale(null);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `soledesk-invoices-${new Date().toISOString().slice(0, 10)}.csv`,
      buildSalesCsv(filtered, db.settings, report),
    );
    pushToast(`Exported ${filtered.length} invoice(s) to CSV`, 'ok');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Sales History & Reprint Center
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Search any invoice, reprint 80mm / 58mm / A4 Tax Invoices, resend via WhatsApp, or void with manager approval.
          </p>
        </div>
        {activeOperator.role === 'manager' && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[42px] px-4 inline-flex items-center gap-2 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Matching Invoices</div>
          <div className="text-2xl font-bold font-numeric text-[#111827] mt-1">{filtered.length}</div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Net Sales Value</div>
          <div className="text-2xl font-bold font-numeric text-[#111827] mt-1">
            {activeOperator.role === 'manager' ? formatMoney(report.net, sym) : 'Manager Only'}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Net VAT</div>
          <div className="text-2xl font-bold font-numeric text-[#0F766E] mt-1">
            {activeOperator.role === 'manager' ? report.tax === null ? 'Review' : formatMoney(report.tax, sym) : 'Manager Only'}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Voided Invoices</div>
          <div className="text-2xl font-bold font-numeric text-[#DC2626] mt-1">{voidedCount}</div>
        </div>
      </div>

      <p className="text-xs text-gray-600">Net totals include all returns and replacements linked to matching invoices, even at another branch.</p>
      {activeOperator.role === 'manager' && report.issues.length > 0 && <p role="alert" className="text-amber-700">{report.issues.join(' · ')}</p>}

      {/* Search & Filters */}
      <div className="bg-white border border-[#E2E6EC] rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search invoice no, customer, phone, SKU, or cashier…"
            aria-label="Search invoices"
            className="w-full min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
          />
        </div>
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          aria-label="Filter by branch"
          className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-white"
        >
          <option value="ALL">All Branches</option>
          {db.settings.stores.map((b) => (
            <option key={b.id} value={b.id}>
              {b.code} — {b.city}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="Filter by status"
          className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-white"
        >
          <option value="ALL">All Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="CREDIT">Credit Sales</option>
          <option value="EXCHANGED">Exchanged</option>
          <option value="PARTIALLY_RETURNED">Returned</option>
          <option value="VOIDED">Voided</option>
        </select>
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value as typeof methodFilter)}
          aria-label="Filter by payment method"
          className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-white"
        >
          <option value="ALL">All Tenders</option>
          <option value="CASH">Cash</option>
          <option value="CARD">Card</option>
          <option value="QR">LankaQR</option>
          <option value="KOKO">Koko (3×)</option>
          <option value="MINTPAY">Mintpay</option>
          <option value="BANK_TRANSFER">Bank Transfer</option>
          <option value="CREDIT">Credit Account</option>
          <option value="STORE_CREDIT">Store Credit</option>
        </select>
      </div>

      {/* Invoices Table */}
      <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="w-9 h-9 text-[#CBD5E1] mx-auto mb-2" />
            <p className="text-sm text-[#6B7280]">No invoices match your search or filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F9FAFB] text-xs font-semibold text-[#4B5563]">
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Date & Branch</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F5]">
                {filtered.map((s) => {
                  const hasCredit = s.tenders.some((t) => t.method === 'CREDIT');
                  const waHref = buildWhatsAppUrl(
                    s.customerPhone ?? '',
                    formatWhatsAppReceipt(s, db.settings),
                    db.settings.whatsappCountryCode || '94',
                  );
                  return (
                    <tr key={s.id} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-3">
                        <div className="font-numeric font-semibold text-[#111827]">{s.receiptNo}</div>
                        <div className="text-[11px] text-[#6B7280]">
                          {s.items.reduce((sum, i) => sum + i.qty, 0)} item(s) · {s.cashierName}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4B5563]">
                        <div className="font-numeric">{receiptTime(s)}</div>
                        <div className="text-[11px] text-[#6B7280]">{s.receipt?.branch.code ?? s.storeName ?? s.storeId ?? 'Unassigned'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium text-[#111827]">{s.customerName || 'Walk-in'}</div>
                        {s.customerPhone && (
                          <div className="text-[11px] font-numeric text-[#6B7280]">{s.customerPhone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4B5563]">
                        {s.tenders.map((t) => getTenderLabel(t.method)).join(' + ')}
                      </td>
                      <td className="px-4 py-3 text-right font-numeric font-bold text-[#111827] whitespace-nowrap">
                        <span className={s.status === 'VOIDED' ? 'line-through text-[#9CA3AF]' : ''}>
                          {formatMoney(s.grandTotalCents, s.receipt?.currencySymbol ?? sym)}
                        </span>
                        {s.status !== 'VOIDED' && s.items.some(i => i.returnedQty > 0) &&
                          <div className="text-xs text-teal-700">Net {formatMoney(report.byInvoice.get(s.id) ?? 0, sym)}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                        {s.status === 'VOIDED' ? (
                          <span className="text-[#DC2626]">Voided</span>
                        ) : s.status === 'EXCHANGED' ? (
                          <span className="text-[#0F766E]">Exchanged</span>
                        ) : s.status === 'PARTIALLY_RETURNED' ? (
                          <span className="text-[#B45309]">{s.items.every(i => i.qty === i.returnedQty) ? 'Fully returned' : 'Partly returned'}</span>
                        ) : hasCredit ? (
                          <span className="text-[#B45309]">Credit</span>
                        ) : (
                          <span className="text-[#15803D]">Completed</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingSale(s)}
                            className="min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium text-[#111827] hover:bg-[#F6F7F9]"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Reprint
                          </button>
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Resend ${s.receiptNo} on WhatsApp`}
                            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[#E2E6EC] bg-white text-[#15803D] hover:bg-[#ECFDF5]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {s.status !== 'VOIDED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setVoidingSale(s);
                                setVoidReason('');
                              }}
                              aria-label={`Void ${s.receiptNo}`}
                              className="min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-white text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              Void
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reprint / View Tax Invoice Modal */}
      {viewingSale && (
        <ReceiptModal
          sale={viewingSale}
          settings={db.settings}
          onClose={() => setViewingSale(null)}
        />
      )}

      {/* Void Confirmation Modal */}
      {voidingSale && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Void invoice"
        >
          <form
            onSubmit={handleConfirmVoid}
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#111827]">Void {voidingSale.receiptNo}</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Restores sold units to the branch stock ledger and reverses any customer credit owed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidingSale(null)}
                aria-label="Close void modal"
                className="p-1 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeOperator.role !== 'manager' && (
              <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[11px] text-[#92400E] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Manager PIN approval will be requested on the next step.
              </div>
            )}

            <div>
              <label htmlFor="void-reason-input" className="block font-medium text-[#4B5563] mb-1">
                Reason for Voiding
              </label>
              <input
                id="void-reason-input"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate billing, customer cancelled before pickup"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVoidingSale(null)}
                className="min-h-[38px] px-4 rounded-lg border border-[#E2E6EC] font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-5 rounded-lg bg-[#DC2626] text-white font-semibold hover:bg-[#B91C1C]"
              >
                {activeOperator.role === 'manager' ? 'Void Invoice' : 'Continue to PIN'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manager PIN Approval for Cashier Void */}
      {pendingPinVoid && (
        <ManagerPinModal
          title="Approve Invoice Void"
          description={`Enter a manager PIN to void ${pendingPinVoid.sale.receiptNo} (${formatMoney(pendingPinVoid.sale.grandTotalCents, sym)}).`}
          verifyPin={verifyManagerPin}
          onApproved={async () => {
            if (!await voidSale(pendingPinVoid.sale.id, pendingPinVoid.reason)) return;
            setPendingPinVoid(null);
            setVoidReason('');
          }}
          onClose={() => setPendingPinVoid(null)}
        />
      )}
    </div>
  );
};
