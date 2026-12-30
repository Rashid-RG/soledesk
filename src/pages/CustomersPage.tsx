import { receiptTime, receiptStatus } from '../domain/receipt';
import { financialReport } from '../domain/finance';
import { hasMerchant } from '../domain/lankaQr';
import React, { useMemo, useState } from 'react';
import { Banknote, Download, MessageCircle, Pencil, Plus, Search, Trash2, User, X } from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type { Customer, ShoeWidth, TenderMethod } from '../types/pos';
import { ALL_WIDTHS } from '../domain/sizes';
import {
  buildWhatsAppUrl,
  formatMoney,
  formatWhatsAppReceipt,
  getTenderLabel,
  parsePaymentCents,
} from '../domain/posMath';
import { buildCustomersCsv, downloadCsv } from '../domain/csv';

type SettlementMethod = Exclude<TenderMethod, 'CREDIT' | 'STORE_CREDIT'>;

export const CustomersPage: React.FC = () => {
  const { db, activeOperator, upsertCustomer, deleteCustomer, recordCreditPayment, pushToast } = usePOS();
  const isManager = activeOperator.role === 'manager';
  const sym = db.settings.currencySymbol;

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(db.customers[0]?.id ?? null);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [tinNumber, setTinNumber] = useState('');
  const [euSize, setEuSize] = useState('42');
  const [width, setWidth] = useState<ShoeWidth>('Standard');
  const [creditLimitInput, setCreditLimitInput] = useState('');
  const [notes, setNotes] = useState('');

  // Credit payment modal state
  const [payingCustomer, setPayingCustomer] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<SettlementMethod>('CASH');
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return db.customers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [db.customers, query]);

  const selected = db.customers.find((c) => c.id === selectedId) ?? filtered[0] ?? null;

  const customerSales = useMemo(
    () => (selected ? db.sales.filter((s) => s.customerId === selected.id) : []),
    [db.sales, selected],
  );

  const customerCredits = useMemo(
    () => (selected ? db.storeCredits.filter((cr) => cr.customerId === selected.id) : []),
    [db.storeCredits, selected],
  );

  const customerCreditPayments = useMemo(
    () =>
      selected
        ? (db.creditPayments ?? []).filter((p) => p.customerId === selected.id)
        : [],
    [db.creditPayments, selected],
  );

  const openNewCustomer = () => {
    setEditingId(null);
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setTinNumber('');
    setEuSize('42');
    setWidth('Standard');
    setCreditLimitInput('');
    setNotes('');
    setShowModal(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingId(c.id);
    setName(c.name);
    setPhone(c.phone);
    setEmail(c.email);
    setAddress(c.address ?? '');
    setTinNumber(c.tinNumber ?? '');
    setEuSize(c.preferredEuSize ? String(c.preferredEuSize) : '');
    setWidth(c.preferredWidth);
    setCreditLimitInput(c.creditLimitCents != null ? (c.creditLimitCents / 100).toFixed(2) : '');
    setNotes(c.notes);
    setShowModal(true);
  };

  const history = useMemo(() => financialReport(db, { invoices: customerSales }), [db, customerSales]);

  const openRecordPayment = (c: Customer) => {
    setPayingCustomer(c);
    const owed = c.creditBalanceCents ?? 0;
    setPayAmount(owed > 0 ? (owed / 100).toFixed(2) : '');
    setPayMethod('CASH');
    setPayRef('');
    setPayNote('');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingCustomer) return;
    const cents = parsePaymentCents(payAmount);
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      pushToast('Enter a positive payment with up to two decimal places.', 'warn');
      return;
    }
    const recorded = await recordCreditPayment({
      customerId: payingCustomer.id,
      amountCents: cents,
      method: payMethod,
      reference: payRef.trim() || undefined,
      note: payNote.trim() || undefined,
    });
    if (recorded) {
      setPayingCustomer(null);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) return;
    const now = new Date().toISOString();
    const existing = editingId ? db.customers.find((c) => c.id === editingId) : undefined;
    const limitCents = creditLimitInput.trim() ? parsePaymentCents(creditLimitInput) : undefined;
    if (limitCents !== undefined && !Number.isSafeInteger(limitCents)) {
      pushToast('Enter a valid credit limit with up to two decimal places.', 'warn');
      return;
    }
    const cust: Customer = {
      id: existing?.id ?? `cust-${Date.now().toString(36)}`,
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      ...(address.trim() ? { address: address.trim() } : {}),
      ...(tinNumber.trim() ? { tinNumber: tinNumber.trim() } : {}),
      preferredEuSize: Number(euSize) || null,
      preferredWidth: width,
      loyaltyPoints: existing?.loyaltyPoints ?? 0,
      visitCount: existing?.visitCount ?? 0,
      lifetimeSpendCents: existing?.lifetimeSpendCents ?? 0,
      creditBalanceCents: existing?.creditBalanceCents ?? 0,
      ...(limitCents !== undefined ? { creditLimitCents: limitCents } : {}),
      notes: notes.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    upsertCustomer(cust);
    setSelectedId(cust.id);
    setShowModal(false);
    setEditingId(null);
  };

  const handleExportCsv = () => {
    downloadCsv(
      `soledesk-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      buildCustomersCsv(db.customers),
    );
    pushToast('Exported customers CSV', 'ok');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Customers & Loyalty
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Fast phone lookup, preferred size/width profiles, B2B TIN for Tax Invoices, and WhatsApp receipts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isManager && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={openNewCustomer}
            className="min-h-[42px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E]"
          >
            <Plus className="w-4 h-4" />
            Add Customer
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
        {/* Directory List */}
        <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[#E2E6EC]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by phone or name…"
                aria-label="Search customers"
                className="w-full min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
              />
            </div>
          </div>
          <div className="max-h-[540px] overflow-y-auto divide-y divide-[#F1F3F5]">
            {filtered.map((c) => {
              const active = selected?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full px-4 py-3.5 text-left transition-colors ${
                    active ? 'bg-[#ECFDF5]' : 'hover:bg-[#F6F7F9]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#111827] truncate">{c.name}</span>
                    <span className="text-xs font-bold font-numeric text-[#0F766E] shrink-0">
                      {c.loyaltyPoints} pts
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280] font-numeric mt-0.5">
                    <span className="truncate">
                      {c.phone} · EU {c.preferredEuSize ?? '—'} {c.preferredWidth}
                    </span>
                    {(c.creditBalanceCents ?? 0) > 0 && (
                      <span className="font-semibold text-[#B45309] shrink-0">
                        Due {formatMoney(c.creditBalanceCents ?? 0, sym)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Profile Detail */}
        {!selected ? (
          <div className="bg-white border border-[#E2E6EC] rounded-xl p-12 text-center">
            <User className="w-10 h-10 text-[#CBD5E1] mx-auto mb-3" />
            <p className="text-sm text-[#6B7280]">Select a customer to view profile and history.</p>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold text-[#111827]">{selected.name}</h2>
                  <p className="text-sm text-[#6B7280] font-numeric mt-0.5">
                    {selected.phone}
                    {selected.email ? ` · ${selected.email}` : ''}
                    {selected.tinNumber ? ` · TIN: ${selected.tinNumber}` : ''}
                  </p>
                  {selected.address && (
                    <p className="text-xs text-[#6B7280] mt-0.5">{selected.address}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditCustomer(selected)}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => deleteCustomer(selected.id)}
                      aria-label={`Delete ${selected.name}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <a
                    href={buildWhatsAppUrl(
                      selected.phone,
                      `Hi ${selected.name}, thank you for visiting ${db.settings.storeName}! You currently have ${selected.loyaltyPoints} loyalty points.`,
                      db.settings.whatsappCountryCode || '94',
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534]"
                  >
                    <MessageCircle className="w-4 h-4" />
                    WhatsApp
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-[#F1F3F5]">
                <div>
                  <div className="text-xs text-[#6B7280]">Preferred Fit</div>
                  <div className="text-sm font-bold font-numeric text-[#111827] mt-0.5">
                    EU {selected.preferredEuSize ?? '—'} · {selected.preferredWidth}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#6B7280]">Loyalty Balance</div>
                  <div className="text-sm font-bold font-numeric text-[#0F766E] mt-0.5">
                    {selected.loyaltyPoints} pts (
                    {formatMoney(selected.loyaltyPoints * db.settings.loyaltyPointValueCents, sym)})
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#6B7280]">Lifetime Spend</div>
                  <div className="text-sm font-bold font-numeric text-[#111827] mt-0.5">
                    {formatMoney(selected.lifetimeSpendCents, sym)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#6B7280]">Store Visits</div>
                  <div className="text-sm font-bold font-numeric text-[#111827] mt-0.5">
                    {selected.visitCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#6B7280]">Credit Balance Owed</div>
                  <div
                    className={`text-sm font-bold font-numeric mt-0.5 ${
                      (selected.creditBalanceCents ?? 0) > 0 ? 'text-[#B45309]' : 'text-[#15803D]'
                    }`}
                  >
                    {formatMoney(selected.creditBalanceCents ?? 0, sym)}
                  </div>
                  {selected.creditLimitCents != null ? (
                    <div className="text-[10px] text-[#6B7280] font-numeric">
                      Limit: {formatMoney(selected.creditLimitCents, sym)}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F1F3F5]">
                <span className="text-xs text-[#6B7280]">
                  Wholesale / credit account settlements reduce the customer&apos;s owed balance immediately.
                </span>
                <button
                  type="button"
                  onClick={() => openRecordPayment(selected)}
                  disabled={(selected.creditBalanceCents ?? 0) <= 0}
                  className="min-h-[38px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] disabled:opacity-40"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Record Payment
                </button>
              </div>

              {selected.notes && (
                <p className="text-xs text-[#4B5563] bg-[#F6F7F9] rounded-lg px-3.5 py-2.5 border border-[#E2E6EC]">
                  {selected.notes}
                </p>
              )}
            </div>

            {customerCredits.length > 0 && (
              <div className="bg-white border border-[#E2E6EC] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#111827]">Store Credit Vouchers</h3>
                <div className="divide-y divide-[#F1F3F5]">
                  {customerCredits.map((cr) => (
                    <div key={cr.id} className="py-2.5 flex items-center justify-between text-sm">
                      <span className="font-numeric font-semibold text-[#111827]">{cr.code}</span>
                      <span className="font-numeric text-[#0F766E] font-bold">
                        {formatMoney(cr.remainingCents, sym)} remaining
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {customerCreditPayments.length > 0 && (
              <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E6EC]">
                  <h3 className="text-sm font-semibold text-[#111827]">Credit Payment History</h3>
                </div>
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F6F7F9] border-b border-[#E2E6EC] text-[#4B5563] font-semibold">
                      <th className="px-5 py-2.5">Date</th>
                      <th className="px-5 py-2.5">Method</th>
                      <th className="px-5 py-2.5">Reference</th>
                      <th className="px-5 py-2.5">Recorded By</th>
                      <th className="px-5 py-2.5 text-right">Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F5]">
                    {customerCreditPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-[#F9FAFB]">
                        <td className="px-5 py-2.5 font-numeric text-[#6B7280] whitespace-nowrap">
                          {new Date(p.createdAt).toLocaleString()}
                        </td>
                        <td className="px-5 py-2.5 font-medium text-[#111827]">
                          {getTenderLabel(p.method)}
                        </td>
                        <td className="px-5 py-2.5 font-numeric text-[#4B5563]">
                          {p.reference || p.note || '—'}
                        </td>
                        <td className="px-5 py-2.5 text-[#6B7280]">{p.operatorName}</td>
                        <td className="px-5 py-2.5 text-right font-numeric font-bold text-[#15803D]">
                          {formatMoney(p.amountCents, sym)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E6EC]">
                <h3 className="text-sm font-semibold text-[#111827]">Purchase History</h3>
              </div>
              {customerSales.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#6B7280]">No receipts linked yet.</div>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <tbody className="divide-y divide-[#F1F3F5]">
                    {customerSales.map((s) => (
                      <tr key={s.id} className="hover:bg-[#F9FAFB]">
                        <td className="px-5 py-3 font-numeric font-semibold text-[#111827]">
                          {s.receiptNo}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#6B7280]">
                          {receiptTime(s)}
                        </td>
                        <td className="px-5 py-3 text-right font-numeric font-bold text-[#111827]">
                          {formatMoney(s.grandTotalCents, s.receipt?.currencySymbol ?? sym)}
                          {s.status !== 'COMPLETED' && <div className="text-xs text-gray-600">
                            {receiptStatus(s)} · Net {formatMoney(history.byInvoice.get(s.id) ?? 0, sym)}
                          </div>}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <a
                            href={buildWhatsAppUrl(
                              selected.phone,
                              formatWhatsAppReceipt(s, db.settings),
                              db.settings.whatsappCountryCode || '94',
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D] hover:underline"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Resend
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Add Customer Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add customer"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingId ? 'Edit Customer Profile' : 'New Customer Profile'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close customer modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Phone (for lookup & WhatsApp)</label>
                <input
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="077-312-7741"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Email (optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Buyer TIN (B2B Tax Invoice)</label>
                  <input
                    value={tinNumber}
                    onChange={(e) => setTinNumber(e.target.value)}
                    placeholder="Optional 9-digit TIN"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Address (optional)</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Preferred EU Size</label>
                  <input
                    type="number" min="15" max="60" step="any"
                    value={euSize}
                    onChange={(e) => setEuSize(e.target.value)}
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">Preferred Width</label>
                  <select
                    value={width}
                    onChange={(e) => setWidth(e.target.value as ShoeWidth)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                  >
                    {ALL_WIDTHS.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Credit Limit ({db.settings.currencyCode}, optional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={!isManager}
                  value={creditLimitInput}
                  onChange={(e) => setCreditLimitInput(e.target.value)}
                  placeholder="e.g. 50000.00 (leave blank for no limit)"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Fit Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Credit Payment Modal */}
      {payingCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Record customer credit payment"
        >
          <form
            onSubmit={handleRecordPayment}
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">Record Credit Payment</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  {payingCustomer.name} · Owed{' '}
                  <span className="font-numeric font-semibold text-[#B45309]">
                    {formatMoney(payingCustomer.creditBalanceCents ?? 0, sym)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingCustomer(null)}
                aria-label="Close credit payment modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Amount Received ({db.settings.currencyCode})
                </label>
                <input
                  required
                  type="text"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full min-h-[42px] px-3 text-base font-bold font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SettlementMethod)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CARD">Card</option>
                  {hasMerchant(db.settings.lankaQrMerchantId, db.settings.lankaQrBankCode) && (
                    <option value="QR">LankaQR</option>
                  )}
                  <option value="KOKO">Koko (3×)</option>
                  <option value="MINTPAY">Mintpay</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Bank / Slip / Receipt Ref (optional)
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. COMB-881203"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Note (optional)</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="Partial wholesale settlement"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setPayingCustomer(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold"
              >
                Confirm Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
