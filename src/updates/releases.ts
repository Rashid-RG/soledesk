import formats from '../storage/versions.json';

export interface Release {
  worker?: string;
  signature?: string;
  issuer?: string;
  version: string;
  protocol: number;
  schema: number;
  database: number;
  files: Record<string, string>;
}

export interface Selection {
  active: Release;
  previous?: Release;
  trial?: { token: string; target: Release; rollback: boolean; revision: number; shopId: string; client?: string };
}

const prefix = 'soledesk-shell-v1-';
const control = 'soledesk-selection-v1';
const pointer = '/.soledesk/selection';
export const cacheName = (r: Release) => prefix + r.version;

function versionParts(version: string) {
  if (typeof version !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}-test\.\d{1,8}$/.test(version)) {
    throw new Error('Unrecognized TEST version.');
  }
  return version.split(/\.|-test\./).map(Number);
}

export function validateRelease(r: Release) {
  versionParts(r?.version);
  if (r.protocol !== 1 || r.schema !== formats.schema || r.database !== formats.database) {
    throw new Error('This release needs a separate data migration. Keep the current version.');
  }
  if (!r.files?.['/index.html'] || !r.files['/manifest.webmanifest'] ||
      !['js', 'css'].every(ext => Object.keys(r.files).some(path =>
        path.startsWith('/assets/index-') && path.endsWith('.' + ext))) ||
      !Object.entries(r.files).every(([path, digest]) =>
        /^\/[\w./-]+\.(js|css|html|webmanifest|png|svg|jpe?g|webp|woff2?)$/.test(path) &&
        !path.includes('//') && !path.includes('..') && path !== '/sw.js' &&
        !path.includes('/./') && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))) {
    throw new Error('Incomplete app file list. Keep the current version.');
  }
  return r;
}

export function compareRelease(target: Release, active: Release) {
  validateRelease(target);
  validateRelease(active);
  if (active.issuer && target.issuer !== active.issuer) {
    throw new Error('The publisher key does not match. Keep this version and contact support.');
  }
  const parts = versionParts(active.version);
  const delta = versionParts(target.version).map((n, i) => n - parts[i]).find(n => n !== 0);
  if (delta) return Math.sign(delta);
  if (target.version !== active.version || (target.issuer ?? '') !== (active.issuer ?? '') || Object.keys(target.files).length !== Object.keys(active.files).length ||
      Object.entries(target.files).some(([path, hash]) => active.files[path] !== hash)) {
    throw new Error('Different files use the same version number. Keep the current version.');
  }
  return 0;
}

export async function selection(): Promise<Selection | undefined> {
  const response = await (await caches.open(control)).match(pointer);
  if (!response) return;
  const state: Selection = await response.json();
  validateRelease(state.active);
  return state;
}

// One Cache.put is the commit point. Never replace the register database during an app switch.
export async function select(state: Selection) {
  await (await caches.open(control)).put(pointer, Response.json(state));
}

async function download(path: string) {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (response.status !== 200) throw new Error('Could not download ' + path);
  return response;
}

export async function latest() {
  return validateRelease(await (await download('/release.json')).json());
}

async function verify(response: Response | undefined, digest: string, path: string) {
  if (!response?.ok) throw new Error('Missing app file ' + path);
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== digest) {
    throw new Error('App file verification failed for ' + path);
  }
  if (path === '/index.html' && !new TextDecoder().decode(bytes).includes('window.soleFallback')) {
    throw new Error('This app is missing startup recovery.');
  }
}

export async function verifyCache(release: Release) {
  const cache = await caches.open(cacheName(validateRelease(release)));
  for (const [path, hash] of Object.entries(release.files)) {
    await verify(await cache.match(path), hash, path);
  }
}

// Stage under a different name. An interrupted download cannot replace either working copy.
export async function stage(release: Release) {
  validateRelease(release);
  const cache = await caches.open(cacheName(release));
  for (const [path, hash] of Object.entries(release.files)) {
    const response = await download(path);
    await verify(response.clone(), hash, path);
    await cache.put(path, response);
  }
  await verifyCache(release);
}

export async function cleanExcept(...keep: Release[]) {
  const names = keep.map(cacheName);
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix) && !names.includes(name)) await caches.delete(name);
  }
}

export function promote(state: Selection, version: string, token: string): Selection {
  const trial = state.trial;
  if (!trial?.client || trial.token !== token || trial.target.version !== version ||
      compareRelease(trial.target, state.active) !== (trial.rollback ? -1 : 1) ||
      (trial.rollback && (!state.previous || compareRelease(trial.target, state.previous) !== 0))) {
    throw new Error('This update is no longer selected. Reopen SoleDesk.');
  }
  return { active: trial.target, previous: trial.rollback || (trial.target.issuer ?? '') !== (state.active.issuer ?? '') ? undefined : state.active };
}
