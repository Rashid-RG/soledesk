import { cashSuggestions } from '../domain/counterShortcuts';
import { useLanguage } from '../i18n/language';
import { satellite } from '../domain/branches';
import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  CreditCard,
  FileSpreadsheet,
  QrCode,
  Split,
  Ticket,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Customer,
  StoreBranch,
  StoreCreditNote,
  StoreSettings,
  TenderEntry,
  TenderMethod,
} from '../types/pos';
import {
  buildCashTender,
  calculateTenderSummary,
  formatMoney,
  installmentEstimate,
  getTenderLabel,
  parsePaymentCents,
} from '../domain/posMath';
import { hasMerchant } from '../domain/lankaQr';
import { LankaQrModal } from './LankaQrModal';

interface SplitTenderModalProps {
  reviewing?: boolean;
  grandTotalCents: number;
  settings: StoreSettings;
  storeCredits: StoreCreditNote[];
  customer?: Customer | null;
  activeStore?: StoreBranch;
  onClose: () => void;
  onConfirm: (tenders: TenderEntry[]) => Promise<void>;
}

const QUICK_BILLS_DEFAULT = [50, 100, 500, 1000, 2000, 5000];

export const SplitTenderModal: React.FC<SplitTenderModalProps> = ({
  grandTotalCents,
  settings,
  reviewing = false,
  storeCredits,
  customer,
  activeStore,
  onClose,
  onConfirm,
}) => {
  const {tr} = useLanguage();
  const qrReady = hasMerchant(settings.lankaQrMerchantId, settings.lankaQrBankCode);
  const sym = settings.currencySymbol;
  const [tenders, setTenders] = useState<TenderEntry[]>([]);
  const [activeMethod, setActiveMethod] = useState<TenderMethod>('CASH');
  const [amountInput, setAmountInput] = useState((grandTotalCents / 100).toFixed(2));
  const enteredCents = parsePaymentCents(amountInput);
  const [referenceInput, setReferenceInput] = useState('');
  const [creditCodeInput, setCreditCodeInput] = useState('');
  const [error, setError] = useState('');
  const [showLankaQr, setShowLankaQr] = useState(false);

  const saving = React.useRef(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const back = () => {
    if (!saving.current && (!tenders.length ||
        window.confirm('Returning clears the recorded payment lines. Confirm that any money received has been accounted for.'))) {
      onClose();
    }
  };
  const confirm = async (lines: TenderEntry[]) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setSaveError('');
    try {
      await onConfirm(lines);
    } catch (err) {
      saving.current = false;
      setBusy(false);
      setSaveError(err instanceof Error ? err.message : 'Could not save this sale.');
    }
  };

  const summary = useMemo(
    () => calculateTenderSummary(grandTotalCents, tenders),
    [grandTotalCents, tenders],
  );

  const quickBills = settings.currencyCode === 'LKR' ? cashSuggestions(summary.balanceDueCents) : QUICK_BILLS_DEFAULT;
  const quickCash = !reviewing && !tenders.length && activeMethod === 'CASH' && grandTotalCents > 0 &&
    Number.isSafeInteger(enteredCents) && enteredCents >= grandTotalCents;
  const previewCash = activeMethod === 'CASH' && summary.balanceDueCents > 0 &&
    Number.isSafeInteger(enteredCents) && enteredCents > 0;
  const change = summary.totalCashChangeCents + (previewCash ? Math.max(0, enteredCents - summary.balanceDueCents) : 0);
  const partialCash = previewCash && enteredCents < summary.balanceDueCents;
  const finishCash = () => {
    if (!quickCash || saving.current) return;
    const lines = [buildCashTender(grandTotalCents, enteredCents, 'ten-' + crypto.randomUUID())];
    // Keep the actual amount and change on screen if storage fails.
    setTenders(lines);
    setAmountInput('0.00');
    setError('');
    void confirm(lines);
  };

  const usedCreditMap = useMemo(() => {
    const map = new Map<string, number>();
    tenders.forEach((t) => {
      if (t.method === 'STORE_CREDIT' && t.creditNoteId) {
        map.set(t.creditNoteId, (map.get(t.creditNoteId) ?? 0) + t.amountCents);
      }
    });
    return map;
  }, [tenders]);

  const syncRemainingToInput = (nextTenders: TenderEntry[]) => {
    const nextSummary = calculateTenderSummary(grandTotalCents, nextTenders);
    setAmountInput((nextSummary.balanceDueCents / 100).toFixed(2));
  };

  const addTender = () => {
    setError('');
    const cents = enteredCents;
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      setError('Enter a positive amount with up to two decimal places, for example 1,250.00.');
      return;
    }
    if (summary.balanceDueCents <= 0) {
      setError('Balance is already fully paid.');
      return;
    }

    if (activeMethod !== 'CASH' && cents > summary.balanceDueCents) {
      setError('Amount exceeds the remaining balance. Check the payment before continuing.');
      return;
    }
    const id = `ten-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (activeMethod === 'CASH') {
      const entry = buildCashTender(summary.balanceDueCents, cents, id);
      const next = [...tenders, entry];
      setTenders(next);
      syncRemainingToInput(next);
      return;
    }

    if (activeMethod === 'STORE_CREDIT') {
      const code = creditCodeInput.trim().toUpperCase();
      const note = storeCredits.find((c) => c.code.toUpperCase() === code && c.status === 'ACTIVE');
      if (!note) {
        setError('Enter a valid active Store Credit code (e.g., CR-SD842K).');
        return;
      }
      if (note.customerId && note.customerId !== customer?.id) {
        setError('Attach the customer named on this credit.');
        return;
      }
      const alreadyApplied = usedCreditMap.get(note.id) ?? 0;
      const available = Math.max(0, note.remainingCents - alreadyApplied);
      if (available <= 0) {
        setError(`Credit ${note.code} has no remaining balance.`);
        return;
      }
      const applyCents = Math.min(cents, available, summary.balanceDueCents);
      const entry: TenderEntry = {
        id,
        method: 'STORE_CREDIT',
        amountCents: applyCents,
        reference: note.code,
        creditNoteId: note.id,
      };
      const next = [...tenders, entry];
      setTenders(next);
      setCreditCodeInput('');
      syncRemainingToInput(next);
      return;
    }

    if (activeMethod === 'CREDIT') {
      if (!customer) {
        setError('Attach a customer profile to put an amount on Credit Account.');
        return;
      }
      const applyCents = Math.min(cents, summary.balanceDueCents);
      const currentOwed = customer.creditBalanceCents ?? 0;
      const alreadyAdded = tenders
        .filter((t) => t.method === 'CREDIT')
        .reduce((sum, t) => sum + t.amountCents, 0);
      if (customer.creditLimitCents != null && currentOwed + alreadyAdded + applyCents > customer.creditLimitCents) {
        setError(
          `Exceeds ${customer.name}'s credit limit (${formatMoney(customer.creditLimitCents, sym)}).`,
        );
        return;
      }
      const entry: TenderEntry = {
        id,
        method: 'CREDIT',
        amountCents: applyCents,
        reference: referenceInput.trim() || `ACC-${customer.phone.slice(-4)}`,
      };
      const next = [...tenders, entry];
      setTenders(next);
      setReferenceInput('');
      syncRemainingToInput(next);
      return;
    }

    const applyCents = Math.min(cents, summary.balanceDueCents);
    const entry: TenderEntry = {
      id,
      method: activeMethod,
      amountCents: applyCents,
      reference: referenceInput.trim() || undefined,
    };
    const next = [...tenders, entry];
    setTenders(next);
    setReferenceInput('');
    syncRemainingToInput(next);
  };

  const removeTender = (id: string) => {
    const next = tenders.filter((t) => t.id !== id);
    setTenders(next);
    syncRemainingToInput(next);
  };

  const activeCredits = storeCredits
    .filter(c => c.status === 'ACTIVE' && (!c.customerId || c.customerId === customer?.id))
    .map(c => ({...c, remainingCents: c.remainingCents - (usedCreditMap.get(c.id) ?? 0)}))
    .filter(c => c.remainingCents > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Split payment checkout"
    >
      <div className="w-full max-w-4xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden flex flex-col max-h-[96dvh] payment-sheet">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E6EC]">
          <div>
            <h2 className="text-lg font-semibold text-[#111827]">{tr("Payment & Split Tender")}</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {reviewing ? tr('Check the drawer or terminal. Record money already received once. Do not charge again.') :
                tr('Confirm digital payments on the terminal before recording them.')}
            </p>
          </div>
          <button
            type="button"
            onClick={back}
            aria-label="Close payment modal"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="tender-totals grid grid-cols-3 divide-x divide-[#E2E6EC] bg-[#F6F7F9] border-b border-[#E2E6EC]">
          <div className="px-2 sm:px-5 py-2 min-w-0 break-words">
            <div className="text-xs text-[#6B7280]">{tr("Total Due")}</div>
            <div className="text-sm sm:text-xl font-bold font-numeric text-[#111827] mt-0.5">
              {formatMoney(grandTotalCents, sym)}
            </div>
          </div>
          <div className="px-2 sm:px-5 py-2 min-w-0 break-words">
            <div className="text-xs text-[#6B7280]">{quickCash ? tr('Cash received') : tr('Remaining Balance')}</div>
            <div
              className={`text-sm sm:text-xl font-bold font-numeric mt-0.5 ${
                summary.balanceDueCents === 0 ? 'text-[#15803D]' : 'text-[#0F766E]'
              }`}
            >
              {formatMoney(quickCash ? enteredCents : summary.balanceDueCents, sym)}
            </div>
          </div>
          <div className="px-2 sm:px-5 py-2 min-w-0 break-words">
            <div className="text-xs text-[#6B7280]">{partialCash ? tr('Due after cash') : tr('Cash Change')}</div>
            <div className="text-sm sm:text-xl font-bold font-numeric text-[#111827] mt-0.5">
              {formatMoney(partialCash ? summary.balanceDueCents - enteredCents : change, sym)}
            </div>
          </div>
        </div>

        <div inert={busy} className="p-3 sm:p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-4">
          {/* Left: Method & Amount Entry */}
          <div className="space-y-4">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,102px),1fr))] gap-1.5">
              {[
                { id: 'CASH' as TenderMethod, label: 'Cash', icon: Banknote },
                { id: 'CARD' as TenderMethod, label: 'Card', icon: CreditCard },
                { id: 'QR' as TenderMethod, label: 'LankaQR', icon: QrCode },
                { id: 'KOKO' as TenderMethod, label: 'Koko (3×)', icon: Split },
                { id: 'MINTPAY' as TenderMethod, label: 'Mintpay', icon: Wallet },
                { id: 'BANK_TRANSFER' as TenderMethod, label: 'Bank Transfer', icon: Building2 },
                { id: 'CREDIT' as TenderMethod, label: 'Credit Acct', icon: FileSpreadsheet },
                { id: 'STORE_CREDIT' as TenderMethod, label: 'Store Credit', icon: Ticket },
              ].filter(m => (m.id !== 'QR' || qrReady) && (m.id !== 'CREDIT' || !satellite(settings))).map((m) => {
                const Icon = m.icon;
                const active = activeMethod === m.id;
                return (
                  <button
                    key={m.id} aria-pressed={active}
                    type="button"
                    onClick={() => {
                      if (!active) {
                        setReferenceInput('');
                        setCreditCodeInput('');
                      }
                      setActiveMethod(m.id);
                      setError('');
                    }}
                    className={`min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : 'bg-white text-[#111827] border-[#E2E6EC] hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tr(m.label)}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <label htmlFor="tender-amount-input" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                {activeMethod === 'CASH' ? tr('Cash received') : tr('Payment amount')} ({settings.currencyCode})
              </label>
              <div className="flex items-stretch gap-2">
              <input
                id="tender-amount-input" onFocus={e => e.target.select()}
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError('');
                }}
                className="min-w-0 flex-1 min-h-[48px] px-3.5 text-lg font-bold font-numeric rounded-lg border border-[#CBD5E1] bg-white text-[#111827]"
              />
              <button type="button" className="stock-button" disabled={!summary.balanceDueCents}
                onClick={()=>{syncRemainingToInput(tenders);setError('');}}>
                {tr('Exact')}
              </button>
              </div>
            </div>

            {activeMethod === 'CASH' && summary.balanceDueCents > 0 && (
              <div className="space-y-2">
                <div className="text-xs text-[#6B7280]">{tr("Quick Cash Tender")}</div>
                <div className="cash-options">
                  {quickBills.map((bill) => (
                    <button
                      key={bill} data-cash={bill} aria-pressed={enteredCents === bill*100}
                      type="button"
                      onClick={() => { setAmountInput(bill.toFixed(2)); setError(''); }}
                      className="min-h-[44px] px-3 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium font-numeric text-[#111827] hover:bg-[#F6F7F9]"
                    >
                      {sym}
                      {bill.toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(activeMethod === 'KOKO' || activeMethod === 'MINTPAY') && (
              <div className="rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] px-3.5 py-2.5 flex items-center justify-between text-xs">
                <span className="text-[#4B5563]">
                  {activeMethod === 'KOKO' ? 'Koko' : 'Mintpay'} estimated installments
                </span>
                <span className="font-semibold font-numeric text-[#0F766E]">
                  {installmentEstimate(enteredCents || 0, sym)}
                </span>
              </div>
            )}

            {activeMethod === 'QR' && (
              <button
                type="button"
                disabled={summary.balanceDueCents <= 0 || !(enteredCents > 0 && enteredCents <= summary.balanceDueCents)}
                onClick={() => setShowLankaQr(true)}
                className="w-full min-h-[44px] px-4 rounded-lg border border-[#0F766E] bg-[#ECFDF5] text-[#0F766E] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#D1FAE5] disabled:opacity-40 transition-colors"
              >
                <QrCode className="w-4 h-4" />
                Show Scannable LankaQR ({formatMoney(Math.min(enteredCents || summary.balanceDueCents, summary.balanceDueCents), sym)})
              </button>
            )}

            {activeMethod === 'CREDIT' && (
              <div className="rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] px-3.5 py-2.5 text-xs space-y-1">
                {customer ? (
                  <>
                    <div className="flex justify-between font-medium text-[#111827]">
                      <span>{customer.name}</span>
                      <span className="font-numeric text-[#B45309]">
                        Owed: {formatMoney(customer.creditBalanceCents ?? 0, sym)}
                      </span>
                    </div>
                    {customer.creditDays != null && <div>{customer.creditDays === 0 ? 'Due today' :
                      'Due in ' + customer.creditDays + ' days'}</div>}
                    {customer.creditLimitCents != null ? (
                      <div className="text-[11px] text-[#6B7280] font-numeric">
                        Credit limit: {formatMoney(customer.creditLimitCents, sym)}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#6B7280]">No credit limit set.</div>
                    )}
                  </>
                ) : (
                  <p className="text-[#B45309] font-medium">
                    Close this modal and attach a customer profile first to record a Credit Account sale.
                  </p>
                )}
              </div>
            )}

            {(activeMethod === 'CARD' ||
              activeMethod === 'QR' ||
              activeMethod === 'KOKO' ||
              activeMethod === 'MINTPAY' ||
              activeMethod === 'BANK_TRANSFER') && (
              <div>
                <label htmlFor="tender-ref-input" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                  {activeMethod === 'CARD'
                    ? 'Card Last 4 / Auth Ref (optional)'
                    : activeMethod === 'QR'
                      ? 'LankaQR / Wallet Txn ID (optional)'
                      : activeMethod === 'KOKO'
                        ? 'Koko Order Reference (optional)'
                        : activeMethod === 'MINTPAY'
                          ? 'Mintpay Reference (optional)'
                          : 'Bank Slip / Transfer Ref (optional)'}
                </label>
                <input
                  id="tender-ref-input"
                  type="text"
                  value={referenceInput}
                  onChange={(e) => setReferenceInput(e.target.value)}
                  placeholder={
                    activeMethod === 'CARD'
                      ? 'e.g. VISA ••4219'
                      : activeMethod === 'QR'
                        ? 'e.g. LQR-88412'
                        : activeMethod === 'KOKO'
                          ? 'e.g. KOKO-39102'
                          : activeMethod === 'MINTPAY'
                            ? 'e.g. MP-74219'
                            : 'e.g. COMB-994012'
                  }
                  className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-[#E2E6EC] bg-white"
                />
              </div>
            )}

            {activeMethod === 'STORE_CREDIT' && (
              <div className="space-y-2">
                <label htmlFor="credit-code-input" className="block text-xs font-medium text-[#4B5563]">
                  Store Credit Code
                </label>
                <input
                  id="credit-code-input"
                  type="text"
                  value={creditCodeInput}
                  onChange={(e) => setCreditCodeInput(e.target.value)}
                  placeholder="CR-XXXXXX"
                  className="w-full min-h-[42px] px-3 text-sm font-numeric uppercase rounded-lg border border-[#E2E6EC] bg-white"
                />
                {activeCredits.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeCredits.slice(0, 3).map((cr) => (
                      <button
                        key={cr.id}
                        type="button"
                        onClick={() => {
                          setCreditCodeInput(cr.code);
                          const usable = Math.min(cr.remainingCents, summary.balanceDueCents);
                          setAmountInput((usable / 100).toFixed(2));
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-[#E2E6EC] bg-[#F6F7F9] text-[11px] font-numeric text-[#111827] hover:border-[#0F766E]"
                      >
                        {cr.code} ({formatMoney(cr.remainingCents, sym)})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          </div>

          {/* Right: Applied Tenders */}
          <div className="flex flex-col border border-[#E2E6EC] rounded-lg bg-[#F6F7F9] p-4">
            <div className="text-xs font-semibold text-[#4B5563] mb-3">
              {tr('Applied payments')} ({tenders.length}) · {formatMoney(summary.paidCents, sym)}
            </div>
            {tenders.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-xs text-[#6B7280]">
                {quickCash ? tr('Check the amount and change. Finish only when you have the cash.') :
                  tr('Choose a payment method and add the amount received.')}
                <p className="mt-2">{tr("For a split payment, add each amount separately.")}</p>
              </div>
            ) : (
              <div className="space-y-2 flex-1 overflow-y-auto">
                {tenders.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 bg-white border border-[#E2E6EC] rounded-lg px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#111827]">
                        {getTenderLabel(t.method)}
                        {t.reference ? ` · ${t.reference}` : ''}
                      </div>
                      {(t.changeCents ?? 0) > 0 && (
                        <div className="text-[11px] text-[#6B7280] font-numeric">
                          Received {formatMoney(t.receivedCents ?? 0, sym)} · Change {formatMoney(t.changeCents ?? 0, sym)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-bold font-numeric text-[#111827]">
                        {formatMoney(t.amountCents, sym)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeTender(t.id)}
                        aria-label={`Remove ${t.method} payment`}
                        className="grid place-items-center min-h-[44px] min-w-[44px] rounded text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {(saveError || error) && (
          <p role="alert" className="bg-red-50 px-4 py-2 text-sm font-medium text-red-800">{saveError || error}</p>
        )}
        <div className="shrink-0 flex items-stretch flex-wrap gap-2 px-3 py-3 border-t border-[#E2E6EC] bg-white">
          <button type="button" onClick={back} disabled={busy}
            className="min-h-[46px] px-3 rounded-lg border text-sm font-medium text-slate-700 hover:bg-slate-50">
            {tr("Back to Basket")}
          </button>
          {summary.balanceDueCents > 0 && <button type="button" onClick={() => addTender()} disabled={busy}
            className="min-h-[46px] flex-1 px-3 rounded-lg bg-slate-900 text-white text-sm font-semibold">
            {tr("Add Payment Line")}
          </button>}
          {(quickCash || summary.isSettled) && <button type="button"
            disabled={busy || summary.overpaidCents > 0}
            onClick={() => quickCash ? finishCash() : void confirm(tenders)}
            className="min-h-[46px] flex-auto px-3 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50">
            {busy ? tr('Saving…') : saveError ? tr('Retry Save') : quickCash ? tr('Cash received · Finish sale') : tr('Complete Sale')} · {formatMoney(grandTotalCents, sym)}
          </button>}
        </div>
      </div>

      {qrReady && showLankaQr && (
        <LankaQrModal
          amountCents={Math.min(
            enteredCents || summary.balanceDueCents,
            summary.balanceDueCents,
          )}
          reference={`${activeStore?.code || 'CMB'}-${Date.now().toString().slice(-6)}`}
          settings={settings}
          branch={activeStore ?? settings.stores[0]}
          onConfirmPaid={(ref) => {
            const amt = Math.min(
              enteredCents || summary.balanceDueCents,
              summary.balanceDueCents,
            );
            const id = `ten-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const next: TenderEntry[] = [
              ...tenders,
              { id, method: 'QR', amountCents: amt, reference: ref },
            ];
            setTenders(next);
            setReferenceInput('');
            setShowLankaQr(false);
            syncRemainingToInput(next);
          }}
          onClose={() => setShowLankaQr(false)}
        />
      )}
    </div>
  );
};
