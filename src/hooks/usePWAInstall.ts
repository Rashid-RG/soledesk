import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// The browser can offer installation during setup or sign-in, before either button mounts.
let offer: BeforeInstallPromptEvent | undefined;
const listeners = new Set<() => void>();
const standalone = window.matchMedia('(display-mode: standalone)');
const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
export const desktopCounter = window.location.origin === 'http://127.0.0.1:48761' || window.location.origin === 'http://127.0.0.1:48762';
let installed = desktopCounter || standalone.matches || !!(window.navigator as Navigator & { standalone?: boolean }).standalone;
let busy = false;
let hint = '';
const snapshot = () => ({ isInstalled: installed, isInstallable: !!offer, isIOS, busy, hint, install });
let current = snapshot();
function notify() {
  current = snapshot();
  listeners.forEach(fn => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  offer = event as BeforeInstallPromptEvent;
  hint = '';
  notify();
});
window.addEventListener('appinstalled', () => {
  installed = true;
  offer = undefined;
  hint = '';
  notify();
});
standalone.addEventListener?.('change', event => {
  if (event.matches) { installed = true; notify(); }
});

async function install() {
  if (busy || installed || !offer) return;
  const prompt = offer;
  offer = undefined;
  busy = true;
  notify();
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    hint = choice.outcome === 'accepted' ? 'Waiting for the browser to finish installation.' :
      'Installation cancelled. You can install later from the browser menu.';
  } catch {
    hint = 'Use the install option in the browser menu to try again.';
  } finally {
    busy = false;
    notify();
  }
}

export function usePWAInstall() {
  return useSyncExternalStore(subscribe, () => current);
}
