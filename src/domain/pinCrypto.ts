// Legacy PIN verification for pre-registration builds and test fixtures.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function utf8Bytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export function sha256Hex(input: string): string {
  const bytes = utf8Bytes(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

const modernPin = /^pbkdf2-sha256\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}$/;
const PIN_HASH_PREFIX = 'sha256$';
const HASH_ITERATIONS = 500; // Fast enough for instant keypad check, raises offline brute-force cost

export function isHashedPin(stored: string): boolean {
  if (modernPin.test(stored)) return true;
  if (!stored.startsWith(PIN_HASH_PREFIX)) return false;
  const parts = stored.split('$');
  return parts.length === 3 && parts[1].length >= 8 && parts[2].length === 64;
}

function generateSaltHex(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function deriveDigest(pin: string, salt: string): string {
  let acc = `${salt}:${pin}`;
  for (let i = 0; i < HASH_ITERATIONS; i++) {
    acc = sha256Hex(`${salt}:${i}:${acc}`);
  }
  return acc;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function hashPin(rawPin: string, explicitSalt?: string): string {
  if (isHashedPin(rawPin)) return rawPin;
  const clean = rawPin.trim();
  const salt = explicitSalt ?? generateSaltHex();
  return `${PIN_HASH_PREFIX}${salt}$${deriveDigest(clean, salt)}`;
}

export function verifyOperatorPin(storedPin: string, candidatePin: string): boolean {
  const candidate = candidatePin.trim();
  if (!storedPin || !candidate) return false;
  if (modernPin.test(storedPin)) return false; // Web Crypto verification is asynchronous
  if (isHashedPin(storedPin)) {
    const [, salt, expectedDigest] = storedPin.split('$');
    return constantTimeEqual(deriveDigest(candidate, salt), expectedDigest);
  }
  // Legacy plaintext compatibility during migration
  return constantTimeEqual(storedPin, candidate);
}

export function isStarterDefaultPin(storedPin: string, operatorId: string): boolean {
  if (operatorId === 'op-mgr') return verifyOperatorPin(storedPin, '1234');
  if (operatorId === 'op-kdy') return verifyOperatorPin(storedPin, '3579');
  if (operatorId === 'op-csh') return verifyOperatorPin(storedPin, '2468');
  return false;
}

export function newPinError(pin: string): string | null {
  if (!/^\d{6,8}$/.test(pin)) return 'Use 6 to 8 digits for a new PIN.';
  if (/^(\d)\1+$/.test(pin) || '0123456789012345'.includes(pin) || '9876543210987654'.includes(pin)) {
    return 'Choose a PIN without repeated or consecutive digits.';
  }
  return null;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

async function derivePin(pin: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt }, key, 256,
  );
  return 'pbkdf2-sha256$600000$' + hex(salt) + '$' + hex(new Uint8Array(bits));
}

export function protectPin(pin: string) {
  return derivePin(pin, crypto.getRandomValues(new Uint8Array(16)));
}

export function needsPinUpgrade(stored: string) {
  return !modernPin.test(stored);
}

export async function matchesPin(stored: string, pin: string): Promise<boolean> {
  if (!/^\d{4,8}$/.test(pin)) return false;
  if (needsPinUpgrade(stored)) return verifyOperatorPin(stored, pin);
  const salt = Uint8Array.from(stored.split('$')[2].match(/../g)!, pair => parseInt(pair, 16));
  return constantTimeEqual(await derivePin(pin, salt), stored);
}
