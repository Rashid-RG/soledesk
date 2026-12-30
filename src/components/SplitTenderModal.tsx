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
  getTenderLabel,
  parsePaymentCents,
} from '../domain/posMath';
import { hasMerchant } from '../domain/lankaQr';
import { LankaQrModal } from './LankaQrModal';

interface SplitTenderModalProps {
  grandTotalCents: number;
  settings: StoreSettings;
  storeCredits: StoreCreditNote[];
  customer?: Customer | null;
  activeStore?: StoreBranch;
  onClose: () => void;
  onConfirm: (tenders: TenderEntry[]) => Promise<void>;
}

const QUICK_BILLS_LKR = [50, 100, 500, 1000, 2000, 5000];
const QUICK_BILLS_DEFAULT = [50, 100, 500, 1000, 2000, 5000];

export const SplitTenderModal: React.FC<SplitTenderModalProps> = ({
  grandTotalCents,
  settings,
  storeCredits,
  customer,
  activeStore,
  onClose,
  onConfirm,
}) => {
  const qrReady = hasMerchant(settings.lankaQrMerchantId, settings.lankaQrBankCode);
  const sym = settings.currencySymbol;
  const quickBills = settings.currencyCode === 'LKR' ? QUICK_BILLS_LKR : QUICK_BILLS_DEFAULT;
  const [tenders, setTenders] = useState<TenderEntry[]>([]);
  const [activeMethod, setActiveMethod] = useState<TenderMethod>('CASH');
  const [amountInput, setAmountInput] = useState((grandTotalCents / 100).toFixed(2));
  const enteredCents = parsePaymentCents(amountInput);
  const [referenceInput, setReferenceInput] = useState('');
  const [creditCodeInput, setCreditCodeInput] = useState('');
  const [error, setError] = useState('');
  const [showLankaQr, setShowLankaQr] = useState(false);

  const saving = React.useRef(false);
  const [saveError, setSaveError] = useState('');
  const back = () => {
    if (!saving.current && (!tenders.length ||
        window.confirm('Returning clears the recorded payment lines. Confirm that any money received has been accounted for.'))) {
      onClose();
    }
  };
  const confirm = async () => {
    if (saving.current) return;
    saving.current = true;
    setSaveError('');
    try {
      await onConfirm(tenders);
    } catch (err) {
      saving.current = false;
      setSaveError(err instanceof Error ? err.message : 'Could not save this sale.');
    }
  };

  const summary = useMemo(
    () => calculateTenderSummary(grandTotalCents, tenders),
    [grandTotalCents, tenders],
  );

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

  const addTender = (overrideCents?: number) => {
    setError('');
    const cents = overrideCents !== undefined ? overrideCents : enteredCents;
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      setError('Enter an amount greater than zero.');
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

  const activeCredits = storeCredits.filter(c => c.status === 'ACTIVE' && c.remainingCents > 0 && (!c.customerId || c.customerId === customer?.id));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Split payment checkout"
    >
      <div className="w-full max-w-4xl rounded-xl bg-white border border-[#E2E6EC] shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
          <div>
            <h2 className="text-lg font-semibold text-[#111827]">Payment & Split Tender</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Record payments here. Confirm card and digital payments on the terminal first.
            </p>
          </div>
          <button
            type="button"
            onClick={back}
            aria-label="Close payment modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EEF1F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-3 divide-x divide-[#E2E6EC] bg-[#F6F7F9] border-b border-[#E2E6EC]">
          <div className="px-6 py-3.5">
            <div className="text-xs text-[#6B7280]">Total Due</div>
            <div className="text-xl font-bold font-numeric text-[#111827] mt-0.5">
              {formatMoney(grandTotalCents, sym)}
            </div>
          </div>
          <div className="px-6 py-3.5">
            <div className="text-xs text-[#6B7280]">Remaining Balance</div>
            <div
              className={`text-xl font-bold font-numeric mt-0.5 ${
                summary.balanceDueCents === 0 ? 'text-[#15803D]' : 'text-[#0F766E]'
              }`}
            >
              {formatMoney(summary.balanceDueCents, sym)}
            </div>
          </div>
          <div className="px-6 py-3.5">
            <div className="text-xs text-[#6B7280]">Cash Change</div>
            <div className="text-xl font-bold font-numeric text-[#111827] mt-0.5">
              {formatMoney(summary.totalCashChangeCents, sym)}
            </div>
          </div>
        </div>

        <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-[1.2fr_0.8fr] gap-6">
          {/* Left: Method & Amount Entry */}
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { id: 'CASH' as TenderMethod, label: 'Cash', icon: Banknote },
                { id: 'CARD' as TenderMethod, label: 'Card', icon: CreditCard },
                { id: 'QR' as TenderMethod, label: 'LankaQR', icon: QrCode },
                { id: 'KOKO' as TenderMethod, label: 'Koko (3×)', icon: Split },
                { id: 'MINTPAY' as TenderMethod, label: 'Mintpay', icon: Wallet },
                { id: 'BANK_TRANSFER' as TenderMethod, label: 'Bank Transfer', icon: Building2 },
                { id: 'CREDIT' as TenderMethod, label: 'Credit Acct', icon: FileSpreadsheet },
                { id: 'STORE_CREDIT' as TenderMethod, label: 'Store Credit', icon: Ticket },
              ].filter(m => m.id !== 'QR' || qrReady).map((m) => {
                const Icon = m.icon;
                const active = activeMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setActiveMethod(m.id);
                      setError('');
                    }}
                    className={`min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : 'bg-white text-[#111827] border-[#E2E6EC] hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <label htmlFor="tender-amount-input" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                Tender Amount ({settings.currencyCode})
              </label>
              <input
                id="tender-amount-input"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError('');
                }}
                className="w-full min-h-[48px] px-3.5 text-lg font-bold font-numeric rounded-lg border border-[#CBD5E1] bg-white text-[#111827]"
              />
            </div>

            {activeMethod === 'CASH' && (
              <div className="space-y-2">
                <div className="text-xs text-[#6B7280]">Quick Cash Tender</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => addTender(summary.balanceDueCents)}
                    disabled={summary.balanceDueCents <= 0}
                    className="min-h-[40px] px-3 rounded-lg bg-[#EEF1F5] text-xs font-semibold font-numeric text-[#111827] hover:bg-[#E2E6EC] disabled:opacity-50"
                  >
                    Exact ({formatMoney(summary.balanceDueCents, sym)})
                  </button>
                  {quickBills.map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setAmountInput(bill.toFixed(2))}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium font-numeric text-[#111827] hover:bg-[#F6F7F9]"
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
                  {activeMethod === 'KOKO' ? 'Koko' : 'Mintpay'} 3 interest-free installments
                </span>
                <span className="font-semibold font-numeric text-[#0F766E]">
                  3 × {formatMoney(Math.round(Math.max(0, enteredCents || 0) / 3), sym)}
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
                    {customer.creditLimitCents ? (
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

            {error && <p className="text-xs text-[#DC2626]">{error}</p>}

            <button
              type="button"
              onClick={() => addTender()}
              disabled={summary.balanceDueCents <= 0}
              className="w-full min-h-[46px] rounded-lg bg-[#111827] text-white text-sm font-semibold hover:bg-[#1F2937] disabled:opacity-40 transition-colors"
            >
              Add Payment Line
            </button>
          </div>

          {/* Right: Applied Tenders */}
          <div className="flex flex-col border border-[#E2E6EC] rounded-lg bg-[#F6F7F9] p-4">
            <div className="text-xs font-semibold text-[#4B5563] mb-3">
              Applied Payments ({tenders.length})
            </div>
            {tenders.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-xs text-[#6B7280]">
                No payments added yet. Choose a method and click Add Payment Line.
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
                        className="p-1.5 rounded text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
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

        {saveError && (
          <p role="alert" className="bg-red-50 px-6 py-3 text-sm font-medium text-red-800">{saveError}</p>
        )}
        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-[#E2E6EC] bg-white">
          <button
            type="button"
            onClick={back}
            className="min-h-[46px] px-5 rounded-lg border border-[#E2E6EC] text-sm font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
          >
            Back to Basket
          </button>
          <button
            type="button"
            disabled={!summary.isSettled || summary.overpaidCents > 0}
            onClick={confirm}
            className="min-h-[46px] px-6 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            {saveError ? 'Retry Save' : 'Complete Sale'} · {formatMoney(grandTotalCents, sym)}
          </button>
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
