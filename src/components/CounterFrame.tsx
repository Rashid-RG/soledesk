import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight, BarChart3, Boxes, ChevronsLeft, ChevronsRight, FileText,
  LayoutDashboard, Lock, Menu, PanelLeftClose, PanelLeftOpen, ScanBarcode,
  Settings, ShoppingCart, Store, Truck, Users, X,
} from 'lucide-react';
import { usePOS } from '../context/POSContext';
import { LanguagePicker, useLanguage } from '../i18n/language';
import type { NavPage } from '../types/pos';
import { PWAInstallButton } from './PWAInstallButton';

const groups = [
  { title: 'Sales counter', items: [
    { id: 'register', label: 'Register', icon: ShoppingCart },
    { id: 'sales', label: 'Invoices', icon: FileText },
    { id: 'exchanges', label: 'Exchanges', icon: ArrowLeftRight },
    { id: 'customers', label: 'Customers', icon: Users },
  ] },
  { title: 'Stock & supply', items: [
    { id: 'inventory', label: 'Inventory', icon: Boxes },
    { id: 'labels', label: 'Labels', icon: ScanBarcode },
    { id: 'suppliers', label: 'Suppliers', icon: Truck },
  ] },
  { title: 'Management', items: [
    { id: 'business', label: 'Owner dashboard', icon: LayoutDashboard },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ] },
] as const;

type Mode = 'expanded' | 'compact' | 'hidden';
const pages = groups.flatMap(g => [...g.items]);
const preference = 'soledesk.ui.sidebar';

function readMode(): Mode {
  try {
    const mode = localStorage.getItem(preference);
    if (mode === 'compact' || mode === 'hidden') return mode;
  } catch { /* Use the default when device preferences are unavailable. */ }
  return 'expanded';
}

interface Props {
  active: NavPage;
  owner: boolean;
  inPayment: boolean;
  navigate: (page: NavPage) => void;
  changeBranch: (id: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: React.ReactNode;
}

function Drawer({ close, children }: { close: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    // Keep the close button first, even when a menu item was focused before resizing.
    panel.querySelector('button')?.focus();
    const desktop = matchMedia('(min-width: 48rem)');
    desktop.addEventListener('change', close);
    return () => {
      desktop.removeEventListener('change', close);
      panel.close();
    };
  }, [close]);
  return <dialog id="mobile-navigation" ref={dialog} aria-label="Navigation" className="counter-rail no-print"
    onCancel={close} onClick={event => {
      if (event.target === dialog.current && event.clientX >= dialog.current.getBoundingClientRect().right) close();
    }}>
    {children}
  </dialog>;
}

