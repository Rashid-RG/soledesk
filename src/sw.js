// Keep the loader independent of release numbers. A new worker never promotes a new app.
import { cacheName, latest, select, selection, stage } from './updates/releases';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    if (await selection()) return;
    const active = await latest();
    await stage(active);
    await select({ active });
  })());
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

async function serve(event, url) {
  const state = await selection();
  if (!state) return new Response('Offline files unavailable. Reopen online without clearing site data.', {status: 503});
  const navigation = event.request.mode === 'navigate';
  const trial = state.trial;
  let release = state.active;
  if (trial && navigation && !trial.client && event.resultingClientId &&
      url.searchParams.get('sole-try') === trial.token) {
    // Consume a one-use ticket. A crash or normal reopen always boots the known-good copy.
    trial.client = event.resultingClientId;
    await select(state);
    release = trial.target;
  } else if (!navigation && trial?.client && event.clientId === trial.client) {
    release = trial.target;
  }
  const path = navigation ? '/index.html' : url.pathname;
  if (!Object.hasOwn(release.files, path)) {
    if (['script', 'style'].includes(event.request.destination)) return Response.error();
    return fetch(event.request);
  }
  const hit = await (await caches.open(cacheName(release))).match(path);
  return hit || new Response('App file missing. Keep shop data and contact support.', { status: 503 });
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/release.json') return;
  // Staging downloads must read the published bytes even when the URL is
  // unchanged (index.html, icons, etc.). Normal navigations stay pinned.
  if (!event.request.destination && event.request.cache === 'no-store') return;
  event.respondWith(serve(event, url));
});
