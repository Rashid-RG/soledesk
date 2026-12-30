// Only signed TEST documents cross the boundary between the counter and issuer.
// Sign the original bytes. Never verify re-serialized input or trust a key in a grant.
const utf8 = new TextEncoder();
const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
const signature = { name: 'ECDSA', hash: 'SHA-256' };
export const DAY = 86400000;
export const TRIAL = 30 * DAY;
export const GRACE = 7 * DAY;
export const CLOCK_SKEW = 5 * 60000;
export const REQUEST = 'SoleDesk.TEST.request.v1';
export const LICENSE = 'SoleDesk.TEST.license.v1';
export type Plan = 'monthly' | 'annual';
export interface Grant {
  type: typeof LICENSE;
  shop: string;
  device: string;
  subscription: string;
  serial: number;
  transferSerial: number;
  plan: Plan;
  status: 'active' | 'cancelled' | 'retired';
  issued: number;
  until: number;
}
export interface Device {
  keys: CryptoKeyPair;
  publicKey: string;
  started: number;
  seen: number;
  replacement: boolean;
  serial: number;
  document?: string;
}
export interface RequestBody {
  type: typeof REQUEST;
  shop: string;
  device: string;
  issuer: string;
  installed: number;
}
export const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const b64 = (buffer: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
async function publicKey(key: string) {
  return crypto.subtle.importKey('spki', Uint8Array.from(atob(key), c => c.charCodeAt(0)), algorithm, false, ['verify']);
}

export async function createDevice(replacement: boolean, now = Date.now()): Promise<Device> {
  const keys = await crypto.subtle.generateKey(algorithm, false, ['sign', 'verify']) as CryptoKeyPair;
  return { keys, publicKey: b64(await crypto.subtle.exportKey('spki', keys.publicKey)),
    started: now, seen: now, replacement, serial: 0 };
}

export async function signDocument(payload: Grant | RequestBody, key: CryptoKey) {
  const body = JSON.stringify(payload);
  return JSON.stringify({ body, signature: b64(await crypto.subtle.sign(signature, key, utf8.encode(body))) });
}

async function decode(document: string, trusted?: string) {
  try {
    if (document.length > 8192) throw new Error();
    const file = JSON.parse(document);
    if (typeof file.body !== 'string' || typeof file.signature !== 'string') throw new Error();
    const body = JSON.parse(file.body);
    const sig = Uint8Array.from(atob(file.signature), c => c.charCodeAt(0));
    if (!validId(body.shop) || typeof body.device !== 'string' || sig.length !== 64 ||
        !await crypto.subtle.verify(signature, await publicKey(trusted ?? body.device), sig, utf8.encode(file.body))) {
      throw new Error();
    }
    return body;
  } catch {
    throw new Error('Cannot verify the signed file. Check the issuer and select the original file.');
  }
}

export async function activationRequest(device: Device, shop: string, issuer: string) {
  if (!validId(shop) || !issuer) throw new Error('Set up recovery and the TEST issuer first.');
  return signDocument({ type: REQUEST, shop, device: device.publicKey, issuer, installed: device.serial }, device.keys.privateKey);
}

export async function verifyRequest(document: string, issuer: string): Promise<RequestBody> {
  const body = await decode(document);
  if (body.type !== REQUEST || body.issuer !== issuer || !Number.isSafeInteger(body.installed) || body.installed < 0) throw new Error('Request belongs to a different issuer.');
  return body;
}

export async function verifyGrant(document: string, issuer: string, shop: string, device: string): Promise<Grant> {
  if (!issuer) throw new Error('TEST issuer not configured.');
  const g = await decode(document, issuer);
  if (g.type !== LICENSE || !validId(g.subscription) || !Number.isSafeInteger(g.serial) || g.serial < 1 ||
      !Number.isSafeInteger(g.transferSerial) || g.transferSerial < 1 || g.transferSerial > g.serial ||
      !['monthly', 'annual'].includes(g.plan) || !['active', 'cancelled', 'retired'].includes(g.status) ||
      ![g.issued, g.until].every(n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 - GRACE)) {
    throw new Error('Unsupported subscription details.');
  }
  if (g.shop !== shop) throw new Error('License belongs to another shop.');
  if (g.device !== device) throw new Error('License belongs to another device. Request a replacement.');
  return g;
}

export async function reviewGrant(document: string, issuer: string, shop: string, device: Device, now = Date.now()) {
  const grant = await verifyGrant(document, issuer, shop, device.publicKey);
  if (grant.serial <= device.serial) throw new Error('This license is already installed or has been superseded.');
  if (device.document) {
    const previous = await verifyGrant(device.document, issuer, shop, device.publicKey);
    if (previous.serial !== device.serial || previous.status === 'retired' ||
        grant.subscription !== previous.subscription || grant.issued < previous.issued ||
        grant.until < previous.until || (grant.status === 'retired'
          ? grant.transferSerial !== grant.serial : grant.transferSerial !== previous.transferSerial)) {
      throw new Error('License history mismatch. Check the original subscription and device.');
    }
  }
  if (now + CLOCK_SKEW < device.seen || grant.issued > now + CLOCK_SKEW) throw new Error('Check this counter’s date and time before activation.');
  return grant;
}

export interface Access {
  label: string;
  message: string;
  allowShift: boolean;
  until?: number;
}
export const dateLabel = (time: number) => new Date(time).toLocaleString('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo',
}) + ' SL time';

export function access(device: Device, grant?: Grant, now = Date.now()): Access {
  const denied = (label: string, message: string) => ({ label, message, allowShift: false });
  if (now + CLOCK_SKEW < device.seen || (grant && grant.issued > now + CLOCK_SKEW)) {
    return denied('Check clock', 'Correct the date and time before opening a new shift.');
  }
  if (grant?.status === 'retired') return denied('Device retired', 'Use the replacement counter.');
  if (!grant && device.replacement) return denied('Replacement needed', 'Request a license for this recovered counter.');
  const until = grant?.until ?? device.started + TRIAL;
  const days = Math.ceil((until - now) / DAY);
  if (days > 0) {
    const cancelled = grant?.status === 'cancelled';
    const label = !grant ? 'TEST trial' : cancelled ? 'Ending' : 'Active';
    const message = cancelled ? 'Subscription ends on ' + dateLabel(until) + '.' :
      days <= 14 ? (grant ? 'Renew' : 'Activate') + ' within ' + days + (days === 1 ? ' day.' : ' days.') : '';
    return { label, message, until, allowShift: true };
  }
  if (grant?.status === 'active' && now < until + GRACE) {
    return { label: 'Renewal grace', message: 'Renew before ' + dateLabel(until + GRACE) + '.',
      until, allowShift: true };
  }
  return { ...denied('Expired', 'Activate or renew before opening a new shift.'), until };
}
