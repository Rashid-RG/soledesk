/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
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
import { ManagerPinModal } from './components/ManagerPinModal';
import { ShopSetupWizardModal } from './components/ShopSetupWizardModal';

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
            <h1 className="text-lg font-bold text-[#111827]">Something went wrong</h1>
            <p className="text-xs text-[#6B7280] font-numeric">{this.state.message}</p>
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

const POSShell: React.FC = () => {
  const {
    db,
    loaded,
    activeOperator,
    activeStore,
    switchStore,
    lowStockStyleCount,
    pendingSyncCount,
    isOnline,
    cloudUser,
    isLocked,
    lockCounter,
    unlockWithOperator,
    verifyManagerPin,
    signInCloud,
    updateSettings,
    upsertStore,
    upsertOperator,
    pushToast,
  } = usePOS();

  const [activePage, setActivePage] = useState<NavPage>('register');
  const [labelStyleId, setLabelStyleId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingGate, setPendingGate] = useState<{
    title: string;
    description: string;
    onApproved: () => void;
  } | null>(null);
  const [showSetupWizard, setShowSetupWizard] = useState(false);

  const navigate = (page: NavPage) => {
    if ((page === 'settings' || page === 'suppliers') && activeOperator.role !== 'manager') {
      setMobileNavOpen(false);
      setPendingGate({
        title: 'Manager Approval Required',
        description:
          page === 'settings'
            ? 'Only managers can access multi-store settings, tax rates, and staff accounts.'
            : 'Only managers can manage suppliers and purchase orders.',
        onApproved: () => {
          setActivePage(page);
        },
      });
      return;
    }
    setActivePage(page);
    setMobileNavOpen(false);
  };

  const handleBranchSelect = (nextBranchId: string) => {
    if (nextBranchId === activeStore.id) return;
    if (activeOperator.role !== 'manager') {
      setPendingGate({
        title: 'Manager Approval Required',
        description: 'Switching the active store branch requires a manager PIN.',
        onApproved: () => switchStore(nextBranchId),
      });
      return;
    }
    switchStore(nextBranchId);
  };

  if (!loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F7F9]">
        <div className="text-sm font-medium text-[#4B5563]">Opening local store database…</div>
      </div>
    );
  }

  return (
    <div className="h-screen w-full overflow-hidden flex bg-[#F6F7F9] text-[#111827]">
      {/* Desktop Left Navigation Rail */}
      <aside className="no-print hidden md:flex w-[220px] shrink-0 flex-col bg-white border-r border-[#E2E6EC]">
        <div className="h-[60px] px-5 flex items-center gap-2.5 border-b border-[#E2E6EC]">
          {(activeStore.logoDataUrl || db.settings.companyLogoDataUrl) ? (
            <img
              src={activeStore.logoDataUrl || db.settings.companyLogoDataUrl}
              alt={db.settings.shopName || activeStore.name || 'Store logo'}
              className="max-h-8 max-w-[160px] object-contain"
            />
          ) : (
            <span className="text-lg font-bold font-display tracking-tight text-[#111827] truncate">
              {db.settings.shopName?.trim() || 'SoleDesk'}
            </span>
          )}
        </div>

        <nav aria-label="Primary POS navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            const showLowCount = item.id === 'suppliers' && lowStockStyleCount > 0;
            const showSyncCount = item.id === 'settings' && pendingSyncCount > 0;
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
                  {item.label}
                </span>
                {showLowCount && (
                  <span
                    className="text-[11px] font-numeric font-semibold text-[#B45309]"
                    title={`${lowStockStyleCount} style(s) need restocking`}
                  >
                    {lowStockStyleCount}
                  </span>
                )}
                {showSyncCount && (
                  <span className="text-[11px] font-numeric font-semibold text-[#0F766E]">
                    {pendingSyncCount}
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
                Active Branch
              </label>
              <select
                id="rail-branch-select"
                value={activeStore.id}
                onChange={(e) => handleBranchSelect(e.target.value)}
                className="w-full min-h-[34px] px-2 text-xs font-medium rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] text-[#111827]"
              >
                {db.settings.stores.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.city}
                  </option>
                ))}
              </select>
            </div>
          )}
          <PWAInstallButton />
          <div className="px-2 py-1 text-xs flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-[#111827] truncate">{activeOperator.name}</div>
              <div className="text-[11px] text-[#6B7280] mt-0.5 capitalize">
                {activeOperator.role} · {isOnline ? (cloudUser ? 'Cloud linked' : 'Local ready') : 'Offline'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => lockCounter()}
              title="Lock counter (switch staff PIN)"
              aria-label="Lock counter"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#4B5563] hover:bg-[#F6F7F9] hover:text-[#111827] shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="px-2 text-[10px] text-[#9CA3AF]">RS Nextward</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="no-print md:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-64 max-w-[82vw] bg-white h-full flex flex-col border-r border-[#E2E6EC] z-10">
            <div className="h-[56px] px-4 flex items-center justify-between border-b border-[#E2E6EC]">
              <span className="text-lg font-bold font-display text-[#111827] truncate">
                {db.settings.shopName?.trim() || 'SoleDesk'}
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#4B5563]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile POS navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full min-h-[46px] px-3 flex items-center gap-3 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-[#ECFDF5] text-[#0F766E]'
                        : 'text-[#4B5563] hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#E2E6EC] space-y-2">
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
                Lock Counter ({activeOperator.name})
              </button>
              <div className="px-2 text-[10px] text-[#9CA3AF]">RS Nextward</div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Mobile Compact Header */}
        <header className="no-print md:hidden h-[56px] px-4 bg-white border-b border-[#E2E6EC] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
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
            {activePage}
          </span>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto">
          <Suspense
            fallback={
              <div className="h-full min-h-[240px] flex items-center justify-center text-sm text-[#6B7280]">
                Loading view…
              </div>
            }
          >
            {activePage === 'register' && <RegisterPage />}
            {activePage === 'sales' && <SalesHistoryPage />}
            {activePage === 'exchanges' && <ExchangesPage />}
            {activePage === 'inventory' && (
              <InventoryPage
                onOpenLabelsForStyle={(styleId) => {
                  setLabelStyleId(styleId);
                  setActivePage('labels');
                }}
              />
            )}
            {activePage === 'labels' && <LabelsPage initialStyleId={labelStyleId} />}
            {activePage === 'customers' && <CustomersPage />}
            {activePage === 'suppliers' && <SuppliersPage />}
            {activePage === 'reports' && <ReportsPage />}
            {activePage === 'settings' && <SettingsPage />}
          </Suspense>
        </main>
      </div>

      <OfflineBanner />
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

      {isLocked && !showSetupWizard && (
        <PinLockScreen
          settings={db.settings}
          activeStore={activeStore}
          operators={db.settings.operators}
          onOpenSetup={() => setShowSetupWizard(true)}
          onUnlock={(op) => {
            unlockWithOperator(op);
            if (op.role !== 'manager' && (activePage === 'settings' || activePage === 'suppliers')) {
              setActivePage('register');
            }
          }}
        />
      )}

      {showSetupWizard && (
        <ShopSetupWizardModal
          settings={db.settings}
          activeStore={activeStore}
          cloudUserEmail={cloudUser?.email ?? null}
          onConnectCloud={signInCloud}
          onClose={() => setShowSetupWizard(false)}
          onComplete={({ shopName, branch, lankaQrMerchantId, lankaQrBankCode, manager, cashierPin }) => {
            upsertStore(branch);
            upsertOperator(manager);
            if (cashierPin) {
              const existingCashier = db.settings.operators.find((o) => o.role === 'cashier');
              if (existingCashier) {
                upsertOperator({ ...existingCashier, pin: cashierPin });
              }
            }
            updateSettings({
              shopName,
              lankaQrMerchantId,
              lankaQrMerchantName: shopName,
              lankaQrBankCode,
              lankaQrCity: branch.city,
              setupCompleted: true,
              requirePinLogin: true,
            });
            unlockWithOperator(manager);
            setShowSetupWizard(false);
            setActivePage('register');
            pushToast(`Shop setup complete for ${shopName}`, 'ok');
          }}
        />
      )}
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <POSProvider>
        <POSShell />
      </POSProvider>
    </AppErrorBoundary>
  );
}
