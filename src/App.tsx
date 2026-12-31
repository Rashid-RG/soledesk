/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useLanguage, LanguagePicker, LanguageProvider } from './i18n/language';
import React, { Suspense, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  LayoutDashboard,
  Boxes,
  FileText,
  Lock,
  Menu,
  ScanBarcode,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { POSProvider, usePOS } from './context/POSContext';
import type { NavPage } from './types/pos';
import { RegisterPage } from './pages/RegisterPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineBanner } from './components/OfflineBanner';
import { ToastStack } from './components/ToastStack';
import { PinLockScreen } from './components/PinLockScreen';
import { Recovery } from './components/Recovery';
import { ManagerPinModal } from './components/ManagerPinModal';
import { canSignIn } from './domain/staff';

const SalesHistoryPage = React.lazy(() =>
  import('./pages/SalesHistoryPage').then((m) => ({ default: m.SalesHistoryPage })),
);
const ExchangesPage = React.lazy(() =>
  import('./pages/ExchangesPage').then((m) => ({ default: m.ExchangesPage })),
);
const InventoryPage = React.lazy(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const LabelsPage = React.lazy(() =>
  import('./pages/LabelsPage').then((m) => ({ default: m.LabelsPage })),
);
const CustomersPage = React.lazy(() =>
  import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })),
);
const SuppliersPage = React.lazy(() =>
  import('./pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })),
);
const BusinessPage = React.lazy(() => import('./pages/BusinessPage'));
const ReportsPage = React.lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SettingsPage = React.lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const NAV_ITEMS: Array<{
  id: NavPage;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'register', label: 'Register', icon: ShoppingCart },
  { id: 'sales', label: 'Invoices', icon: FileText },
  { id: 'exchanges', label: 'Exchanges', icon: ArrowLeftRight },
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'labels', label: 'Labels', icon: ScanBarcode },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'suppliers', label: 'Suppliers', icon: Truck },
  { id: 'business', label: 'Owner dashboard', icon: LayoutDashboard },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F6F7F9] p-6">
          <div className="max-w-md w-full bg-white border border-[#E2E6EC] rounded-xl p-6 space-y-3">
            <h1 className="text-lg font-bold text-[#111827]">SoleDesk could not show this screen</h1>
            <p className="text-sm">If you were taking payment, check Invoices and your drawer or terminal after reloading. Never take the same payment twice.</p>
            <p className="text-sm">Keep this shop profile and its data. If the issue continues, share the error below with support.</p>
            <details className="text-xs break-words"><summary>Error details</summary>{this.state.message}</details>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
            >
              Reload SoleDesk
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const Session: React.FC = () => {
  const [reset, setReset] = useState(false);
  const { isLocked, db, activeStore, unlockWithOperator, backup } = usePOS();
  if (isLocked) {
    if (reset) return <Recovery reset={backup.resetOwner} onCancel={() => setReset(false)} />;
    return <PinLockScreen onReset={backup.canReset ? () => setReset(true) : undefined} settings={db.settings} activeStore={activeStore}
      operators={db.settings.operators.filter(op => canSignIn(op, db.settings))}
      onUnlock={unlockWithOperator} />;
  }
  return <POSShell />;
};

