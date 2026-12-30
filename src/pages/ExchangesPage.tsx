import { WarrantyPanel } from '../components/CustomerCare';
import { openClaims } from '../domain/customers';
import { receiptTime, receiptStatus } from '../domain/receipt';
import { creditOffset, paidBy, replacementPrice, settlementAmount } from '../domain/finance';
import { hasMerchant } from '../domain/lankaQr';
import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Receipt, Search, Ticket } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type {
  ExchangeReplacementLine,
  ExchangeReturnLine,
  ReturnReason,
  Sale,
  ShoeStyle,
  TenderMethod,
} from '../types/pos';
import {
  calculateExchangeSettlement,
  formatMoney,
  formatVariantBadge,
  getTenderLabel,
  refundForUnit,
} from '../domain/posMath';
import { SizeMatrixModal } from '../components/SizeMatrixModal';
import { ReceiptModal } from '../components/ReceiptModal';

const RETURN_REASONS: ReturnReason[] = [
  'Wrong Size',
  'Defective',
  'Changed Mind',
  'Unworn Gift',
  'Comfort Issue',
];

export const ExchangesPage: React.FC<{initialSale?: string}> = ({initialSale}) => {
  const { db, processExchange, voidSale, verifyManagerPin, activeOperator, pushToast } = usePOS();
  const sym = db.settings.currencySymbol;
  const scale = db.settings.primarySizeScale;

  const [tab, setTab] = useState<'swap' | 'credits' | 'history'>('swap');
  const [receiptQuery, setReceiptQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(initialSale ?? db.sales[0]?.id ?? null);
  const selectedSale = useMemo(
    () => (selectedSaleId ? db.sales.find((s) => s.id === selectedSaleId) ?? null : null),
    [db.sales, selectedSaleId],
  );
  const elsewhere = db.settings.network && selectedSale?.storeId!==db.settings.activeStoreId;
  const setSelectedSale = (sale: Sale | null) => setSelectedSaleId(sale?.id ?? null);
  const [returnSelection, setReturnSelection] = useState<
    Record<string, { selected: boolean; reason: ReturnReason; restock: boolean }>
  >({});
  const [replacements, setReplacements] = useState<ExchangeReplacementLine[]>([]);
  const [matrixStyle, setMatrixStyle] = useState<ShoeStyle | null>(null);
  const [issueCredit, setIssueCredit] = useState(true);
  const [settlementMethod, setSettlementMethod] = useState<TenderMethod>('CARD');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [viewingReceipt, setViewingReceipt] = useState<Sale | null>(null);
  const [voidPin, setVoidPin] = useState('');
  const [showVoidBox, setShowVoidBox] = useState(false);

  const [claimsOnly, setClaimsOnly] = useState(false);
  const pendingClaims = useMemo(() => new Set(openClaims(db).map(w => w.saleId)), [db]);
  const matchingSales = useMemo(() => {
    const q = receiptQuery.trim().toLowerCase();
    return db.sales.filter((s) => {
      if (claimsOnly && !pendingClaims.has(s.id)) return false;
      if (branchFilter !== 'ALL' && s.storeId !== branchFilter) return false;
      if (!q) return true;
      return (
        s.receiptNo.toLowerCase().includes(q) ||
        (s.customerName ?? '').toLowerCase().includes(q) ||
        (s.customerPhone ?? '').toLowerCase().includes(q)
      );
    });
  }, [db.sales, receiptQuery, branchFilter, claimsOnly, pendingClaims]);

  const returnedLines: ExchangeReturnLine[] = useMemo(() => {
    if (!selectedSale) return [];
    return selectedSale.items
      .filter((it) => returnSelection[it.variantId]?.selected && it.qty - (it.returnedQty ?? 0) > 0)
      .map((it) => {
        const cfg = returnSelection[it.variantId];
        const perUnitNet = refundForUnit(it.lineTotalCents, it.qty, it.returnedQty ?? 0);
        return {
          variantId: it.variantId,
          styleName: it.styleName,
          colorway: it.colorway,
          euSize: it.euSize,
          ...(it.sizeLabel ? { sizeLabel: it.sizeLabel } : {}),
          width: it.width,
          sku: it.sku,
          qty: 1,
          unitIndex: it.returnedQty ?? 0,
          refundUnitCents: perUnitNet,
          reason: cfg.reason,
          restock: cfg.restock,
        };
      });
  }, [selectedSale, returnSelection]);

  const returnTotal = returnedLines.reduce((s, l) => s + l.refundUnitCents * l.qty, 0);
  const replacementTotal = replacements.reduce((s, l) => s + (l.lineTotalCents ?? 0), 0);
  const creditOffsetCents = selectedSale ? creditOffset(db, selectedSale, replacementTotal - returnTotal) : 0;
  const settlement = calculateExchangeSettlement(returnTotal - creditOffsetCents, replacementTotal);

  const handleCompleteExchange = async () => {
    if (!selectedSale || returnedLines.length === 0) return;
    const saved = await processExchange({
      originalSaleId: selectedSale.id,
      creditOffsetCents,
      returnedLines,
      replacementLines: replacements,
      settlementMethod: settlement.direction === 'EVEN' ? undefined : settlementMethod,
      settlementReference: reference,
      issueStoreCredit: issueCredit && settlement.direction === 'CREDIT_OR_REFUND',
      note,
    });
    if (!saved) return;
    setReturnSelection({});
    setReplacements([]);
    setReference('');
    setNote('');
  };

  const handleVoidSale = async () => {
    if (!selectedSale) return;
    if (activeOperator.role !== 'manager') {
      try {
        await verifyManagerPin(voidPin);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Check the manager PIN.', 'error');
        return;
      } finally {
        setVoidPin('');
      }
    }
    if (!await voidSale(selectedSale.id, note || 'Customer cancelled')) return;
    setShowVoidBox(false);
    setVoidPin('');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Exchanges & Store Credit
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Swap shoe sizes atomically, quarantine damaged returns, and manage credit vouchers.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
          {[
            { id: 'swap' as const, label: 'Size Swap / Return' },
            { id: 'credits' as const, label: `Store Credit (${db.storeCredits.length})` },
            { id: 'history' as const, label: `History (${db.exchanges.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[38px] px-3.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#0F766E] text-white'
                  : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F6F7F9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'swap' && (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          {/* Receipt Finder */}
          <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
            <div className="p-4 border-b border-[#E2E6EC] space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={receiptQuery}
                  onChange={(e) => setReceiptQuery(e.target.value)}
                  placeholder="Receipt # or customer phone…"
                  aria-label="Search receipts"
                  className="w-full min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
                />
              </div>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                aria-label="Filter receipts by branch"
                className="w-full min-h-[36px] px-2.5 text-xs rounded-lg border border-[#E2E6EC] bg-white text-[#4B5563]"
              >
                <option value="ALL">All Branches</option>
                {db.settings.stores.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
              {(pendingClaims.size > 0 || claimsOnly) && <button aria-pressed={claimsOnly}
                className="rounded-lg bg-teal-50 text-teal-900 text-xs p-2 font-semibold"
                onClick={() => setClaimsOnly(!claimsOnly)}>
                {claimsOnly ? 'Show all receipts' : 'Open warranties · ' + pendingClaims.size}
              </button>}
            </div>
            <div className="max-h-[520px] overflow-y-auto divide-y divide-[#F1F3F5]">
              {matchingSales.map((s) => {
                const active = selectedSale?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedSale(s);
                      setReference('');
                      setNote('');
                      setReturnSelection({});
                      setReplacements([]);
                    }}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      active ? 'bg-[#ECFDF5]' : 'hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold font-numeric text-[#111827]">
                        {s.receiptNo}
                      </span>
                      <span className="text-sm font-bold font-numeric text-[#111827]">
                        {formatMoney(s.grandTotalCents, sym)}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B7280] mt-1 flex items-center justify-between">
                      <span>{s.customerName ?? 'Walk-in'}</span>
                      <span
                        className={`font-medium ${
                          s.status === 'VOIDED'
                            ? 'text-[#DC2626]'
                            : s.status === 'COMPLETED'
                              ? 'text-[#15803D]'
                              : 'text-[#B45309]'
                        }`}
                      >
                        {receiptStatus(s)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Exchange Workbench */}
          {!selectedSale ? (
            <div className="bg-white border border-[#E2E6EC] rounded-xl p-12 text-center">
              <Receipt className="w-10 h-10 text-[#CBD5E1] mx-auto mb-3" />
              <p className="text-sm font-medium text-[#111827]">Select a receipt to start an exchange</p>
            </div>
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#111827] font-numeric">
                    {selectedSale.receiptNo}
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    {selectedSale.customerName ?? 'Walk-in'} ·{' '}
                    {receiptTime(selectedSale)} · Cashier:{' '}
                    {selectedSale.cashierName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingReceipt(selectedSale)}
                    className="min-h-[38px] px-3 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
                  >
                    View Receipt
                  </button>
                  {!elsewhere && selectedSale.status !== 'VOIDED' && (
                    <button
                      type="button"
                      onClick={() => { setVoidPin(''); setShowVoidBox(v => !v); }}
                      className="min-h-[38px] px-3 rounded-lg border border-[#FECACA] text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
                    >
                      Void Sale
                    </button>
                  )}
                </div>
              </div>

              {!elsewhere && showVoidBox && (
                <div className="px-6 py-3 bg-[#FEF2F2] border-b border-[#FECACA] flex flex-wrap items-center gap-2">
                  {activeOperator.role !== 'manager' && (
                    <input
                      type="password"
                      inputMode="numeric" maxLength={8} autoComplete="off"
                      value={voidPin}
                      onChange={(e) => setVoidPin(e.target.value)}
                      placeholder="Manager PIN"
                      className="min-h-[36px] w-32 px-2.5 text-xs rounded border border-[#FECACA] bg-white"
                    />
                  )}
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Reason for voiding receipt…"
                    className="flex-1 min-w-[180px] min-h-[36px] px-2.5 text-xs rounded border border-[#FECACA] bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleVoidSale}
                    className="min-h-[36px] px-3.5 rounded bg-[#DC2626] text-white text-xs font-semibold"
                  >
                    Confirm Void
                  </button>
                </div>
              )}

              {elsewhere ? <p className="p-6 text-sm text-slate-700">
                Process returns and warranty claims at {selectedSale.storeName || 'the original branch'}.
              </p> : <div className="p-6 space-y-6">
                <WarrantyPanel key={selectedSale.id} sale={selectedSale}/>
                {/* Step 1: Select Return Pairs */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#111827]">
                    1. Select item(s) being returned
                  </h3>
                  <div className="divide-y divide-[#F1F3F5] border border-[#E2E6EC] rounded-lg">
                    {selectedSale.items.map((item) => {
                      const eligible = item.qty - (item.returnedQty ?? 0) > 0 && selectedSale.status !== 'VOIDED';
                      const sel = returnSelection[item.variantId] ?? {
                        selected: false,
                        reason: 'Wrong Size' as ReturnReason,
                        restock: true,
                      };
                      const styleObj = db.styles.find((s) => s.id === item.styleId);
                      return (
                        <div key={item.variantId} className="p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="flex items-center gap-3 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!eligible}
                                checked={sel.selected}
                                onChange={(e) =>
                                  setReturnSelection((prev) => ({
                                    ...prev,
                                    [item.variantId]: { ...sel, selected: e.target.checked },
                                  }))
                                }
                                className="w-4 h-4 accent-[#0F766E]"
                              />
                              <div>
                                <div className="text-sm font-semibold text-[#111827]">
                                  {item.styleName}
                                </div>
                                <div className="text-xs text-[#6B7280] font-numeric">
                                  {item.colorway} ·{' '}
                                  {formatVariantBadge(
                                    item.euSize,
                                    item.width,
                                    scale,
                                    item.sizeLabel,
                                    item.productType,
                                  )}{' '}
                                  · {item.sku} · {item.qty - (item.returnedQty ?? 0)} remaining
                                </div>
                              </div>
                            </label>

                            <div className="flex items-center gap-3">
                              {styleObj?.active && sel.selected && (
                                <button
                                  type="button"
                                  onClick={() => setMatrixStyle(styleObj)}
                                  className="min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#ECFDF5] text-[#0F766E] text-xs font-semibold hover:bg-[#D1FAE5]"
                                >
                                  <ArrowLeftRight className="w-3.5 h-3.5" />
                                  Pick Swap Size
                                </button>
                              )}
                              <span className="text-sm font-bold font-numeric text-[#111827]">
                                {eligible ? formatMoney(refundForUnit(item.lineTotalCents, item.qty, item.returnedQty ?? 0), sym) : '—'}
                              </span>
                            </div>
                          </div>

                          {sel.selected && (
                            <div className="pl-7 flex flex-wrap items-center gap-3 text-xs">
                              <select
                                value={sel.reason}
                                onChange={(e) =>
                                  setReturnSelection((prev) => ({
                                    ...prev,
                                    [item.variantId]: {
                                      ...sel,
                                      reason: e.target.value as ReturnReason,
                                    },
                                  }))
                                }
                                aria-label="Return reason"
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
                              >
                                {RETURN_REASONS.map((r) => (
                                  <option key={r} value={r}>
                                    {r}
                                  </option>
                                ))}
                              </select>
                              <label className="inline-flex items-center gap-2 text-[#4B5563] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={sel.restock}
                                  onChange={(e) =>
                                    setReturnSelection((prev) => ({
                                      ...prev,
                                      [item.variantId]: { ...sel, restock: e.target.checked },
                                    }))
                                  }
                                  className="w-4 h-4 accent-[#0F766E]"
                                />
                                Return to resellable stock
                              </label>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Replacement Pairs (optional) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#111827]">
                      2. Replacement item(s) (optional for size swap)
                    </h3>
                    <select
                      value=""
                      onChange={(e) => {
                        const st = db.styles.find((s) => s.id === e.target.value);
                        if (st) setMatrixStyle(st);
                      }}
                      aria-label="Add replacement style"
                      className="min-h-[36px] px-3 text-xs rounded-lg border border-[#E2E6EC] bg-white"
                    >
                      <option value="">+ Choose any style…</option>
                      {db.styles.filter(s => s.active).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({formatMoney(s.retailPriceCents, sym)})
                        </option>
                      ))}
                    </select>
                  </div>
                  {replacements.length === 0 ? (
                    <div className="text-xs text-[#6B7280] border border-dashed border-[#CBD5E1] rounded-lg px-4 py-5 text-center">
                      No replacement pair selected — this will process as a return / store credit note.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#F1F3F5] border border-[#E2E6EC] rounded-lg">
                      {replacements.map((rep, idx) => (
                        <div key={`${rep.variantId}-${idx}`} className="px-4 py-3 flex items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-[#111827]">{rep.styleName}</div>
                            <div className="text-xs text-[#6B7280] font-numeric">
                              {rep.colorway} ·{' '}
                              {formatVariantBadge(
                                rep.euSize,
                                rep.width,
                                scale,
                                rep.sizeLabel,
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-sm font-bold font-numeric text-[#111827]">
                              {formatMoney(rep.lineTotalCents ?? 0, sym)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setReplacements((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-xs text-[#DC2626] hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Settlement Summary */}
                <div className="bg-[#F6F7F9] border border-[#E2E6EC] rounded-lg p-4 space-y-3">
                  <div className="grid grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="text-[#6B7280]">Return Credit</div>
                      <div className="text-base font-bold font-numeric text-[#111827] mt-0.5">
                        {formatMoney(returnTotal, sym)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7280]">Replacement Value</div>
                      <div className="text-base font-bold font-numeric text-[#111827] mt-0.5">
                        {formatMoney(replacementTotal, sym)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7280]">
                        {settlement.direction === 'EVEN'
                          ? creditOffsetCents ? 'Balance due' : 'Even Swap'
                          : settlement.direction === 'COLLECT'
                            ? 'Customer Pays'
                            : 'Owed to Customer'}
                      </div>
                      <div
                        className={`text-base font-bold font-numeric mt-0.5 ${
                          settlement.direction === 'COLLECT'
                            ? 'text-[#0F766E]'
                            : settlement.direction === 'CREDIT_OR_REFUND'
                              ? 'text-[#B45309]'
                              : 'text-[#15803D]'
                        }`}
                      >
                        {formatMoney(settlement.absCents, sym)}
                      </div>
                    </div>
                  </div>

                  {creditOffsetCents > 0 && <p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
                    Reduce the customer's outstanding account by {formatMoney(creditOffsetCents, sym)} first.
                    Only the remaining difference is payable.
                  </p>}
                  {settlement.direction === 'CREDIT_OR_REFUND' && (
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-[#111827] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={issueCredit}
                        onChange={(e) => setIssueCredit(e.target.checked)}
                        className="w-4 h-4 accent-[#0F766E]"
                      />
                      Issue Store Credit voucher code instead of cash/card refund
                    </label>
                  )}

                  {(settlement.direction === 'COLLECT' || (settlement.direction === 'CREDIT_OR_REFUND' && !issueCredit)) && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-[#4B5563]">{settlement.direction === 'COLLECT' ? 'Collect via' : 'Refund via'}</span>
                      {(['CASH', 'CARD', 'QR', 'KOKO', 'MINTPAY', 'BANK_TRANSFER'] as TenderMethod[])
                        .filter(m => m !== 'QR' || hasMerchant(db.settings.lankaQrMerchantId, db.settings.lankaQrBankCode))
                        .map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => { setSettlementMethod(m); setReference(''); }}
                          className={`min-h-[34px] px-3 rounded-md text-xs font-medium border ${
                            settlementMethod === m
                              ? 'bg-[#111827] text-white border-[#111827]'
                              : 'bg-white text-[#4B5563] border-[#E2E6EC]'
                          }`}
                        >
                          {getTenderLabel(m)}
                        </button>
                      ))}
                      {settlementMethod !== 'CASH' && <label className="w-full text-xs text-gray-700">
                        Provider reference (optional)
                        <input className="my-1 block w-full border rounded p-2" value={reference} maxLength={80}
                          onChange={e => setReference(e.target.value)} placeholder="Transaction ID only" />
                        Complete the payment or refund with the provider first. SoleDesk records the result.
                      </label>}
                    </div>
                  )}

                  <div className="flex items-center justify-end pt-2 border-t border-[#E2E6EC]">
                    <button
                      type="button"
                      disabled={returnedLines.length === 0}
                      onClick={handleCompleteExchange}
                      className="min-h-[44px] px-5 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40"
                    >
                      {replacements.length > 0
                        ? 'Complete Size Swap'
                        : settlement.direction === 'EVEN' ? 'Confirm return' : issueCredit
                          ? 'Process Return & Issue Credit'
                          : 'Process Refund'}
                    </button>
                  </div>
                </div>
              </div>}
            </div>
          )}
        </div>
      )}

      {tab === 'credits' && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E6EC] bg-[#F6F7F9] text-xs font-semibold text-[#4B5563]">
                <th className="px-5 py-3">Credit Code</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3 text-right">Original</th>
                <th className="px-5 py-3 text-right">Remaining</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Issued</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5] text-sm">
              {db.storeCredits.map((cr) => (
                <tr key={cr.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3.5 font-numeric font-semibold text-[#111827] flex items-center gap-2">
                    <Ticket className="w-4 h-4 text-[#0F766E]" />
                    {cr.code}
                  </td>
                  <td className="px-5 py-3.5 text-[#4B5563]">{cr.customerName ?? 'Unassigned'}</td>
                  <td className="px-5 py-3.5 text-right font-numeric text-[#6B7280]">
                    {formatMoney(cr.originalAmountCents, sym)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-numeric font-bold text-[#111827]">
                    {formatMoney(cr.remainingCents, sym)}
                  </td>
                  <td className="px-5 py-3.5 text-xs font-medium">
                    <span
                      className={
                        cr.status === 'ACTIVE' ? 'text-[#15803D]' : 'text-[#6B7280]'
                      }
                    >
                      {cr.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-xs font-numeric text-[#6B7280]">
                    {new Date(cr.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
          {db.exchanges.length === 0 ? (
            <div className="p-12 text-center text-sm text-[#6B7280]">
              No exchanges or returns processed yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F6F7F9] text-xs font-semibold text-[#4B5563]">
                  <th className="px-5 py-3">Exchange #</th>
                  <th className="px-5 py-3">Original Receipt</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3 text-right">Net Delta</th>
                  <th className="px-5 py-3">Settlement</th>
                  <th className="px-5 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F5] text-sm">
                {db.exchanges.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-5 py-3.5 font-numeric font-semibold text-[#111827]">
                      {ex.exchangeNo}
                    </td>
                    <td className="px-5 py-3.5 font-numeric text-[#4B5563]">
                      {ex.originalReceiptNo}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#4B5563]">
                      {ex.type.replace('_', ' ')}
                    </td>
                    <td className="px-5 py-3.5 text-right font-numeric font-medium text-[#111827]">
                      {formatMoney(ex.netDeltaCents, sym)}
                    </td>
                    <td className="px-5 py-3.5 font-numeric text-[#0F766E]">
                      {ex.issuedCreditCode ?? (paidBy(ex) ? getTenderLabel(paidBy(ex)!) : '—')}
                      {ex.settlementReference && <div>{ex.settlementReference}</div>}
                      {settlementAmount(ex) !== 0 && <div>{formatMoney(settlementAmount(ex), sym)}</div>}
                      {!!ex.creditOffsetCents && <div>Account reduced by {formatMoney(ex.creditOffsetCents, sym)}</div>}
                    </td>
                    <td className="px-5 py-3.5 text-xs font-numeric text-[#6B7280]">
                      {new Date(ex.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {matrixStyle && (
        <SizeMatrixModal
          style={matrixStyle}
          variants={db.variants}
          currencySymbol={sym}
          initialScale={scale}
          titlePrefix="Pick Replacement"
          onClose={() => setMatrixStyle(null)}
          onSelectVariant={(variant) => {
            const st = db.styles.find((s) => s.id === variant.styleId)!;
            setReplacements((prev) => [
              ...prev,
              {
                variantId: variant.id,
                styleName: st.name,
                colorway: variant.colorway,
                euSize: variant.euSize,
                ...(variant.sizeLabel ? { sizeLabel: variant.sizeLabel } : {}),
                width: variant.width,
                sku: variant.sku,
                qty: 1,
                ...replacementPrice(db, st, variant),
              },
            ]);
            setMatrixStyle(null);
          }}
        />
      )}

      {viewingReceipt && (
        <ReceiptModal
          sale={viewingReceipt}
          settings={db.settings}
          onClose={() => setViewingReceipt(null)}
        />
      )}
    </div>
  );
};
