/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useLanguage, LanguageProvider } from './i18n/language';
import React, { Suspense, useState } from 'react';
import { POSProvider, usePOS } from './context/POSContext';
import type { NavPage } from './types/pos';
import { RegisterPage } from './pages/RegisterPage';
import { CounterFrame } from './components/CounterFrame';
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
    branchSync,
    backup,
    licensing,
    verifyManagerPin,
    pushToast,
  } = usePOS();

  const [activePage, setActivePage] = useState<NavPage>('register');
  const [settingsTab, setSettingsTab] = useState<'branches' | 'trial' | 'app' | 'license'>('branches');
  const [exchangeSale, setExchangeSale] = useState<string>();
  const [labelDelivery, setLabelDelivery] = useState<string>();
  const [labelStyleId, setLabelStyleId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pendingGate, setPendingGate] = useState<{
    title: string;
    description: string;
    onApproved: () => void;
  } | null>(null);
  const inPayment = db.heldSales.some(h => h.checkout);
  const owner = activeOperator.role === 'manager' && activeOperator.id === db.settings.ownerOperatorId;

  const content = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [activePage]);
  const navigate = (page: NavPage) => {
    if (inPayment) return;
    if (page === 'business' && !owner) return;
    if (page === 'settings' && !owner) {
      setDrawerOpen(false);
      pushToast('Ask the owner to sign in to manage shop settings.', 'warn');
      return;
    }
    if (page === 'suppliers' && activeOperator.role !== 'manager') {
      setDrawerOpen(false);
      pushToast('Sign in as a manager to manage suppliers.', 'warn');
      return;
    }
    setSettingsTab('branches');
    setExchangeSale(undefined);
    setLabelDelivery(undefined);
    setActivePage(page);
    setDrawerOpen(false);
  };

  const handleBranchSelect = (nextBranchId: string) => {
    if (db.settings.network || inPayment || nextBranchId === activeStore.id) return;
    setDrawerOpen(false);
    if (activeOperator.role !== 'manager') return;
    setExchangeSale(undefined);
    setLabelDelivery(undefined);
    switchStore(nextBranchId);
  };

  return (
    <>
      <CounterFrame active={activePage} owner={owner} inPayment={inPayment} navigate={navigate}
        changeBranch={handleBranchSelect} open={drawerOpen} setOpen={setDrawerOpen}>
        {db.settings.network && <div className={'text-xs px-3 py-1 '+(branchSync.status.error?'bg-amber-100 text-amber-900':'bg-teal-50 text-teal-900')}>
          {activeStore.code} · {branchSync.status.error ? 'Sync needs attention · Changes saved locally' :
            branchSync.status.busy ? (branchSync.cloud?'Checking cloud…':'Checking shared folder…') : branchSync.status.last ?
              (branchSync.cloud?'Cloud checked ':'Folder checked ')+new Date(branchSync.status.last).toLocaleTimeString() : 'Waiting for branch sync'}
        </div>}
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
        <main ref={content} inert={drawerOpen} className="counter-work flex-1 min-h-0 overflow-y-auto" data-page={activePage}>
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
              paused={drawerOpen || !!pendingGate} />}
            {activePage === 'sales' && <SalesHistoryPage />}
            {activePage === 'exchanges' && <ExchangesPage key={activeStore.id} initialSale={exchangeSale} />}
            {activePage === 'inventory' && (
              <InventoryPage key={activeStore.id}
                onOpenLabelsForStyle={(styleId) => {
                  setLabelDelivery(undefined);
                  setLabelStyleId(styleId);
                  setActivePage('labels');
                }}
              />
            )}
            {activePage === 'labels' && <LabelsPage key={activeStore.id} initialStyleId={labelStyleId} initialDelivery={labelDelivery} />}
            {activePage === 'customers' && <CustomersPage openReceipt={id => {
              navigate('exchanges');
              setExchangeSale(id);
            }} />}
            {activeOperator.role === 'manager' && activePage === 'suppliers' && <SuppliersPage key={activeStore.id}
              openDelivery={id=>{setLabelStyleId(null);setLabelDelivery(id);setActivePage('labels');}} />}
            {owner && activePage === 'business' && <BusinessPage navigate={navigate} />}
            {activePage === 'reports' && <ReportsPage key={activeStore.id} />}
            {owner && activePage === 'settings' && <SettingsPage key={activeStore.id} initialTab={settingsTab} />}
          </Suspense>
        </main>
      </CounterFrame>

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

    </>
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
