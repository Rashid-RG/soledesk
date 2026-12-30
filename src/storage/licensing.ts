import { access, activationRequest, reviewGrant, verifyGrant, verifyRequest, type Access, type Grant } from '../domain/license';
import { licenseDevice } from './idbStore';

declare const __SOLE_ISSUER__: string;
export const issuer = typeof __SOLE_ISSUER__ === 'string' ? __SOLE_ISSUER__ : '';

export interface LicenseStatus extends Access {
  grant?: Grant;
  replacement?: boolean;
  deviceLabel?: string;
}
export const evaluation: LicenseStatus = {
  label: 'TEST evaluation', message: '', allowShift: true,
};
export const unavailable: LicenseStatus = {
  label: 'License unavailable', message: 'Ask the owner to check licensing before opening another shift.', allowShift: false,
};

export async function checkLicense(shop?: string, trusted = issuer): Promise<LicenseStatus> {
  const device = await licenseDevice(!!trusted);
  if (!device) return evaluation;
  if (!trusted || !Number.isSafeInteger(device.started) || !Number.isSafeInteger(device.seen) ||
      device.seen < device.started || device.keys.privateKey.extractable || !Number.isSafeInteger(device.serial) || device.serial < 0) return unavailable;
  let grant: Grant | undefined;
  if (device.document) {
    if (!shop) return unavailable;
    grant = await verifyGrant(device.document, trusted, shop, device.publicKey);
    if (grant.serial !== device.serial) return unavailable;

  } else if (device.serial !== 0) return unavailable;
  if (shop) await verifyRequest(await activationRequest(device, shop, trusted), trusted);
  return { ...access(device, grant), grant, replacement: device.replacement && !grant,
    deviceLabel: device.publicKey.slice(-14, -2) };
}

export async function requestLicense(shop: string) {
  const device = await licenseDevice(!!issuer);
  if (!device) throw new Error('This TEST build has no issuer.');
  return activationRequest(device, shop, issuer);
}

export async function inspectLicense(document: string, shop: string, trusted = issuer) {
  const device = await licenseDevice(!!trusted);
  if (!device || device.keys.privateKey.extractable || (!device.document && device.serial !== 0) ||
      !Number.isSafeInteger(device.seen) || device.seen < device.started) throw new Error('Check registered counter.');
  const grant = await reviewGrant(document, trusted, shop, device);
  await verifyRequest(await activationRequest(device, shop, trusted), trusted);
  return { grant, change: { publicKey: device.publicKey, previous: device.serial, serial: grant.serial,
    document, seen: Date.now() } };
}
