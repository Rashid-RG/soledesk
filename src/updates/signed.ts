import type { Release } from './releases';

// The publisher and browser sign the same ordered list, independent of JSON key order.
export function releasePayload(r:Release) {
  return new TextEncoder().encode(JSON.stringify(['SoleDesk.TEST.release.v1',r.version,
    r.protocol,r.schema,r.database,r.issuer,r.worker,Object.keys(r.files).sort().map(k=>[k,r.files[k]])]));
}

export async function verifyRelease(r:Release, trusted:string) {
  if (!trusted && !r.issuer) return; // Evaluation builds are manual only.
  try {
    if (!trusted || trusted!==r.issuer || !r.signature || r.signature.length!==88 ||
        typeof r.worker!=='string' || !/^[0-9a-f]{64}$/.test(r.worker)) throw Error();
    const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    const key=await crypto.subtle.importKey('spki',decode(trusted),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if (await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode(r.signature),releasePayload(r))) return;
  } catch { /* Reject unreadable and unsigned managed releases alike. */ }
  throw Error('Publisher signature unavailable or invalid. Keep the current version.');
}
