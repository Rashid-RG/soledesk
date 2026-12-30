import { readFileSync } from 'node:fs';
import { createPublicKey } from 'node:crypto';

// Builds only accept a public PEM. Never read the issuer vault into a frontend bundle.
export function buildIssuer() {
  const path = process.env.SOLEDESK_LICENSE_PUBLIC_KEY;
  if (path === undefined) return '';
  const pem = readFileSync(path, 'utf8').trim();
  if (!/^-----BEGIN PUBLIC KEY-----[a-zA-Z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(pem)) {
    throw new Error('Expected only a public P-256 PEM file.');
  }
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error('Expected a P-256 public key.');
  }
  return key.export({ type: 'spki', format: 'der' }).toString('base64');
}
