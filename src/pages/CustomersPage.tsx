import { useLanguage } from '../i18n/language';
import { satellite, duplicatePhones } from '../domain/branches';
import { useShopDay } from '../hooks/useShopDay';
import { Marketing, Promotions } from '../components/CustomerCare';
import { contactNumber, canMarket, creditSchedule, tier } from '../domain/customers';
import { box } from '../domain/stockPlan';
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
import { buildCustomersCsv, downloadCsv, exportDay } from '../domain/csv';

type SettlementMethod = Exclude<TenderMethod, 'CREDIT' | 'STORE_CREDIT'>;

export const CustomersPage: React.FC<{openReceipt: (id:string) => void}> = ({openReceipt}) => {
  const {tr} = useLanguage();
  const { db, activeOperator, saveCustomerAction, deleteCustomer, recordCreditPayment, pushToast } = usePOS();
  const remote=satellite(db.settings);
  const duplicates=useMemo(()=>db.settings.network ? duplicatePhones(db) : new Set<string>(),[db]);
  const isManager = activeOperator.role === 'manager' && !remote;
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
  const [euSize, setEuSize] = useState('');
  const [boxSize, setBoxSize] = useState('');
  const [preferences, setPreferences] = useState('');
  const [consent, setConsent] = useState(false);
  const [days, setDays] = useState('');
  const normalizedPhone = showModal && contactNumber(db, phone);
  const sharedPhone = normalizedPhone && db.customers.some(customer =>
    customer.id !== editingId && contactNumber(db, customer.phone) === normalizedPhone);
  const [original, setOriginal] = useState<Customer>();
  const [saving, setSaving] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const today = useShopDay(db.settings.timezone);
  const schedule = useMemo(() => creditSchedule(db, today), [db, today]);
  const overdueCount = [...schedule.values()].filter(row => row.overdue > 0).length;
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
      if (overdueOnly && !schedule.get(c.id)?.overdue) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [db.customers, query, overdueOnly, schedule]);

  const selected = filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null;

  const credit = selected && schedule.get(selected.id);
  const customerSales = useMemo(
    () => (selected ? db.sales.filter((s) => s.customerId === selected.id)
      .sort((a,b) => b.createdAt.localeCompare(a.createdAt)) : []),
    [db.sales, selected],
  );

  const exchangesBySale = useMemo(() => {
    const map = new Map<string, typeof db.exchanges>();
    for (const x of db.exchanges) {
      if (!map.has(x.originalSaleId)) map.set(x.originalSaleId, []);
      map.get(x.originalSaleId)!.push(x);
    }
    return map;
  }, [db.exchanges]);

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
    setEuSize('');
    setOriginal(undefined);
    setBoxSize('');
    setPreferences('');
    setConsent(false);
    setDays('');
    setWidth('Standard');
    setCreditLimitInput('');
    setNotes('');
    setShowModal(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingId(c.id);
    setOriginal(c);
    setBoxSize(c.boxSize ?? '');
    setPreferences(c.preferences ?? '');
    setConsent(canMarket(db,c));
    setDays(String(c.creditDays ?? ''));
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!name.trim() || !phone.trim()) {
      pushToast('Enter a name and phone number.', 'warn');
      return;
    }
    const now = new Date().toISOString();
    const existing = original;
    const limitCents = creditLimitInput.trim() ? parsePaymentCents(creditLimitInput) : undefined;
    if (limitCents !== undefined && !Number.isSafeInteger(limitCents)) {
      pushToast('Enter a valid credit limit with up to two decimal places.', 'warn');
      return;
    }
    const cust: Customer = {
      id: existing?.id ?? 'cust-' + crypto.randomUUID(),
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      ...(address.trim() ? { address: address.trim() } : {}),
      ...(tinNumber.trim() ? { tinNumber: tinNumber.trim() } : {}),
      boxSize: boxSize.trim() || undefined,
      preferences: preferences.trim() || undefined,
      creditDays: days.trim() ? Number(days) : undefined,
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
    setSaving(true);
    const saved = await saveCustomerAction({kind:'PROFILE', customer:cust, original, consent});
    setSaving(false);
    if (!saved) return;
    setQuery('');
    setOverdueOnly(false);
    setSelectedId(cust.id);
    setShowModal(false);
    setEditingId(null);
  };

  const handleExportCsv = () => {
    downloadCsv(
      `soledesk-customers-${exportDay(db.settings.timezone)}.csv`,
      buildCustomersCsv(db.customers),
    );
    pushToast('Exported customers CSV', 'ok');
  };

  return (
    <div className="workspace-page p-3 sm:p-6 max-w-7xl mx-auto space-y-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            {tr("Customers & Loyalty")}
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Find a customer, review purchases and manage account balances.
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
              {tr("Export CSV")}
            </button>
          )}
          <button
            type="button"
            onClick={openNewCustomer}
            className="min-h-[42px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E]"
          >
            <Plus className="w-4 h-4" />
            {tr("Add Customer")}
          </button>
        </div>
      </div>

      {remote && <p className="p-3 rounded-lg bg-teal-50 text-teal-900 text-sm">Find customers and earn points here. Use the main register for profile changes, point redemption and customer credit.</p>}
      {duplicates.size>0 && <p role="alert" className="p-3 bg-amber-50 text-sm">Shared phone numbers · {duplicates.size}. Verify the right customer before checkout. Balances stay separate.</p>}
      {isManager && <Promotions day={today}/>}
      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
        {/* Directory List */}
        <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[#E2E6EC]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr('Search by phone or name…')}
                aria-label="Search customers"
                className="w-full min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-[#F6F7F9]"
              />
            </div>
          </div>
          {(overdueCount > 0 || overdueOnly) && <button type="button" aria-pressed={overdueOnly}
            onClick={() => setOverdueOnly(!overdueOnly)} className="p-3 w-full text-xs font-bold text-amber-900 bg-amber-50">
            {overdueOnly ? 'Show all customers' : 'Overdue accounts · ' + overdueCount}
          </button>}
          <div className="max-h-60 lg:max-h-[540px] overflow-y-auto divide-y divide-[#F1F3F5]">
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
                      {duplicates.has(contactNumber(db,c.phone)) && <b className="text-amber-800">Verify shared number · </b>}{c.phone} · {c.boxSize || ('EU ' + (c.preferredEuSize ?? '—'))} {c.preferredWidth}
                    </span>
                    {(c.creditBalanceCents ?? 0) > 0 && (
                      <span className="font-semibold text-[#B45309] shrink-0">
                        {schedule.get(c.id)?.overdue ? 'Overdue' : 'Owed'} {formatMoney(schedule.get(c.id)?.overdue || c.creditBalanceCents || 0, sym)}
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
                  <span className="inline-block mt-1 px-2 py-1 text-xs font-bold bg-teal-50 text-teal-800 rounded-lg">{tier(selected)}</span>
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
                    hidden={remote} onClick={() => openEditCustomer(selected)}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:bg-[#F6F7F9]"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {tr("Edit")}
                  </button>
                  {isManager && !db.settings.network && (
                    <button
                      type="button"
                      onClick={() => deleteCustomer(selected.id)}
                      aria-label={`Delete ${selected.name}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}

                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-4 pt-4 border-t border-[#F1F3F5]">
                <div>
                  <div className="text-xs text-[#6B7280]">Preferred Fit</div>
                  <div className="text-sm font-bold font-numeric text-[#111827] mt-0.5">
                    {selected.boxSize || ('EU ' + (selected.preferredEuSize ?? '—'))} · {selected.preferredWidth}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#6B7280]">Loyalty Balance</div>
                  <div className="text-sm font-bold font-numeric text-[#0F766E] mt-0.5">
                    {!!selected.pointsDebt && <span className="block text-xs text-amber-800">Next {selected.pointsDebt} points offset a reversal</span>}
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
                  disabled={!!remote || (selected.creditBalanceCents ?? 0) <= 0}
                  className="min-h-[38px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] disabled:opacity-40"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  {tr("Record Payment")}
                </button>
              </div>

              {credit && (selected.creditBalanceCents ?? 0) > 0 && <div className="text-xs rounded-lg p-3 bg-amber-50 text-amber-950">
                {credit.review ? 'Review account history before following up. The ledger does not match this balance.' :
                  <>
                    {credit.next && <b>{credit.overdue ? formatMoney(credit.overdue,sym) + ' overdue · oldest due ' : 'Next due '}{credit.next}</b>}
                    {credit.undated > 0 && <div>{formatMoney(credit.undated,sym)} without a due date</div>}
                    <p>Reminder only · payments applied to oldest purchases first.</p>
                  </>}
              </div>}
              {!remote && <Marketing key={selected.id} customer={selected} day={today}/>}
              {!!selected.pointsDebt && <p className="text-xs text-amber-800">Refund adjustment · next {selected.pointsDebt} points offset prior redemption.</p>}
              {selected.preferences && <p className="text-sm">Preferences · {selected.preferences}</p>}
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
              <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-x-auto">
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
                <div className="divide-y divide-slate-100">
                  {customerSales.map(s => (
                    <div key={s.id} className="p-4 space-y-2 text-xs text-slate-600">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div><strong className="text-slate-900">{s.receiptNo}</strong> · {receiptTime(s)}</div>
                        <b className="text-sm text-slate-900">{formatMoney(s.grandTotalCents,s.receipt?.currencySymbol ?? sym)}</b>
                      </div>
                      {s.items.map(i => <div key={i.variantId}>
                        {i.qty} × {i.brand} {i.styleName} · {i.colorway} · {box(i)} · {i.width}
                        {!!i.returnedQty && <b> · {i.returnedQty} returned</b>}
                      </div>)}
                      {s.status !== 'COMPLETED' && <div>{receiptStatus(s)} · Net {formatMoney(history.byInvoice.get(s.id) ?? 0,sym)}</div>}
                      {s.promotion && <div>{s.promotion.title} · {s.promotion.bps / 100}% off</div>}
                      {s.status !== 'VOIDED' && <div>Earned {s.loyaltyPointsEarned ?? 0} pts · Redeemed {s.loyaltyPointsRedeemed ?? 0} pts
                        {s.creditDueDay && ' · Original credit due ' + s.creditDueDay}</div>}
                      {exchangesBySale.get(s.id)?.map(x => <div key={x.id}>
                        {x.exchangeNo} · {x.type.replaceAll('_',' ')} · {x.pointsDelta ?? '—'} pts
                        {x.replacementLines.map(i => <div key={i.variantId}>{i.qty} × {i.styleName} · {i.colorway} · {box(i)}</div>)}
                      </div>)}
                      <div className="flex gap-4 items-center flex-wrap">
                        <button className="min-h-9 font-semibold text-teal-800" onClick={() => openReceipt(s.id)}>Exchange or warranty</button>
                        <a target="_blank" rel="noopener noreferrer" className="font-semibold inline-flex gap-1 text-green-700"
                          href={buildWhatsAppUrl(selected.phone,formatWhatsAppReceipt(s, db.settings),db.settings.whatsappCountryCode || '94')}>
                          <MessageCircle className="size-4"/>Resend receipt
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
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
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl max-h-full overflow-y-auto"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">
                {tr(editingId ? 'Edit Customer Profile' : 'New Customer Profile')}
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
              {!editingId && <p className="text-teal-900">{tr('Only name and phone are required. Add fit and account details when needed.')}</p>}
              <div>
                <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-0">{tr('Full Name')}</label>
                <input id="customer-profile-0"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-1">{tr('Phone (for lookup & WhatsApp)')}</label>
                <input id="customer-profile-1"
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => {setPhone(e.target.value); setConsent(false);}}
                  placeholder="077-312-7741"
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              {sharedPhone && <p role="alert" className="text-amber-900 bg-amber-50 p-3 rounded-lg">
                {tr('This number is already on file. Check the existing profile before saving.')}
              </p>}
              <div>
                <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-2">{tr('Email (optional)')}</label>
                <input id="customer-profile-2"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-3">Buyer TIN (B2B Tax Invoice)</label>
                  <input id="customer-profile-3"
                    value={tinNumber}
                    onChange={(e) => setTinNumber(e.target.value)}
                    placeholder="Optional 9-digit TIN"
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-4">{tr('Address (optional)')}</label>
                  <input id="customer-profile-4"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Colombo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                  />
                </div>
              </div>
              <label className="flex gap-2 items-start">
                <input type="checkbox" disabled={remote} checked={consent} onChange={e => setConsent(e.target.checked)}/>
                {tr('Customer agreed to receive WhatsApp offers at this number')}
              </label>
              <label className="block">{tr('Preferred box size')}
                <input maxLength={40} value={boxSize} onChange={e => setBoxSize(e.target.value)} placeholder="UK 6½, US W 8 or 7/8"
                  className="w-full mt-1 min-h-10 px-3 rounded-lg border border-slate-200"/>
              </label>
              <label className="block">{tr('Brand, colour or style preferences')}
                <input maxLength={160} value={preferences} onChange={e => setPreferences(e.target.value)}
                  className="w-full mt-1 min-h-10 px-3 rounded-lg border border-slate-200"/>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-5">Preferred EU Size</label>
                  <input id="customer-profile-5"
                    type="number" min="15" max="60" step="any"
                    value={euSize}
                    onChange={(e) => setEuSize(e.target.value)}
                    className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-6">Preferred Width</label>
                  <select id="customer-profile-6"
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
              <label className="block">Credit days for new invoices
                <input type="number" min="0" max="365" disabled={!isManager} value={days} onChange={e => setDays(e.target.value)}
                  placeholder="Leave blank for no due date" className="w-full mt-1 min-h-10 px-3 rounded-lg border border-slate-200"/>
              </label>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1" htmlFor="customer-profile-7">Fit Notes</label>
                <textarea id="customer-profile-7"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div className="sticky bottom-0 flex justify-end gap-2 px-4 py-3 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white font-medium"
              >
                {tr("Cancel")}
              </button>
              <button
                type="submit" disabled={saving}
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold"
              >
                {tr("Save Customer")}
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
            className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl max-h-full overflow-y-auto"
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
                  <option value="CASH">{tr("Cash")}</option>
                  <option value="BANK_TRANSFER">{tr("Bank Transfer")}</option>
                  <option value="CARD">{tr("Card")}</option>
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
                {tr("Cancel")}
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