const POSShell: React.FC = () => {
  const {tr} = useLanguage();
  const {
    db,
    activeOperator,
    activeStore,
    switchStore,
    lowStockStyleCount, branchSync,
    backup,
    licensing,
    isOnline,
    lockCounter,
    verifyManagerPin,
    pushToast,
  } = usePOS();

  const [activePage, setActivePage] = useState<NavPage>('register');
  const [settingsTab, setSettingsTab] = useState<'branches' | 'trial' | 'app' | 'license'>('branches');
  const [exchangeSale, setExchangeSale] = useState<string>();
  const [labelStyleId, setLabelStyleId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingGate, setPendingGate] = useState<{
    title: string;
    description: string;
    onApproved: () => void;
  } | null>(null);
  const inPayment = db.heldSales.some(h => h.checkout);
  const owner = activeOperator.role === 'manager' && activeOperator.id === db.settings.ownerOperatorId;

  React.useEffect(() => {
    if (!mobileNavOpen) return;
    const panel = document.getElementById('mobile-navigation');
    const prior = document.activeElement;
    panel?.querySelector('button')?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
      if (event.key !== 'Tab' || !panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>('button:enabled,select:enabled,a[href]'))
        .filter(node => node.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!panel.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', keyboard);
    const closeOnDesktop = () => { if (window.matchMedia('(min-width: 48rem)').matches) setMobileNavOpen(false); };
    window.addEventListener('resize', closeOnDesktop);
    return () => {
      window.removeEventListener('resize', closeOnDesktop);
      window.removeEventListener('keydown', keyboard);
      if (prior instanceof HTMLElement) prior.focus();
    };
  }, [mobileNavOpen]);
  const content = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [activePage]);
  const navigate = (page: NavPage) => {
    if (inPayment) return;
    if (page === 'business' && !owner) return;
    if (page === 'settings' && !owner) {
      setMobileNavOpen(false);
      pushToast('Ask the owner to sign in to manage shop settings.', 'warn');
      return;
    }
    if (page === 'suppliers' && activeOperator.role !== 'manager') {
      setMobileNavOpen(false);
      pushToast('Sign in as a manager to manage suppliers.', 'warn');
      return;
    }
    setSettingsTab('branches');
    setExchangeSale(undefined);
    setActivePage(page);
    setMobileNavOpen(false);
  };

  const handleBranchSelect = (nextBranchId: string) => {
    if (db.settings.network || inPayment || nextBranchId === activeStore.id) return;
    setMobileNavOpen(false);
    if (activeOperator.role !== 'manager') return;
    setExchangeSale(undefined);
    switchStore(nextBranchId);
  };

  return (
    <div className="h-dvh w-full overflow-hidden flex bg-[#F6F7F9] text-[#111827]">
      {/* Desktop Left Navigation Rail */}
      <aside inert={inPayment} className="counter-rail no-print hidden md:flex w-[178px] xl:w-[208px] shrink-0 flex-col bg-white border-r border-[#E2E6EC]">
        <div className="h-[60px] px-5 flex items-center gap-2.5 border-b border-[#E2E6EC]">
          {(activeStore.logoDataUrl || db.settings.companyLogoDataUrl) ? (
            <img
              src={activeStore.logoDataUrl || db.settings.companyLogoDataUrl}
              alt={db.settings.shopName || activeStore.name || 'Store logo'}
              className="max-h-8 max-w-full object-contain"
            />
          ) : (
            <><img src="/icon.svg" alt="" width="30" height="30" /><span className="text-lg font-bold font-display tracking-tight text-[#111827] truncate">
              {db.settings.shopName?.trim() || 'SoleDesk'}
            </span></>
          )}
        </div>

        <nav aria-label="Primary POS navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.filter(item => item.id !== 'business' || owner).map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            const showLowCount = item.id === 'suppliers' && lowStockStyleCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full min-h-[44px] px-3 flex items-center justify-between gap-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#ECFDF5] text-[#0F766E]'
                    : 'text-[#4B5563] hover:bg-[#F6F7F9] hover:text-[#111827]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {tr(item.label)}
                </span>
                {showLowCount && (
                  <span
                    className="text-[11px] font-numeric font-semibold text-[#B45309]"
                    title={`${lowStockStyleCount} style(s) need restocking`}
                  >
                    {lowStockStyleCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#E2E6EC] space-y-2.5">
          {db.settings.stores.length > 0 && (
            <div className="px-1">
              <label htmlFor="rail-branch-select" className="block text-[10px] font-medium text-[#6B7280] mb-1">
                {tr("Active Branch")}
              </label>
              <select
                id="rail-branch-select"
                disabled={!!db.settings.network || activeOperator.role!=='manager'} value={activeStore.id}
                onChange={(e) => handleBranchSelect(e.target.value)}
                className="w-full min-h-[40px] px-2 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] text-[#111827]"
              >
                {db.settings.stores.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.city || b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <LanguagePicker />
          <PWAInstallButton />
          <div className="px-2 py-1 text-xs flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-[#111827] truncate">{activeOperator.name}</div>
              <div className="text-[11px] text-[#6B7280] mt-0.5 capitalize">
                {owner ? tr('Owner') : tr(activeOperator.role === 'manager' ? 'Manager' : 'Cashier')} · {isOnline ? tr('Local ready') : tr('Offline')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => lockCounter()}
              title="Lock counter (switch staff PIN)"
              aria-label={tr('Lock counter')}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#4B5563] hover:bg-[#F6F7F9] hover:text-[#111827] shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="px-2 text-[11px] text-slate-600">RS Nextward</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="no-print md:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside id="mobile-navigation" role="dialog" aria-modal="true" aria-label="Navigation" className="relative w-64 max-w-[82vw] bg-white h-full flex flex-col border-r border-[#E2E6EC] z-10">
            <div className="h-[56px] px-4 flex items-center justify-between border-b border-[#E2E6EC]">
              <span className="text-lg font-bold font-display text-[#111827] truncate">
                {db.settings.shopName?.trim() || 'SoleDesk'}
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={tr('Close navigation menu')}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#4B5563]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile POS navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.filter(item => item.id !== 'business' || owner).map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full min-h-[46px] px-3 flex items-center gap-3 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-[#ECFDF5] text-[#0F766E]'
                        : 'text-[#4B5563] hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {tr(item.label)}
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#E2E6EC] space-y-2">
              <label className="block font-medium text-xs">{tr('Active Branch')}
                <select className="block w-full rounded-lg border min-h-[44px] px-2 mt-1" value={activeStore.id}
                  disabled={!!db.settings.network || activeOperator.role!=='manager'}
                  onChange={e => handleBranchSelect(e.target.value)}>
                  {db.settings.stores.map(branch => <option key={branch.id} value={branch.id}>{branch.code} · {branch.name}</option>)}
                </select>
              </label>
              <LanguagePicker />
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  lockCounter();
                }}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#111827] inline-flex items-center justify-center gap-2 hover:bg-[#F6F7F9]"
              >
                <Lock className="w-3.5 h-3.5" />
                {tr('Lock counter')} ({activeOperator.name})
              </button>
              <div className="px-2 text-[11px] text-slate-600">RS Nextward</div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {db.settings.network && <div className={'text-xs px-3 py-1 '+(branchSync.status.error?'bg-amber-100 text-amber-900':'bg-teal-50 text-teal-900')}>
          {activeStore.code} · {branchSync.status.error ? 'Sync needs attention · Changes saved locally' :
            branchSync.status.busy ? (branchSync.cloud?'Checking cloud…':'Checking shared folder…') : branchSync.status.last ?
              (branchSync.cloud?'Cloud checked ':'Folder checked ')+new Date(branchSync.status.last).toLocaleTimeString() : 'Waiting for branch sync'}
        </div>}
        {/* Mobile Compact Header */}
        <header inert={inPayment} className="no-print md:hidden h-[56px] px-4 bg-white border-b border-[#E2E6EC] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={tr('Open navigation menu')}
              className="min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center rounded-lg text-[#111827]"
            >
              <Menu className="w-5 h-5" />
            </button>
            {(activeStore.logoDataUrl || db.settings.companyLogoDataUrl) ? (
              <img
                src={activeStore.logoDataUrl || db.settings.companyLogoDataUrl}
                alt={db.settings.shopName || activeStore.name || 'Store logo'}
                className="max-h-7 max-w-[120px] object-contain"
              />
            ) : (
              <span className="text-base font-bold font-display text-[#111827] truncate">
                {db.settings.shopName?.trim() || 'SoleDesk'}
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-[#4B5563] capitalize whitespace-nowrap">
            {tr(NAV_ITEMS.find(item => item.id === activePage)?.label ?? '')}
          </span>
        </header>

        {(backup.status.error || (owner && (!backup.canReset || (!backup.status.pending && !backup.status.folder)))) && !inPayment && activePage !== 'settings' && (
            <div role="status" className="no-print bg-amber-50 px-4 py-1.5 text-xs text-amber-900">
              {backup.status.error ? 'Backup needs attention. Changes are saved on this counter.' :
                !backup.canReset ? tr('Set up your owner recovery key.') : tr('Choose a folder for automatic backups.')}
              {owner && <button className="ml-2 font-semibold underline" onClick={() => {
                setSettingsTab('app');
                setActivePage('settings');
              }}>{tr("Open backups")}</button>}
            </div>
          )}
        {licensing.status.message && !inPayment && activePage !== 'settings' &&
          (owner || !licensing.status.allowShift) && (
          <div role="status" className="no-print bg-amber-50 px-4 py-1.5 text-xs text-amber-950">
            <span>{owner ? licensing.status.message : 'Ask the owner to check the subscription before the next shift.'}</span>
            {owner && <button className="ml-2 font-semibold underline" onClick={() => {
              setSettingsTab('license');
              setActivePage('settings');
            }}>Manage license</button>}
          </div>
        )}
        <OfflineBanner />
        <main ref={content} inert={mobileNavOpen} className="flex-1 min-h-0 overflow-y-auto">
          <Suspense
            fallback={
              <div className="h-full min-h-[240px] flex items-center justify-center text-sm text-[#6B7280]">
                Loading view…
              </div>
            }
          >
            {activePage === 'register' && <RegisterPage key={activeStore.id} navigate={navigate}
              openTrial={() => {
                if (!owner || inPayment) return;
                setSettingsTab('trial');
                setActivePage('settings');
              }}
              paused={mobileNavOpen || !!pendingGate} />}
            {activePage === 'sales' && <SalesHistoryPage />}
            {activePage === 'exchanges' && <ExchangesPage key={activeStore.id} initialSale={exchangeSale} />}
            {activePage === 'inventory' && (
              <InventoryPage key={activeStore.id}
                onOpenLabelsForStyle={(styleId) => {
                  setLabelStyleId(styleId);
                  setActivePage('labels');
                }}
              />
            )}
            {activePage === 'labels' && <LabelsPage key={activeStore.id} initialStyleId={labelStyleId} />}
            {activePage === 'customers' && <CustomersPage openReceipt={id => {
              navigate('exchanges');
              setExchangeSale(id);
            }} />}
            {activeOperator.role === 'manager' && activePage === 'suppliers' && <SuppliersPage key={activeStore.id} />}
            {owner && activePage === 'business' && <BusinessPage navigate={navigate} />}
            {activePage === 'reports' && <ReportsPage key={activeStore.id} />}
            {owner && activePage === 'settings' && <SettingsPage key={activeStore.id} initialTab={settingsTab} />}
          </Suspense>
        </main>
      </div>

      <ToastStack />

      {pendingGate && (
        <ManagerPinModal
          title={pendingGate.title}
          description={pendingGate.description}
          verifyPin={verifyManagerPin}
          onApproved={() => {
            const run = pendingGate.onApproved;
            setPendingGate(null);
            run();
          }}
          onClose={() => setPendingGate(null)}
        />
      )}

    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <LanguageProvider>
        <POSProvider>
          <Session />
        </POSProvider>
      </LanguageProvider>
    </AppErrorBoundary>
  );
}
