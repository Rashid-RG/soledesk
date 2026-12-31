import React, { useMemo, useState } from 'react';
import { Banknote, Calculator, Download, Lock, Printer, ShieldCheck } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import {
  LKR_DENOMINATIONS,
  expectedDrawer,
  formatMoney,
  getTenderLabel,
  parsePaymentCents,
} from '../domain/posMath';
import { buildAuditCsv, exportDay, buildSalesCsv, downloadCsv } from '../domain/csv';
import { financialReport, methods } from '../domain/finance';
import { ManagerPinModal } from '../components/ManagerPinModal';

type Report = ReturnType<typeof financialReport>;

type Statements = Record<string, string>;
function Reconciliation({ report, sym, title, statements, update }: {
  report: Report; sym: string; title: string; statements: Statements; update: (next: Statements) => void;
}) {
  const money = (n: number) => formatMoney(n, sym);
  const { tender, changes, byMethod, repayments, difference } = report;
  return (
    <section className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-3 md:col-span-2">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right font-numeric whitespace-nowrap">
          <thead className="text-gray-600"><tr>
            <th className="text-left">Method</th><th>Invoices</th><th>Adjustments</th>
            <th>Net sales</th><th>Repayments</th><th>Money in / out</th>
          </tr></thead>
          <tbody>{methods.map(m => {
            const internal = m === 'STORE_CREDIT' || m === 'CREDIT';
            return <tr key={m} className="border-b border-gray-100">
              <td className="py-2 text-left">{getTenderLabel(m)}</td>
              <td className="pl-3">{money(tender[m])}</td><td className="pl-3">{money(changes[m])}</td>
              <td className="pl-3 font-semibold">{money(byMethod[m])}</td>
              <td className="pl-3">{internal ? '—' : money(repayments[m])}</td>
              <td className="pl-3">{internal ? '—' : money(byMethod[m] + repayments[m])}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className={difference ? 'text-red-700' : 'text-teal-700'}>Sales less recorded settlements · {money(difference)}</p>
      <p className="text-xs text-gray-600">Compare recorded payments with your drawer and provider statements. Money in / out excludes float, drawer adjustments and provider fees.</p>
      <details className="text-sm no-print">
        <summary className="cursor-pointer font-medium text-teal-800">Compare provider statements</summary>
        <p className="my-2 text-xs text-gray-600">Enter totals before fees, including repayments and deducting refunds. Use a minus sign for net refunds. Drafts stay separate by branch or shift until you leave Reports.</p>
        {methods.filter(m => !['CREDIT','STORE_CREDIT','CASH'].includes(m)).map(m => {
          const raw = (statements[m] ?? '').trim();
          const statement = raw.startsWith('-') ? -parsePaymentCents(raw.slice(1)) : parsePaymentCents(raw);
          const variance = statement - byMethod[m] - repayments[m];
          return <label key={m} className="grid grid-cols-3 gap-2 items-center my-2 text-xs">
            {getTenderLabel(m)}
            <input aria-label={getTenderLabel(m) + ' statement total'} value={statements[m] ?? ''}
              onChange={e => update({...statements,[m]:e.target.value})}
              className="rounded border border-gray-300 px-2 py-2 min-w-0" placeholder="Statement total" />
            <span className={variance === 0 ? 'text-teal-700' : 'text-amber-800'}>
              {!raw ? 'Unchecked' : !Number.isSafeInteger(variance) ? 'Check amount' : variance === 0 ? 'Matched' : 'Difference ' + money(variance)}
            </span>
          </label>;
        })}
      </details>
      {report.issues.length > 0 && <div role="alert" className="text-amber-800 text-sm">
        Review {report.issues.length} issue(s) before using these totals.
        {report.issues.map(issue => <p key={issue}>{issue}</p>)}
      </div>}
    </section>
  );
}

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

  const [tab, setTab] = useState<'shift' | 'analytics' | 'audit'>('shift');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [unlockedForOpId, setUnlockedForOpId] = useState<string | null>(null);
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const isManagerView = activeOperator.role === 'manager' || unlockedForOpId === activeOperator.id;
  const [floatInput, setFloatInput] = useState('');
  const [opening, setOpening] = useState(false);
  const floatCents = parsePaymentCents(floatInput);
  const canOpen = licensing.status.allowShift && !opening && Number.isSafeInteger(floatCents);
  async function startShift() {
    if (!canOpen) return;
    setOpening(true);
    try {
      await openShift(floatCents);
      setFloatInput('');
    } catch {
      pushToast('Check the current shift before trying again.', 'error');
    } finally {
      setOpening(false);
    }
  }
  const [drafts, setDrafts] = useState<Record<string, Statements>>({});
  function comparison(key: string) {
    return {
      statements: drafts[key] ?? {},
      update: (next: Statements) => setDrafts(prev => ({...prev, [key]: next})),
    };
  }
  const [adjType, setAdjType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_OUT');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [closingCount, setClosingCount] = useState('');
  const [showDenomCounter, setShowDenomCounter] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<string, number>>({});

  const report = useMemo(() => financialReport(db, { branch: branchFilter }), [db, branchFilter]);
  const { net: totalRevenue, units: totalUnitsSold, topSizes } = report;
  const validSales = report.sales.filter(s => s.status !== 'VOIDED');
  const closed = db.shifts.filter(s => s.status === 'CLOSED' && (branchFilter === 'ALL' || s.storeId === branchFilter));
  const [reviewId, setReviewId] = useState('');
  const localDrawer = branchFilter === 'ALL' || branchFilter === activeStore.id;
  const visibleShift = localDrawer ? activeShift : undefined;
  const review = closed.find(s => s.id === reviewId) ?? visibleShift ?? closed[0];
  const shiftReport = useMemo(() => review ? financialReport(db, { shift: review.id }) : undefined, [review, db]);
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

  const clock = useMemo(() => {
    const format = (timeZone: string) => new Intl.DateTimeFormat('en-LK', {dateStyle: 'medium', timeStyle: 'short', timeZone});
    try { return format(db.settings.timezone); }
    catch { return format('Asia/Colombo'); }
  }, [db.settings.timezone]);
  const audit = tab === 'audit';
  const scope = branchFilter === 'ALL' ? 'All branches' : db.settings.stores.find(s => s.id === branchFilter)?.code;
  const handleExport = () => {
    if (!isManagerView) return;
    const day = exportDay(db.settings.timezone);
    if (audit) {
      downloadCsv(`soledesk-audit-all-${day}.csv`, buildAuditCsv(db.auditLogs));
      pushToast('Exported audit activity for all branches', 'ok');
      return;
    }
    downloadCsv(
      `soledesk-sales-${branchFilter.toLowerCase()}-${day}.csv`,
      buildSalesCsv(report.sales, db.settings, report),
    );
    pushToast('Exported sales, returns and repayments', 'ok');
  };

  return (
    <div className="counter-report p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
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
          {!audit && <select
            value={branchFilter}
            onChange={(e) => {
              setBranchFilter(e.target.value);
              setReviewId('');
              setFloatInput('');
            }}
            aria-label="Filter report by branch"
            className="min-h-[42px] px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-white text-[#111827]"
          >
            <option value="ALL">All Branches</option>
            {db.settings.stores.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.city || b.name}
              </option>
            ))}
          </select>}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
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
              onClick={handleExport}
              className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
            >
              <Download className="w-4 h-4" />
              {audit ? 'Export audit CSV' : 'Export sales CSV'}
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

      <div className="text-sm font-medium text-slate-700">
        <p>{db.settings.shopName} · {audit ? 'Audit Log · All branches' : 'Sales · ' + scope} · All recorded dates</p>
        <p className="text-xs">Report view · {clock.format(new Date())} · {clock.resolvedOptions().timeZone}</p>
      </div>
      {!audit && <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Net Sales', value: isManagerView ? formatMoney(totalRevenue, sym) : 'Manager Only' },
          { label: 'Invoices Completed', value: String(validSales.length) },
          { label: 'Net Units Sold', value: String(totalUnitsSold) },
          { label: 'Net VAT', value: !isManagerView ? 'Manager Only' : report.tax === null ? 'Review' : formatMoney(report.tax, sym) },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-[#E2E6EC] rounded-xl px-5 py-4">
            <div className="text-xs text-[#6B7280]">{k.label}</div>
            <div className="text-lg font-bold font-numeric text-[#111827] mt-1">{k.value}</div>
          </div>
        ))}
      </div>}

      {tab === 'shift' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Active Shift Control */}
          <div className="bg-white border border-[#E2E6EC] rounded-xl p-4 sm:p-6 space-y-5 min-w-0">
            <p className="text-sm font-semibold">Drawer · {activeStore.code} · {activeStore.registerId}</p>
            {!localDrawer ? <p className="text-sm text-slate-600">
              Viewing another branch. Select {activeStore.code} or All Branches to manage this drawer.
            </p> : !activeShift ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5">
                  <Banknote className="w-5 h-5 text-[#6B7280]" />
                  <h2 className="text-base font-semibold text-[#111827]">No Open Register Shift</h2>
                </div>
                <p className="text-xs text-[#6B7280]">
                  {licensing.status.allowShift ? 'Count the drawer. Enter 0 only if it is empty.' :
                    licensing.status.message}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    inputMode="decimal" placeholder="Counted cash" disabled={opening}
                    value={floatInput}
                    onChange={(e) => setFloatInput(e.target.value)}
                    aria-label="Opening float"
                    className="min-w-0 w-full flex-1 min-h-[42px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                  <button
                    type="button"
                    disabled={!canOpen}
                    onClick={startShift}
                    className="min-h-[42px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold disabled:opacity-50"
                  >
                    Open Shift
                  </button>
                </div>
                <p role="status" className="text-sm">{Number.isSafeInteger(floatCents)
                  ? 'Opening cash · ' + formatMoney(floatCents, sym)
                  : floatInput && 'Enter a valid count with up to two decimal places.'}</p>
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
                      {clock.format(new Date(activeShift.openedAt))}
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
          <div className="min-w-0 space-y-5">
            {isManagerView && shiftReport && review && <>
              <div className="flex flex-wrap gap-2 items-center">
                <select className="max-w-full text-sm border rounded p-2 bg-white" aria-label="Review shift payments"
                  value={review.id} onChange={e => setReviewId(e.target.value)}>
                  {visibleShift && <option value={visibleShift.id}>Open shift · {visibleShift.storeName}</option>}
                  {closed.map(s => <option key={s.id} value={s.id}>
                    {s.storeName} · {s.operatorName} · {clock.format(new Date(s.openedAt))}
                  </option>)}
                </select>
                <button type="button" className="no-print text-sm text-teal-800 font-semibold"
                  onClick={() => downloadCsv('soledesk-shift-' + review.id + '.csv',buildSalesCsv(shiftReport.sales,db.settings,shiftReport))}>
                  Export shift CSV
                </button>
              </div>
              <Reconciliation {...comparison("shift-" + review.id)} key={review.id} report={shiftReport} sym={sym}
                title={review.status === 'OPEN' ? 'Open shift payments' : 'Closed shift payments'} />
            </>}

            {closed.length > 0 && (
              <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-semibold text-[#111827]">Recent Closed Z-Reports</h2>
                <div className="divide-y divide-[#F1F3F5] text-xs">
                  {closed
                    .slice(0, 5)
                    .map((s) => (
                      <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#111827]">{s.operatorName}</div>
                          <div className="text-[#6B7280] font-numeric">
                            {s.closedAt ? clock.format(new Date(s.closedAt)) : ''}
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
                            {s.expectedCashCents !== expectedDrawer(s, db) && (
                              <p className="text-amber-700">Review drawer · rebuilt {formatMoney(expectedDrawer(s, db), sym)}</p>
                            )}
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

          <section className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
            <h2 className="font-semibold">Sales after returns</h2>
            {([
              ['Original sales after discounts', report.gross],
              ['Returns', -report.returned],
              ['Replacements', report.replaced],
              ['Net sales including VAT', report.net],
              ['Net VAT', report.tax],
              ['Net sales excluding VAT', report.tax === null ? null : report.net - report.tax],
              ['Estimated SSCL', report.levy],
              ['Gross profit excluding VAT', report.profit],
            ] as const).map(([label,amount]) => (
              <div key={label} className="flex justify-between gap-2 text-sm">
                <span>{label}</span><strong>{amount === null ? 'Unavailable' : formatMoney(amount, sym)}</strong>
              </div>
            ))}
            {report.profit === null && <p className="text-xs text-gray-600">Profit needs complete historical costs and tax details.</p>}
          </section>
          <Reconciliation {...comparison("branch-" + branchFilter)} key={branchFilter} report={report} sym={sym} title="Payment reconciliation" />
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
        <div role="region" aria-label="Audit activity" tabIndex={0}
          className="bg-white border border-[#E2E6EC] rounded-xl max-w-full overflow-x-auto print:overflow-visible">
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
                    {Number.isFinite(Date.parse(log.createdAt)) ? clock.format(new Date(log.createdAt)) : 'Unknown time'}
                  </td>
                  <td className="px-5 py-3 font-medium text-[#111827]">
                    {log.operatorName} ({log.role})
                  </td>
                  <td className="px-5 py-3 font-numeric text-[#0F766E]">{log.action}</td>
                  <td className="px-5 py-3 min-w-48 wrap-anywhere text-[#4B5563]">{log.detail}</td>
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
