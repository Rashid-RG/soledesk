import React, { useMemo, useState } from 'react';
import { Banknote, Calculator, Download, Lock, Printer, ShieldCheck } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import {
  LKR_DENOMINATIONS,
  computeEffectiveSsclCents,
  expectedDrawer,
  formatMoney,
  getTenderLabel,
  parsePaymentCents,
} from '../domain/posMath';
import { buildSalesCsv, downloadCsv } from '../domain/csv';
import type { TenderMethod } from '../types/pos';
import { ManagerPinModal } from '../components/ManagerPinModal';

const ALL_TENDERS: TenderMethod[] = [
  'CASH',
  'CARD',
  'QR',
  'KOKO',
  'MINTPAY',
  'BANK_TRANSFER',
  'CREDIT',
  'STORE_CREDIT',
];

export const ReportsPage: React.FC = () => {
  const {
    db,
    activeOperator,
    activeShift,
    licensing,
    activeStore,
    openShift,
    addCashAdjustment,
    closeShift,
    verifyManagerPin,
    pushToast,
  } = usePOS();
  const sym = db.settings.currencySymbol;
  const taxLabel = db.settings.taxLabel || 'VAT';

  const [tab, setTab] = useState<'shift' | 'analytics' | 'audit'>('shift');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [unlockedForOpId, setUnlockedForOpId] = useState<string | null>(null);
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const isManagerView = activeOperator.role === 'manager' || unlockedForOpId === activeOperator.id;
  const [floatInput, setFloatInput] = useState(
    db.settings.currencyCode === 'LKR' ? '25000.00' : '250.00',
  );
  const [adjType, setAdjType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_OUT');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [closingCount, setClosingCount] = useState('');
  const [showDenomCounter, setShowDenomCounter] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<string, number>>({});

  const validSales = useMemo(
    () =>
      db.sales.filter(
        (s) =>
          s.status !== 'VOIDED' &&
          (branchFilter === 'ALL' || !s.storeId || s.storeId === branchFilter),
      ),
    [db.sales, branchFilter],
  );
  const totalRevenue = validSales.reduce((s, x) => s + x.grandTotalCents, 0);
  const totalTax = validSales.reduce((s, x) => s + x.taxCents, 0);
  const totalNetExclTax = Math.max(0, totalRevenue - totalTax);
  const estSscl = computeEffectiveSsclCents(
    totalNetExclTax,
    db.settings.ssclEnabled,
    db.settings.ssclRateBps,
  );
  const totalUnitsSold = validSales.reduce(
    (s, x) => s + x.items.reduce((p, i) => p + i.qty, 0),
    0,
  );

  const byMethod = useMemo(() => {
    const map: Record<TenderMethod, number> = {
      CASH: 0,
      CARD: 0,
      QR: 0,
      KOKO: 0,
      MINTPAY: 0,
      BANK_TRANSFER: 0,
      CREDIT: 0,
      STORE_CREDIT: 0,
    };
    validSales.forEach((s) =>
      s.tenders.forEach((t) => {
        map[t.method] = (map[t.method] ?? 0) + t.amountCents;
      }),
    );
    return map;
  }, [validSales]);

  const topSizes = useMemo(() => {
    const counts = new Map<string, number>();
    validSales.forEach((s) =>
      s.items.forEach((it) => {
        const key = it.euSize > 0 ? `EU ${it.euSize}` : `${it.sizeLabel || 'One Size'} (Non-Footwear)`;
        counts.set(key, (counts.get(key) ?? 0) + it.qty);
      }),
    );
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [validSales]);

  const expectedCash = useMemo(() => activeShift ? expectedDrawer(activeShift, db) : 0, [activeShift, db]);

  const handleCashAdj = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = parsePaymentCents(adjAmount);
    if (!Number.isSafeInteger(cents) || cents <= 0 || !adjReason.trim()) {
      pushToast('Enter a positive cash amount and a reason.', 'warn');
      return;
    }
    if (!await addCashAdjustment(adjType, cents, adjReason.trim())) return;
    setAdjAmount('');
    setAdjReason('');
  };

  const denomTotalCents = useMemo(
    () =>
      LKR_DENOMINATIONS.reduce(
        (sum, d) => sum + (Math.max(0, denomCounts[d.key] ?? 0) * d.valueCents),
        0,
      ),
    [denomCounts],
  );

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const counted = showDenomCounter ? denomTotalCents : parsePaymentCents(closingCount);
    const savedDenoms: Record<string, number> = {};
    if (showDenomCounter) {
      LKR_DENOMINATIONS.forEach((d) => {
        if ((denomCounts[d.key] ?? 0) > 0) savedDenoms[d.key] = denomCounts[d.key];
      });
    }
    if (!await closeShift(counted, savedDenoms)) return;
    setClosingCount('');
    setDenomCounts({});
  };

  const handleExportSalesCsv = () => {
    downloadCsv(
      `soledesk-sales-${branchFilter.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`,
      buildSalesCsv(validSales, db.settings),
    );
    pushToast('Exported IRD-friendly sales & VAT schedule CSV', 'ok');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Shift, Z-Report & Analytics
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Reconcile cash drawers, inspect sales by payment method and size curve, and audit operator actions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            aria-label="Filter report by branch"
            className="min-h-[42px] px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-white text-[#111827]"
          >
            <option value="ALL">All Branches</option>
            {db.settings.stores.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.city}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
            {[
              { id: 'shift' as const, label: 'Cash Shift & Z-Report' },
              { id: 'analytics' as const, label: 'Sales Analytics' },
              { id: 'audit' as const, label: `Audit Log (${db.auditLogs.length})` },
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
          {isManagerView && (
            <button
              type="button"
              onClick={handleExportSalesCsv}
              className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[42px] px-4 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
          >
            <Printer className="w-4 h-4" />
            Print Report
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Net Sales', value: isManagerView ? formatMoney(totalRevenue, sym) : 'Manager Only' },
          { label: 'Invoices Completed', value: String(validSales.length) },
          { label: 'Units Sold', value: String(totalUnitsSold) },
          {
            label: db.settings.ssclEnabled
              ? `${taxLabel} + Est. SSCL`
              : `${taxLabel} Collected`,
            value: isManagerView
              ? db.settings.ssclEnabled
                ? `${formatMoney(totalTax, sym)} / ${formatMoney(estSscl, sym)}`
                : formatMoney(totalTax, sym)
              : 'Manager Only',
          },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-[#E2E6EC] rounded-xl px-5 py-4">
            <div className="text-xs text-[#6B7280]">{k.label}</div>
            <div className="text-lg font-bold font-numeric text-[#111827] mt-1">{k.value}</div>
          </div>
        ))}
      </div>

      {tab === 'shift' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Active Shift Control */}
          <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-5">
            {!activeShift ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5">
                  <Banknote className="w-5 h-5 text-[#6B7280]" />
                  <h2 className="text-base font-semibold text-[#111827]">No Open Register Shift</h2>
                </div>
                <p className="text-xs text-[#6B7280]">
                  {licensing.status.allowShift ? 'Enter starting cash drawer float to open a new register session.' :
                    licensing.status.message}
                </p>
                <div className="flex items-center gap-2">
                  <input
                    value={floatInput}
                    onChange={(e) => setFloatInput(e.target.value)}
                    aria-label="Opening float"
                    className="flex-1 min-h-[42px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                  <button
                    type="button"
                    disabled={!licensing.status.allowShift}
                    onClick={() => openShift(parsePaymentCents(floatInput))}
                    className="min-h-[42px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold"
                  >
                    Open Shift
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-[#111827]">
                      Active Shift · {activeStore.code}
                    </h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Opened by {activeShift.operatorName} ·{' '}
                      {new Date(activeShift.openedAt).toLocaleString()}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[#15803D]">OPEN</span>
                </div>

                <div className="grid grid-cols-2 gap-4 bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg p-4">
                  <div>
                    <div className="text-xs text-[#6B7280]">Opening Float</div>
                    <div className="text-lg font-bold font-numeric text-[#111827] mt-0.5">
                      {formatMoney(activeShift.openingFloatCents, sym)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#6B7280]">Expected Drawer Cash</div>
                    <div className="text-lg font-bold font-numeric text-[#0F766E] mt-0.5">
                      {formatMoney(expectedCash, sym)}
                    </div>
                  </div>
                </div>

                {/* Cash In / Out */}
                <form onSubmit={handleCashAdj} className="space-y-2.5 pt-2 border-t border-[#F1F3F5]">
                  <div className="text-xs font-semibold text-[#4B5563]">Record Cash-In / Safe Drop</div>
                  <div className="grid grid-cols-[120px_120px_1fr_auto] gap-2">
                    <select
                      value={adjType}
                      onChange={(e) => setAdjType(e.target.value as 'CASH_IN' | 'CASH_OUT')}
                      aria-label="Adjustment type"
                      className="min-h-[38px] px-2 text-xs rounded-lg border border-[#E2E6EC] bg-white"
                    >
                      <option value="CASH_OUT">Cash Out</option>
                      <option value="CASH_IN">Cash In</option>
                    </select>
                    <input
                      value={adjAmount}
                      onChange={(e) => setAdjAmount(e.target.value)}
                      placeholder="Amount"
                      className="min-h-[38px] px-2.5 text-xs font-numeric rounded-lg border border-[#E2E6EC]"
                    />
                    <input
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="Reason (e.g. Safe drop)"
                      className="min-h-[38px] px-2.5 text-xs rounded-lg border border-[#E2E6EC]"
                    />
                    <button
                      type="submit"
                      className="min-h-[38px] px-3 rounded-lg bg-[#111827] text-white text-xs font-medium"
                    >
                      Log
                    </button>
                  </div>
                </form>

                {/* Close Shift + Sri Lanka Denomination Counter */}
                <form onSubmit={handleCloseShift} className="space-y-3 pt-3 border-t border-[#F1F3F5]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#4B5563]">
                      Close Shift & Generate Z-Report
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDenomCounter((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] hover:underline"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      {showDenomCounter ? 'Enter Total Directly' : 'Count LKR Notes & Coins'}
                    </button>
                  </div>

                  {showDenomCounter && (
                    <div className="rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] p-3 space-y-2.5">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                        {LKR_DENOMINATIONS.map((d) => (
                          <div
                            key={d.key}
                            className="flex items-center justify-between gap-2 bg-white border border-[#E2E6EC] rounded-md px-2 py-1.5"
                          >
                            <span className="font-numeric text-[#4B5563] whitespace-nowrap">
                              {d.label}
                            </span>
                            <input
                              type="number"
                              min={0}
                              value={denomCounts[d.key] ?? ''}
                              placeholder="0"
                              aria-label={`${d.label} count`}
                              onChange={(e) =>
                                setDenomCounts((prev) => ({
                                  ...prev,
                                  [d.key]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                                }))
                              }
                              className="w-12 text-right font-numeric font-semibold text-[#111827] bg-transparent focus:outline-none"
                            />
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E2E6EC]">
                        <span className="font-medium text-[#4B5563]">
                          Counted Total:{' '}
                          <strong className="font-numeric text-[#111827]">
                            {formatMoney(denomTotalCents, sym)}
                          </strong>
                        </span>
                        <span
                          className={`font-numeric font-semibold ${
                            denomTotalCents - expectedCash === 0
                              ? 'text-[#15803D]'
                              : 'text-[#DC2626]'
                          }`}
                        >
                          Variance: {formatMoney(denomTotalCents - expectedCash, sym)}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    {!showDenomCounter && (
                      <input
                        required
                        value={closingCount}
                        onChange={(e) => setClosingCount(e.target.value)}
                        placeholder={`Counted cash (${(expectedCash / 100).toFixed(2)})`}
                        className="flex-1 min-h-[42px] px-3 font-numeric text-sm rounded-lg border border-[#E2E6EC]"
                      />
                    )}
                    <button
                      type="submit"
                      className={`min-h-[42px] px-5 rounded-lg bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] ${
                        showDenomCounter ? 'w-full' : ''
                      }`}
                    >
                      Close Register{showDenomCounter ? ` · ${formatMoney(denomTotalCents, sym)}` : ''}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>

          {/* Payment Tender Breakdown & Closed Shifts */}
          <div className="space-y-5">
            <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
              <h2 className="text-base font-semibold text-[#111827]">Tender Breakdown</h2>
              <div className="divide-y divide-[#F1F3F5] text-sm">
                {ALL_TENDERS.map((m) => (
                  <div key={m} className="py-2 flex items-center justify-between">
                    <span className="text-[#4B5563]">{getTenderLabel(m)}</span>
                    <span className="font-numeric font-bold text-[#111827]">
                      {formatMoney(byMethod[m] ?? 0, sym)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {db.shifts.some((s) => s.status === 'CLOSED') && (
              <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-semibold text-[#111827]">Recent Closed Z-Reports</h2>
                <div className="divide-y divide-[#F1F3F5] text-xs">
                  {db.shifts
                    .filter((s) => s.status === 'CLOSED')
                    .slice(0, 5)
                    .map((s) => (
                      <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#111827]">{s.operatorName}</div>
                          <div className="text-[#6B7280] font-numeric">
                            {s.closedAt ? new Date(s.closedAt).toLocaleString() : ''}
                          </div>
                        </div>
                        <div className="text-right font-numeric">
                          <div className="font-bold text-[#111827]">
                            {formatMoney(s.closingCountedCents ?? 0, sym)}
                          </div>
                          <div
                            className={
                              (s.varianceCents ?? 0) === 0
                                ? 'text-[#15803D]'
                                : 'text-[#DC2626]'
                            }
                          >
                            Var: {formatMoney(s.varianceCents ?? 0, sym)}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'analytics' && !isManagerView && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F766E] flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-base font-bold text-[#111827]">Manager Access Required</h2>
          <p className="text-xs text-[#6B7280] max-w-md mx-auto">
            Revenue totals, tax liabilities, and profit analytics are restricted to store managers.
          </p>
          <button
            type="button"
            onClick={() => setShowPinPrompt(true)}
            className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0D645E]"
          >
            <ShieldCheck className="w-4 h-4" />
            Unlock with Manager PIN
          </button>
        </div>
      )}

      {tab === 'analytics' && isManagerView && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#111827]">Top Selling Sizes & Variants</h2>
            {topSizes.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No sales recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {topSizes.map(([label, count]) => {
                  const max = topSizes[0][1];
                  return (
                    <div key={label} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-numeric font-semibold text-[#111827]">{label}</span>
                        <span className="font-numeric text-[#4B5563]">{count} unit(s)</span>
                      </div>
                      <div className="h-2.5 bg-[#EEF1F5] rounded overflow-hidden">
                        <div
                          className="h-full bg-[#0F766E] rounded"
                          style={{ width: `${Math.round((count / Math.max(1, max)) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#111827]">Sales by Tender Method</h2>
            <div className="space-y-3">
              {ALL_TENDERS.map((m) => {
                const val = byMethod[m] ?? 0;
                const pct = totalRevenue > 0 ? Math.round((val / totalRevenue) * 100) : 0;
                return (
                  <div key={m} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-[#111827]">{getTenderLabel(m)}</span>
                      <span className="font-numeric text-[#4B5563]">
                        {formatMoney(val, sym)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 bg-[#EEF1F5] rounded overflow-hidden">
                      <div className="h-full bg-[#111827] rounded" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && !isManagerView && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F766E] flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-base font-bold text-[#111827]">Manager Access Required</h2>
          <p className="text-xs text-[#6B7280] max-w-md mx-auto">
            Operator audit logs contain voids, stock edits, and PIN approvals and are restricted to managers.
          </p>
          <button
            type="button"
            onClick={() => setShowPinPrompt(true)}
            className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0D645E]"
          >
            <ShieldCheck className="w-4 h-4" />
            Unlock with Manager PIN
          </button>
        </div>
      )}

      {tab === 'audit' && isManagerView && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F6F7F9] border-b border-[#E2E6EC] text-[#4B5563] font-semibold">
                <th className="px-5 py-3">Time</th>
                <th className="px-5 py-3">Operator</th>
                <th className="px-5 py-3">Action</th>
                <th className="px-5 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {db.auditLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-numeric text-[#6B7280] whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="px-5 py-3 font-medium text-[#111827]">
                    {log.operatorName} ({log.role})
                  </td>
                  <td className="px-5 py-3 font-numeric text-[#0F766E]">{log.action}</td>
                  <td className="px-5 py-3 text-[#4B5563]">{log.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showPinPrompt && (
        <ManagerPinModal
          title="Unlock Manager Reports"
          description="Enter a manager PIN to view revenue, VAT/SSCL, and analytics."
          verifyPin={verifyManagerPin}
          onApproved={() => {
            setShowPinPrompt(false);
            setUnlockedForOpId(activeOperator.id);
          }}
          onClose={() => setShowPinPrompt(false)}
        />
      )}
    </div>
  );
};