export function CounterFrame({ active, owner, inPayment, navigate, changeBranch, open, setOpen, children }: Props) {
  const { db, activeOperator, activeStore, isOnline, lowStockStyleCount, lockCounter } = usePOS();
  const { tr } = useLanguage();
  const [mode, setMode] = useState<Mode>(readMode);
  const compact = mode === 'compact';
  const hidden = mode === 'hidden';
  const close = React.useCallback(() => setOpen(false), [setOpen]);
  const toggle = useRef<HTMLButtonElement>(null);
  const [tip, setTip] = useState<{ text: string; top: number }>();
  const choose = (next: Mode) => {
    setTip(undefined);
    setMode(next);
    close();
    try { localStorage.setItem(preference, next); } catch { /* Keep this session usable. */ }
    requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
  };

  const shop = db.settings.shopName?.trim() || activeStore.name;
  const logo = activeStore.logoDataUrl || db.settings.companyLogoDataUrl;
  const role = owner ? 'Owner' : activeOperator.role === 'manager' ? 'Manager' : 'Cashier';
  const branch = (id: string) => (
    <label htmlFor={id} className="counter-branch">
      <Store size={17} aria-hidden="true" />
      <span className="sr-only">{tr('Active Branch')}</span>
      <select id={id} disabled={!!db.settings.network || activeOperator.role !== 'manager' || inPayment}
        title={activeStore.code + ' · ' + activeStore.name}
        value={activeStore.id} onChange={event => changeBranch(event.target.value)}>
        {db.settings.stores.map(b => <option key={b.id} value={b.id}>{b.code} — {b.city || b.name}</option>)}
      </select>
    </label>
  );

  const brand = <div className="counter-brand">
    <img src="/icon.svg" alt="" width="34" height="34" />
    <div><strong>SoleDesk</strong><span>RS Nextward</span></div>
  </div>;

  function navigation(drawer: boolean) {
    const icons = !drawer && compact;
    return <nav aria-label={drawer ? 'Mobile POS navigation' : 'Primary POS navigation'}
      onScroll={() => setTip(undefined)} onKeyDown={e => { if (e.key === 'Escape') setTip(undefined); }}>
      {groups.map(group => (
        <div key={group.title} role="group" aria-label={tr(group.title)}>
          <div className="counter-group" aria-hidden="true">{tr(group.title)}</div>
          {group.items.map(({ id, label, icon: Icon }) => {
            if (id === 'business' && !owner) return null;
            const count = id === 'suppliers' ? lowStockStyleCount : 0;
            const restock = count > 0 ? count + ' ' + tr('styles need restocking') : '';
            const name = tr(label);
            const show = (event: React.SyntheticEvent<HTMLButtonElement>) => {
              if (!icons) return;
              const rect = event.currentTarget.getBoundingClientRect();
              setTip({ text: restock ? name + ' · ' + restock : name, top: rect.top + rect.height / 2 });
            };
            return <button key={id} type="button" aria-current={id === active ? 'page' : undefined}
              aria-label={name} aria-description={restock || undefined}
              onMouseEnter={show} onMouseLeave={() => setTip(undefined)}
              onFocus={show} onBlur={() => setTip(undefined)}
              onClick={() => { setTip(undefined); navigate(id); }}>
              <Icon size={19} aria-hidden="true" />
              {!icons && <span>{name}</span>}
              {restock && <span className="counter-count" title={restock}>{count > 99 ? '99+' : count}</span>}
            </button>;
          })}
        </div>
      ))}
    </nav>;
  }

  const toggleLabel = tr(hidden ? 'Open navigation menu' : compact ? 'Expand sidebar' : 'Compact sidebar');
  return (
    <div className="counter-shell flex h-dvh w-full overflow-hidden" data-sidebar={mode}>
      {!hidden && <aside inert={inPayment} className="counter-rail no-print hidden md:flex">
        {brand}
        {navigation(false)}
        <div className="counter-foot">
          {!compact && <PWAInstallButton />}
          <button type="button" className="hide-rail" onClick={() => choose('hidden')}
            title={tr('Hide sidebar')} aria-label={tr('Hide sidebar')}>
            <PanelLeftClose size={19} />{!compact && tr('Hide sidebar')}
          </button>
        </div>
        {tip && compact && !inPayment &&
          <div role="tooltip" className="counter-tip" style={{ top: tip.top }}>{tip.text}</div>}
      </aside>}

      {open && !inPayment && <Drawer close={close}>
        <div className="flex items-center justify-between pr-2">
          {brand}
          <button type="button" className="counter-icon" aria-label={tr('Close navigation menu')} onClick={close}><X size={20}/></button>
        </div>
        {navigation(true)}
        <div className="drawer-tools">
          <div className="hidden md:grid gap-1">
            <button onClick={() => choose('expanded')}><PanelLeftOpen size={18}/>{tr('Expand sidebar')}</button>
            <button onClick={() => choose('compact')}><ChevronsLeft size={18}/>{tr('Compact sidebar')}</button>
          </div>
          <div className="grid md:hidden gap-2">{branch('drawer-branch-select')}<LanguagePicker /></div>
          <PWAInstallButton />
          <button onClick={() => { close(); lockCounter(); }}><Lock size={16}/>{tr('Lock counter')} ({activeOperator.name})</button>
        </div>
      </Drawer>}

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <header className="counter-bar no-print" inert={inPayment}>
          <button className="counter-icon hidden md:grid" ref={toggle} aria-label={toggleLabel} title={toggleLabel}
            aria-expanded={hidden ? open : !compact} aria-haspopup={hidden ? 'dialog' : undefined}
            onClick={() => hidden ? setOpen(true) : choose(compact ? 'expanded' : 'compact')}>
            {hidden ? <Menu size={21}/> : compact ? <ChevronsRight size={20}/> : <ChevronsLeft size={20}/>}
          </button>
          <button className="counter-icon grid md:hidden" aria-label={tr('Open navigation menu')}
            aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}><Menu size={21}/></button>
          <div className="counter-shop">
            {logo && <img src={logo} alt="" className="object-contain max-w-16 max-h-8" />}
            <div className="min-w-0">
              <strong className="block truncate" title={shop}>{shop}</strong>
              <span className="block truncate md:hidden">{activeStore.code} · {tr(pages.find(i => i.id === active)?.label ?? '')}</span>
              {mode !== 'expanded' && <span className="hidden md:block truncate">SoleDesk · RS Nextward</span>}
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2">
            {branch('rail-branch-select')}
            <LanguagePicker />
            {compact && <PWAInstallButton />}
          </div>
          <div className="counter-person">
            <strong className="block truncate" title={activeOperator.name}>{activeOperator.name}</strong>
            <span className="block truncate"><i data-online={isOnline}/>{tr(role)}<span className="connection-label"> · {tr(isOnline ? 'Local ready' : 'Offline')}</span></span>
          </div>
          <button type="button" className="counter-icon grid" onClick={() => lockCounter()}
            aria-label={tr('Lock counter')} title={tr('Lock counter')}><Lock size={17}/></button>
        </header>
        {children}
      </div>
    </div>
  );
}
