import { verifyRelease } from './signed';
import { issuer } from '../storage/licensing';
import { cleanExcept, compareRelease, promote, select, selection, stage, verifyCache,
  type Release, type Selection } from './releases';

declare const __SOLE_VERSION__: string;
export const appVersion = typeof __SOLE_VERSION__ === 'string' ? __SOLE_VERSION__ : 'development';
let ticket: string | null = null;
export const onTrial = () => !!ticket;

export async function startLoader() {
  if (!window.isSecureContext || !navigator.serviceWorker || !window.caches) {
    throw new Error('Open SoleDesk over HTTPS in Edge or Chrome with storage enabled.');
  }
  const worker = navigator.serviceWorker;
  if (!worker.controller) {
    await worker.register('/sw.js', { updateViaCache: 'none' });
    await worker.ready;
    if (!worker.controller) {
      await new Promise<void>(resolve => worker.addEventListener('controllerchange', () => resolve(), { once: true }));
    }
  }
  const state = await selection();
  const token = new URL(location.href).searchParams.get('sole-try');
  if (state?.trial?.client && token === state.trial.token && state.trial.target.version === appVersion) {
    if ((state.trial.target.issuer ?? '') !== issuer) throw new Error('Unexpected publisher key.');
    await verifyRelease(state.trial.target,issuer);
    ticket = token;
    await verifyCache(state.trial.target);
    // Load every lazy counter page from the candidate before promoting it.
    await Promise.all([
      import('../pages/SettingsPage'), import('../pages/ReportsPage'), import('../pages/InventoryPage'),
      import('../pages/LabelsPage'), import('../pages/CustomersPage'), import('../pages/SuppliersPage'),
      import('../pages/ExchangesPage'), import('../pages/SalesHistoryPage'),
    ]);
    return;
  }
  if (!state || (state.active.issuer ?? '') !== issuer || state.active.version !== appVersion) {
    throw new Error('The selected app version differs from this page. Close all SoleDesk windows and reopen normally.');
  }
  if (token) {
    stopWatchdog();
    history.replaceState(null, '', '/?update=interrupted');
  }
}

function stopWatchdog() {
  clearTimeout((window as Window & { soleFallback?: number }).soleFallback);
}

// Called only after the sign-in screen mounts with the register writer lock.
export async function confirmStartup(revision: number, shopId?: string) {
  if (!ticket) return;
  const state = await selection();
  if (!state?.trial || state.trial.revision !== revision || state.trial.shopId !== shopId) {
    throw new Error('Unexpected register during update.');
  }
  const next = promote(state, appVersion, ticket);
  await select(next);
  stopWatchdog();
  ticket = null;
  history.replaceState(null, '', '/');
  void cleanExcept(next.active, ...(next.previous ? [next.previous] : [])).catch(() => {});
}

export async function workingRelease() {
  const state = await selection();
  if (!navigator.serviceWorker.controller || !state || (state.active.issuer ?? '') !== issuer || state.active.version !== appVersion) {
    throw new Error('Reopen the installed app before updating.');
  }
  return state;
}

export async function switchRelease(target: Release, rollback: boolean,
  revision: number, shopId: string, ready: () => Promise<void>, onboardingKey = '') {
  const state = await workingRelease();
  if (rollback) {
    if (!state.previous || compareRelease(target, state.previous) !== 0 ||
        compareRelease(target, state.active) !== -1) throw new Error('Previous version unavailable.');
  } else if (compareRelease(target, state.active) !== 1) {
    throw new Error('Select a newer release.');
  }
  // The owner can pin a separately supplied public key on first enrollment only.
  await verifyRelease(target,issuer || (!rollback && target.issuer ? onboardingKey : ''));
  if (target.issuer && target.worker!==state.active.worker) throw Error('Service worker change requires a separate upgrade.');
  await verifyCache(state.active);
  if (rollback) await verifyCache(target);
  else {
    await cleanExcept(state.active, ...(state.previous ? [state.previous] : []));
    await stage(target);
  }
  await ready();
  const token = crypto.randomUUID();
  const trial: Selection['trial'] = { token, target, rollback, revision, shopId };
  await select({ ...state, trial });
  location.replace('/?sole-try=' + token);
}
